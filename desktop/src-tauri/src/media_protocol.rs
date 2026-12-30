use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use http::{header, Request, Response, StatusCode};
use tauri::UriSchemeResponder;
use url::Url;

use crate::paths;

const MEDIA_SCHEME_ORIGIN: &str = "http://qingyu-media.localhost";
const MAX_SINGLE_RANGE_CHUNK: u64 = 16 * 1024 * 1024;

fn content_type_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("mp4") => "video/mp4",
        Some("webm") => "audio/webm",
        Some("m4a") => "audio/mp4",
        Some("ogg") => "audio/ogg",
        Some("mp3") => "audio/mpeg",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("avif") => "image/avif",
        Some("bmp") => "image/bmp",
        _ => "application/octet-stream",
    }
}

pub fn parse_byte_range(header_val: &str, total_len: u64) -> Option<(u64, u64)> {
    if total_len == 0 {
        return None;
    }
    let spec = header_val.trim().strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;
    if start_s.is_empty() {
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total_len.saturating_sub(suffix);
        return Some((start, total_len - 1));
    }
    let start: u64 = start_s.parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_s.is_empty() {
        (start.saturating_add(MAX_SINGLE_RANGE_CHUNK - 1)).min(total_len - 1)
    } else {
        let parsed_end: u64 = end_s.parse().ok()?;
        parsed_end.min(total_len - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

fn plain_resp(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(msg.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn handle_scheme_request(req: Request<Vec<u8>>, responder: UriSchemeResponder) {
    let uri_str = req.uri().to_string();
    let parsed_url = match Url::parse(&uri_str)
        .or_else(|_| Url::parse(&format!("{MEDIA_SCHEME_ORIGIN}{uri_str}")))
    {
        Ok(u) => u,
        Err(_) => {
            responder.respond(plain_resp(StatusCode::BAD_REQUEST, "Invalid media URL"));
            return;
        }
    };

    let raw_path = parsed_url
        .query_pairs()
        .find(|(k, _)| k == "path")
        .map(|(_, v)| v.into_owned())
        .unwrap_or_default();

    if raw_path.is_empty() {
        responder.respond(plain_resp(StatusCode::BAD_REQUEST, "Missing path parameter"));
        return;
    }

    let Some(safe_path) = paths::resolve_allowed_media_path(&raw_path) else {
        responder.respond(plain_resp(StatusCode::FORBIDDEN, "Media path not allowed or missing"));
        return;
    };

    let range_header = req
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);

    tauri::async_runtime::spawn_blocking(move || {
        let mut file = match File::open(&safe_path) {
            Ok(f) => f,
            Err(_) => {
                responder.respond(plain_resp(StatusCode::NOT_FOUND, "File open failed"));
                return;
            }
        };
        let total_len = match file.metadata() {
            Ok(m) => m.len(),
            Err(_) => {
                responder.respond(plain_resp(StatusCode::INTERNAL_SERVER_ERROR, "Metadata failed"));
                return;
            }
        };
        let mime = content_type_for_path(&safe_path);

        if let Some(rh) = range_header {
            if let Some((start, end)) = parse_byte_range(&rh, total_len) {
                let len = end - start + 1;
                let mut buf = vec![0u8; len as usize];
                if file.seek(SeekFrom::Start(start)).is_ok() && file.read_exact(&mut buf).is_ok() {
                    let resp = Response::builder()
                        .status(StatusCode::PARTIAL_CONTENT)
                        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                        .header(header::ACCEPT_RANGES, "bytes")
                        .header(header::CONTENT_TYPE, mime)
                        .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total_len}"))
                        .header(header::CONTENT_LENGTH, len.to_string())
                        .body(buf)
                        .unwrap_or_else(|_| Response::new(Vec::new()));
                    responder.respond(resp);
                    return;
                }
            }
            let resp = Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header(header::CONTENT_RANGE, format!("bytes */{total_len}"))
                .body(Vec::new())
                .unwrap_or_else(|_| Response::new(Vec::new()));
            responder.respond(resp);
            return;
        }

        let mut buf = Vec::with_capacity(total_len.min(MAX_SINGLE_RANGE_CHUNK) as usize);
        if file.read_to_end(&mut buf).is_err() {
            responder.respond(plain_resp(StatusCode::INTERNAL_SERVER_ERROR, "Read failed"));
            return;
        }
        let resp = Response::builder()
            .status(StatusCode::OK)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_TYPE, mime)
            .header(header::CONTENT_LENGTH, buf.len().to_string())
            .header(header::CACHE_CONTROL, "public, max-age=86400")
            .body(buf)
            .unwrap_or_else(|_| Response::new(Vec::new()));
        responder.respond(resp);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comic_image_types_survive_disk_reads() {
        for ext in ["png", "webp", "gif", "avif", "bmp"] {
            let path = format!("page.{ext}");
            assert_eq!(content_type_for_path(Path::new(&path)), format!("image/{ext}"));
        }
        assert_eq!(content_type_for_path(Path::new("page.jpg")), "image/jpeg");
    }

    #[test]
    fn parse_range_variants() {
        assert_eq!(parse_byte_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_byte_range("bytes=900-", 1000), Some((900, 999)));
        assert_eq!(parse_byte_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_byte_range("bytes=1000-", 1000), None);
        assert_eq!(parse_byte_range("bytes=50-10", 1000), None);
    }
}
