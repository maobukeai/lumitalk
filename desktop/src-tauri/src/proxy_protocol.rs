use std::collections::{HashMap, HashSet};
use std::net::{Ipv4Addr, Ipv6Addr};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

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
const MAX_DIRECT_PREFERRED_HOSTS: usize = 200;

static CLIENT_DEFAULT: OnceLock<Result<Client, String>> = OnceLock::new();
static CLIENT_DIRECT: OnceLock<Result<Client, String>> = OnceLock::new();
static DIRECT_PREFERRED_HOSTS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

fn direct_preferred_hosts() -> &'static Mutex<HashSet<String>> {
    DIRECT_PREFERRED_HOSTS.get_or_init(|| Mutex::new(HashSet::new()))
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

fn get_client(direct: bool) -> Result<&'static Client, String> {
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
            "LumiTalk/5.16.0".to_string()
        } else {
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 LumiTalk/5.16.0".to_string()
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

    // 环境变量代理或 Windows 系统代理开启时，允许主通道 4.5s 超时/失败后自动切换直连或回切代理并记忆主机
    let can_switch_route = has_env_proxy() || cfg!(windows);
    let prefer_direct = can_switch_route
        && direct_preferred_hosts()
            .lock()
            .map(|s| s.contains(&target_host))
            .unwrap_or(false);
    let primary_client = match get_client(prefer_direct) {
        Ok(c) => c,
        Err(e) => {
            return cors_response(
                StatusCode::BAD_GATEWAY,
                "text/plain; charset=utf-8",
                e.into_bytes(),
            );
        }
    };
    let post_body = if method == Method::POST {
        Some(req.body().as_slice())
    } else {
        None
    };

    let mut result = if can_switch_route {
        match tokio::time::timeout(
            Duration::from_millis(4500),
            fetch_with_safe_redirects(
                primary_client,
                &method,
                &parsed_target,
                &upstream_headers,
                post_body,
                reject_redirects,
            ),
        )
        .await
        {
            Ok(res) => res,
            Err(_) => Err((504, "Primary route timed out".to_string(), false)),
        }
    } else {
        fetch_with_safe_redirects(
            primary_client,
            &method,
            &parsed_target,
            &upstream_headers,
            post_body,
            reject_redirects,
        )
        .await
    };

    let should_fallback = can_switch_route
        && match &result {
            Err((_, _, blocked)) => !blocked,
            Ok((resp, final_url)) => {
                is_direct_fallback_status(resp.status().as_u16())
                    || is_suspicious_proxy_redirect(&target_host, final_url)
            }
        };

    if should_fallback {
        if let Ok(secondary_client) = get_client(!prefer_direct) {
            if let Ok((fb_resp, fb_url)) = fetch_with_safe_redirects(
                secondary_client,
                &method,
                &parsed_target,
                &upstream_headers,
                post_body,
                reject_redirects,
            )
            .await
            {
                let should_use = match &result {
                    Err(_) => true,
                    Ok((orig_resp, _)) => fb_resp.status().is_success() || !orig_resp.status().is_success(),
                };
                if should_use {
                    if fb_resp.status().is_success() {
                        if let Ok(mut hosts) = direct_preferred_hosts().lock() {
                            if !prefer_direct {
                                if hosts.len() >= MAX_DIRECT_PREFERRED_HOSTS {
                                    if let Some(first) = hosts.iter().next().cloned() {
                                        hosts.remove(&first);
                                    }
                                }
                                hosts.insert(target_host.clone());
                            } else {
                                hosts.remove(&target_host);
                            }
                        }
                    }
                    result = Ok((fb_resp, fb_url));
                }
            }
        }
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

    if rewrite_hls && status.is_success() {
        let mut buf = Vec::new();
        while let Ok(Some(chunk)) = resp.chunk().await {
            if buf.len() + chunk.len() > MAX_HLS_MANIFEST_BYTES {
                return cors_response(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "text/plain; charset=utf-8",
                    b"HLS manifest too large".to_vec(),
                );
            }
            buf.extend_from_slice(&chunk);
        }
        let text = String::from_utf8_lossy(&buf);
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
        .header(header::CONTENT_TYPE, content_type);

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
        if lower_path.ends_with(".ts")
            || lower_path.ends_with(".m4s")
            || lower_path.ends_with(".key")
            || lower_path.ends_with(".mp4")
        {
            out_builder = out_builder.header(header::CACHE_CONTROL, "public, max-age=300");
        } else if lower_query.contains("ac=list") {
            out_builder = out_builder.header(header::CACHE_CONTROL, "public, max-age=180");
        }
    }

    let mut body = Vec::new();
    while let Ok(Some(chunk)) = resp.chunk().await {
        if body.len() + chunk.len() > MAX_PROXY_BYTES {
            return cors_response(
                StatusCode::PAYLOAD_TOO_LARGE,
                "text/plain; charset=utf-8",
                b"Upstream payload exceeds 200MB limit".to_vec(),
            );
        }
        body.extend_from_slice(&chunk);
    }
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
}
