use std::collections::HashMap;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use http::{header, Method, Request, Response, StatusCode};
use percent_encoding::{utf8_percent_encode, AsciiSet, CONTROLS};
use reqwest::redirect::Policy;
use reqwest::Client;
use tauri::UriSchemeResponder;
use url::Url;

pub const PROXY_SCHEME_ORIGIN: &str = "http://qingyu-proxy.localhost";
const PROXY_PATH: &str = "/__dev_opds_proxy";
const MAX_REDIRECTS: usize = 5;
const MAX_HLS_MANIFEST_BYTES: usize = 4 * 1024 * 1024;
const MAX_PROXY_BYTES: usize = 200 * 1024 * 1024;
const MAX_POST_BODY_BYTES: usize = 1024;
const MAX_ROUTE_CACHE_HOSTS: usize = 200;
const ROUTE_CACHE_TTL: Duration = Duration::from_secs(30 * 60);
const ROUTE_RACE_DELAY: Duration = Duration::from_millis(200);
const ROUTE_PRIMARY_TIMEOUT: Duration = Duration::from_secs(6);
const ROUTE_FALLBACK_TIMEOUT: Duration = Duration::from_secs(12);
const SLOW_SEGMENT_MIN_BYTES: usize = 128 * 1024;
const SLOW_SEGMENT_MIN_ELAPSED_MS: u128 = 800;
const SLOW_SEGMENT_MIN_BPS: u64 = 130 * 1024;
const ROUTE_FLIP_COOLDOWN: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct RouteEntry {
    prefer_direct: bool,
    updated_at: Instant,
    last_bps: u64,
    flipped_at: Option<Instant>,
    locked_until: Option<Instant>,
}

static CLIENT_DEFAULT: OnceLock<Result<Client, String>> = OnceLock::new();
static CLIENT_DIRECT: OnceLock<Result<Client, String>> = OnceLock::new();
static PREFERRED_ROUTES: OnceLock<Mutex<HashMap<String, RouteEntry>>> = OnceLock::new();

fn preferred_routes() -> &'static Mutex<HashMap<String, RouteEntry>> {
    PREFERRED_ROUTES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn get_cached_route(host: &str, now: Instant) -> Option<bool> {
    let mut map = preferred_routes().lock().ok()?;
    let entry = *map.get(host)?;
    if now.duration_since(entry.updated_at) > ROUTE_CACHE_TTL {
        map.remove(host);
        return None;
    }
    Some(entry.prefer_direct)
}

fn remember_route_winner(host: &str, used_direct: bool, now: Instant) {
    let Ok(mut map) = preferred_routes().lock() else {
        return;
    };
    if let Some(entry) = map.get_mut(host) {
        if entry.prefer_direct != used_direct {
            entry.prefer_direct = used_direct;
            entry.last_bps = 0;
            entry.flipped_at = Some(now);
            entry.locked_until = None;
        }
        entry.updated_at = now;
        return;
    }
    if map.len() >= MAX_ROUTE_CACHE_HOSTS {
        if let Some(oldest_key) = map
            .iter()
            .min_by_key(|(_, v)| v.updated_at)
            .map(|(k, _)| k.clone())
        {
            map.remove(&oldest_key);
        }
    }
    map.insert(
        host.to_string(),
        RouteEntry {
            prefer_direct: used_direct,
            updated_at: now,
            last_bps: 0,
            flipped_at: None,
            locked_until: None,
        },
    );
}

fn is_large_media_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.ends_with(".ts")
        || lower.ends_with(".m4s")
        || lower.ends_with(".mp4")
        || lower.ends_with(".mkv")
        || lower.ends_with(".avi")
        || lower.ends_with(".flv")
        || lower.ends_with(".webm")
}

/// 纯函数：根据大切片实际下载吞吐决定保留当前路由、尝试翻转到备用路由，或回退并锁定更快的旧路由。
fn apply_segment_throughput_feedback(
    existing: Option<RouteEntry>,
    used_direct: bool,
    bytes: usize,
    elapsed_ms: u128,
    now: Instant,
) -> RouteEntry {
    let bps = if elapsed_ms > 0 {
        ((bytes as u128).saturating_mul(1000) / elapsed_ms) as u64
    } else {
        u64::MAX
    };

    let mut entry = existing.unwrap_or(RouteEntry {
        prefer_direct: used_direct,
        updated_at: now,
        last_bps: 0,
        flipped_at: None,
        locked_until: None,
    });
    entry.updated_at = now;

    if bytes < SLOW_SEGMENT_MIN_BYTES || elapsed_ms < SLOW_SEGMENT_MIN_ELAPSED_MS {
        if entry.prefer_direct == used_direct && bps > entry.last_bps {
            entry.last_bps = bps;
        }
        return entry;
    }

    // 如果之前刚翻转过且本次是在新通道测得的吞吐，对比旧通道：更慢则回切并锁定 30 分钟，避免来回抖动
    if let (Some(flipped_at), true) = (entry.flipped_at, entry.prefer_direct == used_direct) {
        if entry.last_bps > 0 && now.duration_since(flipped_at) < Duration::from_secs(120) {
            if bps < entry.last_bps {
                entry.prefer_direct = !used_direct;
                entry.locked_until = Some(now + ROUTE_CACHE_TTL);
                entry.flipped_at = None;
                return entry;
            }
            // 新通道确实更快，更新基准并锁定
            entry.last_bps = bps;
            entry.locked_until = Some(now + ROUTE_CACHE_TTL);
            entry.flipped_at = None;
            return entry;
        }
    }

    let is_locked = entry.locked_until.map(|until| now < until).unwrap_or(false);
    let in_cooldown = entry
        .flipped_at
        .map(|t| now.duration_since(t) < ROUTE_FLIP_COOLDOWN)
        .unwrap_or(false);

    if bps < SLOW_SEGMENT_MIN_BPS && !is_locked && !in_cooldown && entry.prefer_direct == used_direct
    {
        entry.last_bps = bps;
        entry.prefer_direct = !used_direct;
        entry.flipped_at = Some(now);
    } else if entry.prefer_direct == used_direct {
        entry.last_bps = bps;
    }
    entry
}

fn record_segment_throughput(host: &str, used_direct: bool, bytes: usize, elapsed_ms: u128) {
    let now = Instant::now();
    let Ok(mut map) = preferred_routes().lock() else {
        return;
    };
    let existing = map.get(host).copied();
    let updated = apply_segment_throughput_feedback(existing, used_direct, bytes, elapsed_ms, now);
    if !map.contains_key(host) && map.len() >= MAX_ROUTE_CACHE_HOSTS {
        if let Some(oldest_key) = map
            .iter()
            .min_by_key(|(_, v)| v.updated_at)
            .map(|(k, _)| k.clone())
        {
            map.remove(&oldest_key);
        }
    }
    map.insert(host.to_string(), updated);
}

fn has_env_proxy() -> bool {
    for key in [
        "https_proxy",
        "HTTPS_PROXY",
        "http_proxy",
        "HTTP_PROXY",
        "all_proxy",
        "ALL_PROXY",
    ] {
        if std::env::var(key).map(|v| !v.trim().is_empty()).unwrap_or(false) {
            return true;
        }
    }
    false
}

pub fn build_http_client(use_system_proxy: bool) -> Result<Client, String> {
    let mut builder = Client::builder()
        .redirect(Policy::none())
        .tcp_nodelay(true)
        .pool_max_idle_per_host(16)
        .pool_idle_timeout(Duration::from_secs(90))
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(180));
    if !use_system_proxy {
        builder = builder.no_proxy();
    }
    builder.build().map_err(|e| format!("build http client: {e}"))
}

pub(crate) fn get_client(direct: bool) -> Result<&'static Client, String> {
    let cell = if direct { &CLIENT_DIRECT } else { &CLIENT_DEFAULT };
    let res = cell.get_or_init(|| build_http_client(!direct));
    res.as_ref().map_err(Clone::clone)
}

pub fn is_disallowed_proxy_host(raw_host: &str) -> bool {
    let host = raw_host
        .trim()
        .to_ascii_lowercase()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_string();
    if host.is_empty() {
        return true;
    }
    if host == "localhost"
        || host == "0.0.0.0"
        || host == "::1"
        || host.ends_with(".local")
        || host.ends_with(".internal")
    {
        return true;
    }
    if let Ok(ip4) = host.parse::<Ipv4Addr>() {
        let oct = ip4.octets();
        let is_cgnat = oct[0] == 100 && (64..=127).contains(&oct[1]);
        return ip4.is_loopback()
            || ip4.is_private()
            || ip4.is_link_local()
            || ip4.is_unspecified()
            || ip4.is_multicast()
            || is_cgnat;
    }
    if let Ok(ip6) = host.parse::<Ipv6Addr>() {
        if let Some(mapped) = ip6.to_ipv4_mapped() {
            return is_disallowed_proxy_host(&mapped.to_string());
        }
        let seg0 = ip6.segments()[0];
        let is_ula = (seg0 & 0xfe00) == 0xfc00;
        let is_link_local = (seg0 & 0xffc0) == 0xfe80;
        return ip6.is_loopback() || ip6.is_unspecified() || is_ula || is_link_local;
    }
    false
}

pub fn validate_public_https_url(raw: &str) -> Option<Url> {
    let parsed = Url::parse(raw.trim()).ok()?;
    if parsed.scheme() != "https" {
        return None;
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    let host = parsed.host_str()?;
    if is_disallowed_proxy_host(host) {
        return None;
    }
    Some(parsed)
}

fn cdn_referer_override(host: &str) -> Option<&'static str> {
    match host {
        "img.guazicdn.com" => Some("https://www.guazimanhua.com/"),
        "pic.hfdqcn.cn" => Some("https://huangguoai.com/"),
        "mhpic.yqmh.com" | "image.yqmh.com" => Some("https://www.kanman.com/"),
        "c-nc-1.6wm.top" | "c-nd2-1.6wm.top" | "c-nd3-1.6wm.top" | "t-nd2-1.6wm.top"
        | "t-nd3-1.6wm.top" => Some("https://baozimh.org/"),
        _ => None,
    }
}

// 与 JS encodeURIComponent 保持一致，保留字母数字与 - _ . ~
const URI_COMPONENT_ENCODE_SET: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'"')
    .add(b'#')
    .add(b'%')
    .add(b'&')
    .add(b'/')
    .add(b':')
    .add(b';')
    .add(b'<')
    .add(b'=')
    .add(b'>')
    .add(b'?')
    .add(b'@')
    .add(b'[')
    .add(b'\\')
    .add(b']')
    .add(b'^')
    .add(b'`')
    .add(b'{')
    .add(b'|')
    .add(b'}')
    .add(b'+')
    .add(b',')
    .add(b'$')
    .add(b'!')
    .add(b'\'')
    .add(b'(')
    .add(b')')
    .add(b'*');

fn encode_component(value: &str) -> String {
    utf8_percent_encode(value, URI_COMPONENT_ENCODE_SET).to_string()
}

fn to_proxied_hls_url(raw_uri: &str, base_url: &Url, force_rewrite: bool) -> Option<String> {
    let resolved = base_url.join(raw_uri.trim()).ok()?;
    let safe = validate_public_https_url(resolved.as_str())?;
    let should_rewrite = force_rewrite || safe.path().to_ascii_lowercase().ends_with(".m3u8");
    Some(format!(
        "{PROXY_SCHEME_ORIGIN}{PROXY_PATH}?url={}{}",
        encode_component(safe.as_str()),
        if should_rewrite { "&rewrite=hls" } else { "" }
    ))
}

pub fn rewrite_hls_manifest(manifest_text: &str, base_url: &Url) -> String {
    let mut next_uri_is_playlist = false;
    let mut out_lines = Vec::new();
    for line in manifest_text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            out_lines.push(line.to_string());
            continue;
        }
        if trimmed.starts_with('#') {
            if trimmed.starts_with("#EXT-X-STREAM-INF") {
                next_uri_is_playlist = true;
            }
            if line.contains("URI=\"") {
                let upper = trimmed.to_ascii_uppercase();
                let nested = upper.starts_with("#EXT-X-MEDIA")
                    || upper.starts_with("#EXT-X-I-FRAME-STREAM-INF")
                    || upper.starts_with("#EXT-X-SESSION-DATA");
                let mut rebuilt = String::with_capacity(line.len() + 32);
                let mut rest = line;
                while let Some(pos) = rest.find("URI=\"") {
                    rebuilt.push_str(&rest[..pos + 5]);
                    let after = &rest[pos + 5..];
                    if let Some(end_q) = after.find('"') {
                        let raw_uri = &after[..end_q];
                        if let Some(proxied) = to_proxied_hls_url(raw_uri, base_url, nested) {
                            rebuilt.push_str(&proxied);
                        } else {
                            rebuilt.push_str(raw_uri);
                        }
                        rebuilt.push('"');
                        rest = &after[end_q + 1..];
                    } else {
                        rebuilt.push_str(after);
                        rest = "";
                    }
                }
                rebuilt.push_str(rest);
                out_lines.push(rebuilt);
            } else {
                out_lines.push(line.to_string());
            }
            continue;
        }
        let force_rw = next_uri_is_playlist;
        next_uri_is_playlist = false;
        if let Some(proxied) = to_proxied_hls_url(trimmed, base_url, force_rw) {
            out_lines.push(proxied);
        } else {
            out_lines.push(line.to_string());
        }
    }
    out_lines.join("\n")
}

fn is_allowed_post(target: &Url) -> bool {
    let origin = target.origin().ascii_serialization();
    let path = target.path();
    if origin == "https://www.alicesw.homes"
        && path == "/api/v1/reader/ticket"
        && target.query().is_none()
    {
        return true;
    }
    if origin == "https://huangguoai.com" && target.query().is_none() {
        let parts: Vec<&str> = path.split('/').collect();
        if parts.len() == 7
            && parts[1] == "api"
            && parts[2] == "videos"
            && parts[4] == "episodes"
            && parts[6] == "playback"
            && parts[3].bytes().all(|b| b.is_ascii_digit())
            && !parts[3].is_empty()
            && parts[5].bytes().all(|b| b.is_ascii_digit())
            && !parts[5].is_empty()
        {
            return true;
        }
    }
    if origin == "https://www.wmanhua.com" && target.query().is_none() {
        if let Some(id) = path.strip_prefix("/comic/") {
            if !id.is_empty() && id.len() <= 12 && id.bytes().all(|b| b.is_ascii_digit()) {
                return true;
            }
        }
    }
    false
}

fn cors_response(status: StatusCode, content_type: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(
            header::ACCESS_CONTROL_ALLOW_METHODS,
            "GET, POST, OPTIONS",
        )
        .header(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            "Accept, Authorization, Range, Content-Type, X-Proxy-Referer, X-Reader-Client, X-Reader-Token, X-Reader-Shield",
        )
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Length, Content-Range, Accept-Ranges, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining",
        )
        .header(header::CONTENT_TYPE, content_type)
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn is_suspicious_proxy_redirect(origin_host: &str, final_url: &Url) -> bool {
    let final_host = final_url.host_str().unwrap_or("").to_ascii_lowercase();
    let start_host = origin_host.to_ascii_lowercase();
    if final_host == start_host {
        return false;
    }
    (final_host == "google.com" || final_host.ends_with(".google.com"))
        && !(start_host == "google.com" || start_host.ends_with(".google.com"))
}

fn is_direct_fallback_status(code: u16) -> bool {
    matches!(code, 403 | 502 | 503 | 520..=526)
}

async fn fetch_with_safe_redirects(
    client: &Client,
    method: &Method,
    start_url: &Url,
    initial_headers: &HashMap<String, String>,
    post_body: Option<&[u8]>,
    reject_redirects: bool,
) -> Result<(reqwest::Response, Url), (u16, String, bool)> {
    let mut current = start_url.clone();
    let mut headers = initial_headers.clone();

    for hop in 0..=MAX_REDIRECTS {
        let mut req_builder = match *method {
            Method::POST => client.post(current.clone()),
            _ => client.get(current.clone()),
        };
        for (k, v) in &headers {
            req_builder = req_builder.header(k, v);
        }
        if *method == Method::POST {
            if let Some(body) = post_body {
                req_builder = req_builder.body(body.to_vec());
            }
        }
        let resp = req_builder
            .send()
            .await
            .map_err(|e| (502, format!("Upstream request failed: {e}"), false))?;
        let status = resp.status();
        if status.is_redirection() {
            let loc = resp
                .headers()
                .get(header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            drop(resp);
            if reject_redirects {
                return Err((502, "Unexpected upstream redirect".to_string(), true));
            }
            let Some(loc_str) = loc else {
                return Err((502, "Upstream redirect missing Location".to_string(), false));
            };
            if hop == MAX_REDIRECTS {
                return Err((502, "Too many upstream redirects".to_string(), false));
            }
            let next_raw = current
                .join(&loc_str)
                .map_err(|_| (403, "Redirect target invalid".to_string(), true))?;
            let safe_next = validate_public_https_url(next_raw.as_str())
                .ok_or_else(|| (403, "Redirect target blocked".to_string(), true))?;
            if safe_next.origin() != current.origin() {
                headers.remove("authorization");
                headers.remove("referer");
            }
            current = safe_next;
            continue;
        }
        return Ok((resp, current));
    }
    Err((502, "Upstream redirect loop".to_string(), false))
}

// 只有正常读到 EOF 才能把清单或分片交给播放器。中途断流要让加载器重试，
// 避免把残缺数据连同上游的成功状态和缓存策略一起送入 WebView。
async fn read_proxy_body(
    resp: &mut reqwest::Response,
    manifest: bool,
) -> Result<Vec<u8>, Response<Vec<u8>>> {
    let (limit, too_large) = if manifest {
        (MAX_HLS_MANIFEST_BYTES, "HLS manifest too large")
    } else {
        (MAX_PROXY_BYTES, "Upstream payload exceeds 200MB limit")
    };
    let mut body = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|_| {
        cors_response(
            StatusCode::BAD_GATEWAY,
            "text/plain; charset=utf-8",
            b"Incomplete upstream response".to_vec(),
        )
    })? {
        if body.len() + chunk.len() > limit {
            return Err(cors_response(
                StatusCode::PAYLOAD_TOO_LARGE,
                "text/plain; charset=utf-8",
                too_large.as_bytes().to_vec(),
            ));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

async fn handle_proxy_async(req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let method = req.method().clone();
    if method == Method::OPTIONS {
        return cors_response(StatusCode::NO_CONTENT, "text/plain; charset=utf-8", Vec::new());
    }
    if method != Method::GET && method != Method::POST {
        return cors_response(
            StatusCode::METHOD_NOT_ALLOWED,
            "text/plain; charset=utf-8",
            b"Method Not Allowed".to_vec(),
        );
    }

    let uri_str = req.uri().to_string();
    let parsed_req_url = match Url::parse(&uri_str)
        .or_else(|_| Url::parse(&format!("{PROXY_SCHEME_ORIGIN}{uri_str}")))
    {
        Ok(u) => u,
        Err(_) => {
            return cors_response(
                StatusCode::BAD_REQUEST,
                "text/plain; charset=utf-8",
                b"Invalid proxy request".to_vec(),
            );
        }
    };

    let mut target_raw = String::new();
    let mut rewrite_hls = false;
    let mut reject_redirects = false;
    for (k, v) in parsed_req_url.query_pairs() {
        match k.as_ref() {
            "url" => target_raw = v.trim().to_string(),
            "rewrite" => rewrite_hls = v.as_ref() == "hls",
            "redirect" => reject_redirects = v.as_ref() == "error",
            _ => {}
        }
    }

    let Some(parsed_target) = validate_public_https_url(&target_raw) else {
        return cors_response(
            StatusCode::BAD_REQUEST,
            "text/plain; charset=utf-8",
            b"Only public HTTPS URLs are allowed".to_vec(),
        );
    };

    if method == Method::POST {
        if !is_allowed_post(&parsed_target) {
            return cors_response(
                StatusCode::METHOD_NOT_ALLOWED,
                "text/plain; charset=utf-8",
                b"POST is only allowed for approved endpoints".to_vec(),
            );
        }
        if req.body().len() > MAX_POST_BODY_BYTES {
            return cors_response(
                StatusCode::PAYLOAD_TOO_LARGE,
                "text/plain; charset=utf-8",
                b"Payload Too Large".to_vec(),
            );
        }
    }

    let target_host = parsed_target.host_str().unwrap_or("").to_ascii_lowercase();
    let is_mangadex = target_host == "api.mangadex.org"
        || target_host.ends_with(".mangadex.org")
        || target_host.ends_with(".mangadex.network");
    let mut upstream_headers: HashMap<String, String> = HashMap::new();
    upstream_headers.insert(
        "user-agent".to_string(),
        if is_mangadex {
            "LumiTalk/5.23.0".to_string()
        } else {
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 LumiTalk/5.23.0".to_string()
        },
    );
    let default_referer = cdn_referer_override(&target_host)
        .map(str::to_owned)
        .unwrap_or_else(|| format!("{}/", parsed_target.origin().ascii_serialization()));
    upstream_headers.insert("referer".to_string(), default_referer);

    if let Some(raw_ref) = req
        .headers()
        .get("x-proxy-referer")
        .and_then(|v| v.to_str().ok())
    {
        if let Ok(ref_url) = Url::parse(raw_ref.trim()) {
            if ref_url.origin() == parsed_target.origin()
                && ref_url.username().is_empty()
                && ref_url.password().is_none()
            {
                upstream_headers.insert("referer".to_string(), ref_url.as_str().to_string());
            }
        }
    }
    for pass in ["accept", "authorization"] {
        if let Some(val) = req.headers().get(pass).and_then(|v| v.to_str().ok()) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                upstream_headers.insert(pass.to_string(), trimmed.to_string());
            }
        }
    }
    if parsed_target.origin().ascii_serialization() == "https://www.alicesw.homes" {
        if method == Method::POST {
            upstream_headers.insert(
                "content-type".to_string(),
                "application/json; charset=utf-8".to_string(),
            );
        }
        for h in ["x-reader-client", "x-reader-token", "x-reader-shield"] {
            if let Some(val) = req.headers().get(h).and_then(|v| v.to_str().ok()) {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    upstream_headers.insert(h.to_string(), trimmed.to_string());
                }
            }
        }
    }
    if method == Method::POST
        && parsed_target.origin().ascii_serialization() == "https://huangguoai.com"
    {
        upstream_headers.insert(
            "content-type".to_string(),
            "application/json; charset=utf-8".to_string(),
        );
    }
    if !rewrite_hls && method == Method::GET {
        if let Some(range) = req.headers().get(header::RANGE).and_then(|v| v.to_str().ok()) {
            let trimmed = range.trim();
            if trimmed.starts_with("bytes=") {
                upstream_headers.insert("range".to_string(), trimmed.to_string());
                upstream_headers.insert("accept-encoding".to_string(), "identity".to_string());
            }
        }
    }

fn is_usable_route_response(
    target_host: &str,
    res: &Result<(reqwest::Response, Url), (u16, String, bool)>,
) -> bool {
    match res {
        Ok((resp, final_url)) => {
            resp.status().is_success()
                && !is_direct_fallback_status(resp.status().as_u16())
                && !is_suspicious_proxy_redirect(target_host, final_url)
        }
        Err(_) => false,
    }
}

async fn fetch_route_attempt(
    used_direct: bool,
    method: Method,
    target: Url,
    headers: HashMap<String, String>,
    post_body: Option<Vec<u8>>,
    reject_redirects: bool,
    timeout: Duration,
) -> (bool, Result<(reqwest::Response, Url), (u16, String, bool)>) {
    let client = match get_client(used_direct) {
        Ok(c) => c,
        Err(e) => return (used_direct, Err((502, e, false))),
    };
    let res = match tokio::time::timeout(
        timeout,
        fetch_with_safe_redirects(
            client,
            &method,
            &target,
            &headers,
            post_body.as_deref(),
            reject_redirects,
        ),
    )
    .await
    {
        Ok(r) => r,
        Err(_) => Err((504, "Upstream route timed out".to_string(), false)),
    };
    (used_direct, res)
}

    // 环境变量代理或 Windows 系统代理开启时，支持按主机记忆最优通道、550ms 错峰双通道竞速（Happy Eyeballs）以及失败自动切换
    let can_switch_route = has_env_proxy() || cfg!(windows);
    let now = Instant::now();
    let cached_route = if can_switch_route {
        get_cached_route(&target_host, now)
    } else {
        None
    };
    let prefer_direct = cached_route.unwrap_or(false);
    let is_large_media = is_large_media_path(parsed_target.path());
    let post_body_owned = if method == Method::POST {
        Some(req.body().clone())
    } else {
        None
    };
    let should_race_headers = can_switch_route
        && method == Method::GET
        && (cached_route.is_none() || (!is_large_media && rewrite_hls));

    let (mut used_direct, result) = if !can_switch_route {
        fetch_route_attempt(
            false,
            method.clone(),
            parsed_target.clone(),
            upstream_headers.clone(),
            post_body_owned.clone(),
            reject_redirects,
            Duration::from_secs(180),
        )
        .await
    } else if should_race_headers {
        let (tx, mut rx) = tokio::sync::mpsc::channel(2);
        let tx1 = tx.clone();
        let method1 = method.clone();
        let target1 = parsed_target.clone();
        let headers1 = upstream_headers.clone();
        let body1 = post_body_owned.clone();
        let h1 = tokio::spawn(async move {
            let out = fetch_route_attempt(
                prefer_direct,
                method1,
                target1,
                headers1,
                body1,
                reject_redirects,
                ROUTE_PRIMARY_TIMEOUT,
            )
            .await;
            let _ = tx1.send(out).await;
        });

        let mut secondary_handle = None;
        let first_attempt = match tokio::time::timeout(ROUTE_RACE_DELAY, rx.recv()).await {
            Ok(Some(res)) => Some(res),
            Ok(None) => None,
            Err(_) => {
                // 主通道 550ms 尚未返回响应头，立刻并发拉起备用通道竞速（不浪费已完成响应的快域名）
                let tx2 = tx.clone();
                let alt_direct = !prefer_direct;
                let method2 = method.clone();
                let target2 = parsed_target.clone();
                let headers2 = upstream_headers.clone();
                let body2 = post_body_owned.clone();
                secondary_handle = Some(tokio::spawn(async move {
                    let out = fetch_route_attempt(
                        alt_direct,
                        method2,
                        target2,
                        headers2,
                        body2,
                        reject_redirects,
                        ROUTE_FALLBACK_TIMEOUT,
                    )
                    .await;
                    let _ = tx2.send(out).await;
                }));
                None
            }
        };

        let mut chosen: Option<(bool, Result<(reqwest::Response, Url), (u16, String, bool)>)> = None;
        if let Some(first) = first_attempt {
            if is_usable_route_response(&target_host, &first.1)
                || matches!(&first.1, Err((_, _, true)))
            {
                chosen = Some(first);
            } else {
                // 主通道失败或被拦（403/502/跳转 google），立刻改走备用通道
                let alt_out = fetch_route_attempt(
                    !prefer_direct,
                    method.clone(),
                    parsed_target.clone(),
                    upstream_headers.clone(),
                    post_body_owned.clone(),
                    reject_redirects,
                    ROUTE_FALLBACK_TIMEOUT,
                )
                .await;
                chosen = if is_usable_route_response(&target_host, &alt_out.1)
                    || first.1.is_err()
                {
                    Some(alt_out)
                } else {
                    Some(first)
                };
            }
        } else {
            // 正在双通道竞速：接收先到者，若先到者可用立即返回并取消慢的一方
            let first_race = rx.recv().await;
            if let Some(first) = first_race {
                if is_usable_route_response(&target_host, &first.1)
                    || matches!(&first.1, Err((_, _, true)))
                {
                    chosen = Some(first);
                } else if let Some(second) = rx.recv().await {
                    chosen = if is_usable_route_response(&target_host, &second.1)
                        || first.1.is_err()
                    {
                        Some(second)
                    } else {
                        Some(first)
                    };
                } else {
                    chosen = Some(first);
                }
            }
        }

        h1.abort();
        if let Some(h2) = secondary_handle {
            h2.abort();
        }
        chosen.unwrap_or_else(|| {
            (
                prefer_direct,
                Err((502, "Upstream request failed".to_string(), false)),
            )
        })
    } else {
        // 已知最优通道的大体积切片/POST：先直达记忆通道（零双倍流量），异常或超时再切备用通道
        let first = fetch_route_attempt(
            prefer_direct,
            method.clone(),
            parsed_target.clone(),
            upstream_headers.clone(),
            post_body_owned.clone(),
            reject_redirects,
            ROUTE_PRIMARY_TIMEOUT,
        )
        .await;
        if is_usable_route_response(&target_host, &first.1)
            || matches!(&first.1, Err((_, _, true)))
        {
            first
        } else {
            let alt = fetch_route_attempt(
                !prefer_direct,
                method.clone(),
                parsed_target.clone(),
                upstream_headers.clone(),
                post_body_owned.clone(),
                reject_redirects,
                ROUTE_FALLBACK_TIMEOUT,
            )
            .await;
            if is_usable_route_response(&target_host, &alt.1) || first.1.is_err() {
                alt
            } else {
                first
            }
        }
    };

    if can_switch_route && is_usable_route_response(&target_host, &result) && !is_large_media {
        remember_route_winner(&target_host, used_direct, Instant::now());
    }

    let (mut resp, final_url) = match result {
        Ok(ok) => ok,
        Err((status, msg, _)) => {
            return cors_response(
                StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY),
                "text/plain; charset=utf-8",
                msg.into_bytes(),
            );
        }
    };

    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();

    let manifest = rewrite_hls && status.is_success();
    let body_start = Instant::now();
    let body = match read_proxy_body(&mut resp, manifest).await {
        Ok(body) => body,
        Err(error) => return error,
    };
    if manifest {
        let text = String::from_utf8_lossy(&body);
        let rewritten = rewrite_hls_manifest(&text, &final_url);
        // 点播清单（含 #EXT-X-ENDLIST 或主多码率清单 #EXT-X-STREAM-INF）补短时 Cache-Control，
        // 让前端预热（prefetchNextEpisodeManifest）100% 命中 WebView2 HTTP 缓存；直播流不缓存。
        let is_vod_playlist =
            text.contains("#EXT-X-ENDLIST") || text.contains("#EXT-X-STREAM-INF");
        let cache_ctl = if is_vod_playlist {
            "public, max-age=30"
        } else {
            "no-store"
        };
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::CONTENT_TYPE, "application/vnd.apple.mpegurl; charset=utf-8")
            .header(header::CACHE_CONTROL, cache_ctl)
            .body(rewritten.into_bytes())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    let has_upstream_cache = resp.headers().contains_key(header::CACHE_CONTROL);
    let mut out_builder = Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Length, Content-Range, Accept-Ranges, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining",
        )
        .header(header::CONTENT_TYPE, &content_type);

    for copy_hdr in [
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
        header::CACHE_CONTROL,
    ] {
        if let Some(val) = resp.headers().get(&copy_hdr) {
            out_builder = out_builder.header(copy_hdr, val.clone());
        }
    }
    if !has_upstream_cache && status.is_success() {
        let lower_path = final_url.path().to_ascii_lowercase();
        let lower_query = final_url.query().unwrap_or("").to_ascii_lowercase();
        let lower_ct = content_type.to_ascii_lowercase();
        if lower_ct.starts_with("image/")
            || lower_path.ends_with(".jpg")
            || lower_path.ends_with(".jpeg")
            || lower_path.ends_with(".png")
            || lower_path.ends_with(".webp")
            || lower_path.ends_with(".gif")
            || lower_path.ends_with(".avif")
        {
            out_builder = out_builder.header(header::CACHE_CONTROL, "public, max-age=86400");
        } else if lower_path.ends_with(".ts")
            || lower_path.ends_with(".m4s")
            || lower_path.ends_with(".key")
            || lower_path.ends_with(".mp4")
        {
            out_builder = out_builder.header(header::CACHE_CONTROL, "public, max-age=300");
        } else if lower_query.contains("ac=list") {
            out_builder = out_builder.header(header::CACHE_CONTROL, "public, max-age=180");
        }
    }

    if can_switch_route && is_large_media && status.is_success() {
        record_segment_throughput(
            &target_host,
            used_direct,
            body.len(),
            body_start.elapsed().as_millis(),
        );
    }
    let _ = &mut used_direct;
    out_builder = out_builder.header(header::CONTENT_LENGTH, body.len().to_string());
    out_builder
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn handle_scheme_request(req: Request<Vec<u8>>, responder: UriSchemeResponder) {
    tauri::async_runtime::spawn(async move {
        let resp = handle_proxy_async(req).await;
        responder.respond(resp);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incomplete_manifest_and_segment_are_retryable() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                for line in BufReader::new(&stream).lines() {
                    if line.unwrap().is_empty() {
                        break;
                    }
                }
                // 声明 32 字节，发送部分正文后断开。
                stream
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 32\r\nConnection: close\r\n\r\npartial")
                    .unwrap();
            }
        });
        // 与桌面入口保持相同的 reqwest 初始化方式，测试流量仅走本机 HTTP。
        #[allow(deprecated)]
        let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
        tauri::async_runtime::block_on(async {
            let client = build_http_client(false).unwrap();
            for manifest in [true, false] {
                let mut resp = client
                    .get(&url)
                    .timeout(Duration::from_secs(5))
                    .send()
                    .await
                    .unwrap();
                assert_eq!(resp.status(), StatusCode::OK);
                let error = read_proxy_body(&mut resp, manifest).await.unwrap_err();
                assert_eq!(error.status(), StatusCode::BAD_GATEWAY);
                assert!(!error.headers().contains_key(header::CACHE_CONTROL));
            }
        });
        server.join().unwrap();
    }

    #[test]
    fn complete_body_keeps_the_manifest_size_limit_separate() {
        tauri::async_runtime::block_on(async {
            let bytes = vec![0_u8; MAX_HLS_MANIFEST_BYTES + 1];
            let mut manifest = reqwest::Response::from(Response::new(bytes.clone()));
            let error = read_proxy_body(&mut manifest, true).await.unwrap_err();
            assert_eq!(error.status(), StatusCode::PAYLOAD_TOO_LARGE);
            let mut segment = reqwest::Response::from(Response::new(bytes.clone()));
            assert!(read_proxy_body(&mut segment, false).await.unwrap() == bytes);
        });
    }

    #[test]
    fn ssrf_blocks_private_and_loopback() {
        assert!(is_disallowed_proxy_host("localhost"));
        assert!(is_disallowed_proxy_host("127.0.0.1"));
        assert!(is_disallowed_proxy_host("10.0.0.1"));
        assert!(is_disallowed_proxy_host("192.168.1.5"));
        assert!(is_disallowed_proxy_host("172.16.0.1"));
        assert!(is_disallowed_proxy_host("100.64.0.1"));
        assert!(is_disallowed_proxy_host("169.254.169.254"));
        assert!(is_disallowed_proxy_host("::1"));
        assert!(is_disallowed_proxy_host("::ffff:127.0.0.1"));
        assert!(!is_disallowed_proxy_host("api.mangadex.org"));
        assert!(!is_disallowed_proxy_host("hongguoduanju.com"));
    }

    #[test]
    fn hls_manifest_rewrites_segments_and_nested_playlists() {
        let base = Url::parse("https://cdn.example.com/vod/index.m3u8").unwrap();
        let manifest = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n720p/list.m3u8\n#EXTINF:6,\nseg01.ts\n";
        let out = rewrite_hls_manifest(manifest, &base);
        assert!(out.contains("http://qingyu-proxy.localhost/__dev_opds_proxy?url="));
        assert!(out.contains("&rewrite=hls"));
        assert!(out.contains("seg01.ts"));
    }

    #[test]
    fn segment_throughput_feedback_flips_slow_route_and_locks_faster_route() {
        let t0 = Instant::now();
        // 首次直连 114 KB/s (< 130 KB/s) -> 翻转到代理
        let flipped = apply_segment_throughput_feedback(None, true, 570 * 1024, 5000, t0);
        assert!(!flipped.prefer_direct);
        assert!(flipped.flipped_at.is_some());

        // 翻转后代理跑出 252 KB/s -> 确认并锁定代理
        let t1 = t0 + Duration::from_secs(5);
        let locked_proxy =
            apply_segment_throughput_feedback(Some(flipped), false, 1008 * 1024, 4000, t1);
        assert!(!locked_proxy.prefer_direct);
        assert!(locked_proxy.locked_until.is_some());

        // 若翻转后备用通道反而更慢 (60 KB/s < 114 KB/s) -> 自动回切旧通道并锁定
        let reverted =
            apply_segment_throughput_feedback(Some(flipped), false, 240 * 1024, 4000, t1);
        assert!(reverted.prefer_direct);
        assert!(reverted.locked_until.is_some());
    }
}
