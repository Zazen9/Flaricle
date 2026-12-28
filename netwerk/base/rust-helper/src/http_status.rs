/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nsstring::nsACString;
use std::ffi::c_char;

#[repr(u8)]
#[derive(Debug, PartialEq, Eq)]
pub enum HttpResponseDisposition {
    Final,
    SwitchingProtocols,
    EarlyHints,
    Interim,
}

#[no_mangle]
pub extern "C" fn rust_net_response_disposition(status: u16) -> HttpResponseDisposition {
    use HttpResponseDisposition::*;
    match status {
        101 => SwitchingProtocols,
        103 => EarlyHints,
        100..=199 => Interim,
        _ => Final,
    }
}

#[cfg(test)]
mod disposition_tests {
    use super::{rust_net_response_disposition, HttpResponseDisposition::*};

    #[test]
    fn informational_boundaries_and_upgrades() {
        for (status, expected) in [
            (99, Final),
            (100, Interim),
            (101, SwitchingProtocols),
            (102, Interim),
            (103, EarlyHints),
            (104, Interim),
            (199, Interim),
            (200, Final),
            (500, Final),
        ] {
            assert_eq!(rust_net_response_disposition(status), expected);
        }
    }
}

/// Maps a failed proxy CONNECT response for HTTP channels and DNS-over-HTTPS.
#[no_mangle]
pub extern "C" fn rust_net_proxy_response_error(status: u32) -> nserror::nsresult {
    use nserror::*;
    match status {
        300 | 301 | 302 | 303 | 307 | 308 => NS_ERROR_CONNECTION_REFUSED,
        // Deployed proxies use these statuses for DNS lookup failures.
        404 | 400 | 500 => NS_ERROR_UNKNOWN_HOST,
        401 => NS_ERROR_PROXY_UNAUTHORIZED,
        402 => NS_ERROR_PROXY_PAYMENT_REQUIRED,
        403 => NS_ERROR_PROXY_FORBIDDEN,
        405 => NS_ERROR_PROXY_METHOD_NOT_ALLOWED,
        406 => NS_ERROR_PROXY_NOT_ACCEPTABLE,
        407 => NS_ERROR_PROXY_AUTHENTICATION_FAILED,
        408 => NS_ERROR_PROXY_REQUEST_TIMEOUT,
        409 => NS_ERROR_PROXY_CONFLICT,
        410 => NS_ERROR_PROXY_GONE,
        411 => NS_ERROR_PROXY_LENGTH_REQUIRED,
        412 => NS_ERROR_PROXY_PRECONDITION_FAILED,
        413 => NS_ERROR_PROXY_REQUEST_ENTITY_TOO_LARGE,
        414 => NS_ERROR_PROXY_REQUEST_URI_TOO_LONG,
        415 => NS_ERROR_PROXY_UNSUPPORTED_MEDIA_TYPE,
        416 => NS_ERROR_PROXY_REQUESTED_RANGE_NOT_SATISFIABLE,
        417 => NS_ERROR_PROXY_EXPECTATION_FAILED,
        421 => NS_ERROR_PROXY_MISDIRECTED_REQUEST,
        425 => NS_ERROR_PROXY_TOO_EARLY,
        426 => NS_ERROR_PROXY_UPGRADE_REQUIRED,
        428 => NS_ERROR_PROXY_PRECONDITION_REQUIRED,
        429 => NS_ERROR_PROXY_TOO_MANY_REQUESTS,
        431 => NS_ERROR_PROXY_REQUEST_HEADER_FIELDS_TOO_LARGE,
        451 => NS_ERROR_PROXY_UNAVAILABLE_FOR_LEGAL_REASONS,
        501 => NS_ERROR_PROXY_NOT_IMPLEMENTED,
        502 => NS_ERROR_PROXY_BAD_GATEWAY,
        // Squid uses 503 for a failed connection to the target.
        503 => NS_ERROR_CONNECTION_REFUSED,
        504 => NS_ERROR_PROXY_GATEWAY_TIMEOUT,
        505 => NS_ERROR_PROXY_VERSION_NOT_SUPPORTED,
        506 => NS_ERROR_PROXY_VARIANT_ALSO_NEGOTIATES,
        510 => NS_ERROR_PROXY_NOT_EXTENDED,
        511 => NS_ERROR_PROXY_NETWORK_AUTHENTICATION_REQUIRED,
        _ => NS_ERROR_PROXY_CONNECTION_REFUSED,
    }
}

#[cfg(test)]
mod proxy_tests {
    use super::rust_net_proxy_response_error;
    use nserror::*;

    #[test]
    fn connect_statuses() {
        for (status, error) in [
            (206, NS_ERROR_PROXY_CONNECTION_REFUSED),
            (302, NS_ERROR_CONNECTION_REFUSED),
            (304, NS_ERROR_PROXY_CONNECTION_REFUSED),
            (400, NS_ERROR_UNKNOWN_HOST),
            (404, NS_ERROR_UNKNOWN_HOST),
            (407, NS_ERROR_PROXY_AUTHENTICATION_FAILED),
            (429, NS_ERROR_PROXY_TOO_MANY_REQUESTS),
            (500, NS_ERROR_UNKNOWN_HOST),
            (502, NS_ERROR_PROXY_BAD_GATEWAY),
            (503, NS_ERROR_CONNECTION_REFUSED),
            (504, NS_ERROR_PROXY_GATEWAY_TIMEOUT),
            (511, NS_ERROR_PROXY_NETWORK_AUTHENTICATION_REQUIRED),
            (u32::MAX, NS_ERROR_PROXY_CONNECTION_REFUSED),
        ] {
            assert_eq!(rust_net_proxy_response_error(status), error);
        }
    }
}

/// Return a process-lifetime, NUL-terminated literal suitable for Gecko's AssignLiteral.
#[no_mangle]
pub extern "C" fn rust_net_reason_phrase(code: u16, length: &mut u32) -> *const c_char {
    let phrase = match code {
        100 => c"Continue",
        101 => c"Switching Protocols",
        200 => c"OK",
        201 => c"Created",
        202 => c"Accepted",
        203 => c"Non Authoritative",
        204 => c"No Content",
        205 => c"Reset Content",
        206 => c"Partial Content",
        207 => c"Multi-Status",
        208 => c"Already Reported",
        300 => c"Multiple Choices",
        301 => c"Moved Permanently",
        302 => c"Found",
        303 => c"See Other",
        304 => c"Not Modified",
        305 => c"Use Proxy",
        307 => c"Temporary Redirect",
        308 => c"Permanent Redirect",
        400 => c"Bad Request",
        401 => c"Unauthorized",
        402 => c"Payment Required",
        403 => c"Forbidden",
        404 => c"Not Found",
        405 => c"Method Not Allowed",
        406 => c"Not Acceptable",
        407 => c"Proxy Authentication Required",
        408 => c"Request Timeout",
        409 => c"Conflict",
        410 => c"Gone",
        411 => c"Length Required",
        412 => c"Precondition Failed",
        413 => c"Request Entity Too Large",
        414 => c"Request URI Too Long",
        415 => c"Unsupported Media Type",
        416 => c"Requested Range Not Satisfiable",
        417 => c"Expectation Failed",
        418 => c"I'm a teapot",
        421 => c"Misdirected Request",
        422 => c"Unprocessable Entity",
        423 => c"Locked",
        424 => c"Failed Dependency",
        425 => c"Too Early",
        426 => c"Upgrade Required",
        428 => c"Precondition Required",
        429 => c"Too Many Requests",
        431 => c"Request Header Fields Too Large",
        451 => c"Unavailable For Legal Reasons",
        500 => c"Internal Server Error",
        501 => c"Not Implemented",
        502 => c"Bad Gateway",
        503 => c"Service Unavailable",
        504 => c"Gateway Timeout",
        505 => c"HTTP Version Unsupported",
        506 => c"Variant Also Negotiates",
        507 => c"Insufficient Storage ",
        508 => c"Loop Detected",
        510 => c"Not Extended",
        511 => c"Network Authentication Required",
        _ => return std::ptr::null(),
    };
    *length = phrase.to_bytes().len() as u32;
    phrase.as_ptr()
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum ParsedHttpVersion {
    Http09 = 9,
    Http10 = 10,
    Http11 = 11,
    Http2 = 20,
    Http3 = 30,
}

pub(crate) fn request_line_suffix(version: i32) -> &'static str {
    match version {
        v if v == ParsedHttpVersion::Http09 as i32 => " HTTP/0.9\r\n",
        v if v == ParsedHttpVersion::Http11 as i32 => " HTTP/1.1\r\n",
        _ => " HTTP/1.0\r\n",
    }
}

pub(crate) fn response_line_prefix(version: i32) -> Option<&'static str> {
    match version {
        v if v == ParsedHttpVersion::Http09 as i32 => None,
        v if v == ParsedHttpVersion::Http11 as i32 => Some("HTTP/1.1 "),
        v if v == ParsedHttpVersion::Http2 as i32 => Some("HTTP/2 "),
        v if v == ParsedHttpVersion::Http3 as i32 => Some("HTTP/3 "),
        _ => Some("HTTP/1.0 "),
    }
}

#[cfg(test)]
mod serialization_tests {
    use super::*;

    #[test]
    fn version_text_for_requests_and_responses() {
        for (version, request, response) in [
            (0, " HTTP/1.0\r\n", Some("HTTP/1.0 ")),
            (9, " HTTP/0.9\r\n", None),
            (10, " HTTP/1.0\r\n", Some("HTTP/1.0 ")),
            (11, " HTTP/1.1\r\n", Some("HTTP/1.1 ")),
            (20, " HTTP/1.0\r\n", Some("HTTP/2 ")),
            (30, " HTTP/1.0\r\n", Some("HTTP/3 ")),
        ] {
            assert_eq!(request_line_suffix(version), request);
            assert_eq!(response_line_prefix(version), response);
        }
    }
}

fn decimal_prefix(bytes: &[u8]) -> Option<(u32, &[u8])> {
    if !bytes.first()?.is_ascii_digit() {
        return None;
    }
    let mut number = 0u32;
    let mut i = 0;
    while let Some(&digit) = bytes.get(i).filter(|b| b.is_ascii_digit()) {
        number = number
            .checked_mul(10)?
            .checked_add(u32::from(digit - b'0'))?;
        i += 1;
    }
    Some((number, &bytes[i..]))
}

fn version(bytes: &[u8]) -> ParsedHttpVersion {
    use ParsedHttpVersion::*;
    let Some(rest) = bytes.strip_prefix(b"HTTP") else {
        return if bytes
            .get(..4)
            .is_some_and(|v| v.eq_ignore_ascii_case(b"ICY "))
        {
            Http10
        } else {
            Http09
        };
    };
    if rest
        .first()
        .is_some_and(|&b| crate::http_fields::tokenizer_word_start(b) || b.is_ascii_digit())
    {
        return Http09;
    }
    match rest.strip_prefix(b"/").and_then(decimal_prefix) {
        Some((3, _)) => Http3,
        Some((2, _)) => Http2,
        Some((1, rest))
            if rest
                .strip_prefix(b".")
                .and_then(decimal_prefix)
                .is_some_and(|(minor, _)| minor >= 1) =>
        {
            Http11
        }
        _ => Http10,
    }
}

#[repr(C)]
pub struct ParsedStatusLine {
    version: ParsedHttpVersion,
    code: u16,
    reason_start: u32,
    default_reason: bool,
    valid: bool,
}

fn parse_line(bytes: &[u8]) -> ParsedStatusLine {
    let mut result = ParsedStatusLine {
        version: version(bytes),
        code: 200,
        reason_start: bytes.len() as u32,
        default_reason: false,
        valid: true,
    };
    let Some(space) = bytes
        .iter()
        .position(|&b| b == b' ')
        .filter(|_| result.version != ParsedHttpVersion::Http09)
    else {
        result.default_reason = true;
        return result;
    };
    let whitespace = |b: &u8| matches!(b, b' ' | b'\t' | b'\r' | b'\n');
    let after_space = &bytes[space + 1..];
    let start = after_space
        .iter()
        .position(|b| !whitespace(b))
        .unwrap_or(after_space.len());
    let tail = &after_space[start..];
    let digits = tail
        .iter()
        .take(4)
        .take_while(|b| b.is_ascii_digit())
        .count();
    if !(1..=3).contains(&digits) || tail.get(digits).is_some_and(|b| !whitespace(b)) {
        result.valid = false;
        return result;
    }
    result.code = tail[..digits]
        .iter()
        .fold(0u16, |n, b| n * 10 + u16::from(*b - b'0'));
    let reason = &tail[digits..];
    if let Some(offset) = reason.iter().position(|b| !whitespace(b)) {
        result.reason_start = (bytes.len() - reason.len() + offset) as u32;
    }
    result
}

#[no_mangle]
pub extern "C" fn rust_net_parse_status_line(line: &nsACString) -> ParsedStatusLine {
    parse_line(line)
}

fn locate_response_start(
    bytes: &[u8],
    partial: &mut nsACString,
    allow_partial: bool,
    allow_legacy: bool,
) -> Option<usize> {
    const HTTP: &[u8] = b"HTTP/1.";
    if allow_partial && bytes.len() < HTTP.len() {
        return bytes
            .eq_ignore_ascii_case(&HTTP[..bytes.len()])
            .then_some(0);
    }
    if !partial.is_empty() {
        let suffix = &HTTP[partial.len()..];
        let count = bytes.len().min(suffix.len());
        if bytes[..count].eq_ignore_ascii_case(&suffix[..count]) {
            partial.append(&bytes[..count]);
            // The completed prefix already resides in the transaction line buffer.
            return (count == suffix.len()).then_some(count);
        }
        partial.truncate();
    }
    let mut legacy = allow_legacy;
    for (offset, &byte) in bytes.iter().enumerate() {
        let rest = &bytes[offset..];
        if byte.eq_ignore_ascii_case(&b'H') {
            let count = HTTP.len().min(rest.len());
            if rest[..count].eq_ignore_ascii_case(&HTTP[..count]) {
                if count == HTTP.len() {
                    return Some(offset);
                }
                partial.assign(rest);
                return None;
            }
        }
        // HTTP/2, HTTP/3 and ShoutCast ICY status lines occur on HTTP/1 connections.
        if legacy {
            for prefix in [b"HTTP/2".as_slice(), b"HTTP/3", b"ICY "] {
                if rest
                    .get(..prefix.len())
                    .is_some_and(|s| s.eq_ignore_ascii_case(prefix))
                {
                    return Some(offset);
                }
            }
            legacy = matches!(byte, b' ' | b'\r' | b'\n' | b'\t');
        }
    }
    None
}

#[no_mangle]
pub extern "C" fn rust_net_locate_response_start(
    bytes: &nsACString,
    partial: &mut nsACString,
    allow_partial: bool,
    allow_legacy: bool,
) -> i64 {
    locate_response_start(bytes, partial, allow_partial, allow_legacy)
        .map_or(-1, |offset| offset as i64)
}

#[cfg(test)]
mod response_start_tests {
    use super::*;
    use nsstring::nsCString;

    #[test]
    fn resumes_prefix_or_rescans_after_mismatch() {
        let mut partial = nsCString::new();
        for (bytes, offset, saved) in [
            (b"junkHt".as_slice(), None, b"Ht".as_slice()),
            (b"T", None, b"HtT"),
            (b"p/1.1", Some(4), b"HtTp/1."),
        ] {
            assert_eq!(
                locate_response_start(bytes, &mut partial, false, false),
                offset
            );
            assert_eq!(&partial[..], saved);
        }
        partial.assign(&b"Ht"[..]);
        assert_eq!(
            locate_response_start(b"Xhttp/1.", &mut partial, false, false),
            Some(1)
        );
        assert!(partial.is_empty());
    }

    #[test]
    fn legacy_prefixes_only_follow_allowed_whitespace() {
        for (bytes, probe, legacy, expected) in [
            (b"\t ICY ok".as_slice(), false, true, Some(2)),
            (b"\x0cICY ok", false, true, None),
            (b"hTtP/3", false, true, Some(0)),
            (b" HTTP/2", false, false, None),
            (b"junkHTTP/2", false, true, None),
            (b"ICY ", true, true, None),
            (b"hTt", true, true, Some(0)),
        ] {
            let mut partial = nsCString::new();
            assert_eq!(
                locate_response_start(bytes, &mut partial, probe, legacy),
                expected
            );
            assert!(partial.is_empty());
        }
    }
}

#[repr(u8)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum BufferedHttpLine {
    #[default]
    Append,
    Unfold,
    Parse,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct HttpLineSegment {
    consumed: u32,
    length: u32,
    complete: bool,
    previous: BufferedHttpLine,
    borrow_until_next: bool,
}

#[repr(C)]
pub struct HttpLineSegments {
    segments: [HttpLineSegment; 16],
    count: u32,
}

fn line_segments(mut bytes: &[u8], mut pending: bool, mut have_status: bool) -> HttpLineSegments {
    let mut batch = HttpLineSegments {
        segments: [HttpLineSegment::default(); 16],
        count: 0,
    };
    for index in 0..batch.segments.len() {
        if bytes.is_empty() {
            break;
        }
        let newline = memchr::memchr(b'\n', bytes);
        let end = newline.unwrap_or(bytes.len());
        let content = bytes[..end].strip_suffix(b"\r").unwrap_or(&bytes[..end]);
        let complete = newline.is_some();
        let consumed = end + usize::from(complete);
        let previous = if !pending || (!complete && content.is_empty()) {
            BufferedHttpLine::Append
        } else if have_status && matches!(content.first(), Some(b' ' | b'\t')) {
            BufferedHttpLine::Unfold
        } else {
            have_status = true;
            BufferedHttpLine::Parse
        };
        pending = complete;
        if index != 0 && previous == BufferedHttpLine::Parse {
            batch.segments[index - 1].borrow_until_next = true;
        }
        batch.segments[index] = HttpLineSegment {
            consumed: consumed as u32,
            length: (content.len() + usize::from(complete)) as u32,
            complete,
            previous,
            borrow_until_next: false,
        };
        batch.count += 1;
        // Leave bytes following the empty line to the next response or body reader.
        if content.is_empty() && complete {
            break;
        }
        bytes = &bytes[consumed..];
    }
    batch
}

#[no_mangle]
pub extern "C" fn rust_net_http_line_segments(
    bytes: &nsACString,
    pending: bool,
    have_status: bool,
) -> HttpLineSegments {
    line_segments(bytes, pending, have_status)
}

#[cfg(test)]
mod segment_tests {
    use super::*;

    #[test]
    fn borrowed_segments_end_before_a_known_parse() {
        let batch = line_segments(b"A: one\r\nB: two\n more\nC: three\n", false, true);
        let flags: Vec<_> = batch.segments[..batch.count as usize]
            .iter()
            .map(|segment| segment.borrow_until_next)
            .collect();
        assert_eq!(flags, [true, false, true, false]);
    }

    #[test]
    fn status_lines_and_folded_fields_across_reads() {
        use BufferedHttpLine::*;
        let actions = |bytes: &[u8], pending, have_status| {
            let batch = line_segments(bytes, pending, have_status);
            batch.segments[..batch.count as usize]
                .iter()
                .map(|s| s.previous)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            actions(
                b"HTTP/1.1 200 OK\r\n X: one\n\ttwo\r\nY: three\n\n",
                false,
                false
            ),
            [Append, Parse, Unfold, Parse, Parse]
        );
        assert_eq!(actions(b" next", true, true), [Unfold]);
        assert_eq!(actions(b" next", true, false), [Parse]);
        assert_eq!(actions(b" next", false, true), [Append]);
        assert_eq!(actions(b"\r", true, true), [Append]);
    }

    #[test]
    fn wire_lengths_and_normalized_lengths() {
        let lengths = |bytes: &[u8]| {
            let batch = line_segments(bytes, false, false);
            batch.segments[..batch.count as usize]
                .iter()
                .map(|s| (s.consumed, s.length, s.complete))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            lengths(b"abc\r\nx\n\r\nbody"),
            [(5, 4, true), (2, 2, true), (2, 1, true)]
        );
        assert_eq!(lengths(b"abc\r"), [(4, 3, false)]);
        assert_eq!(lengths(b"\r"), [(1, 0, false)]);
        assert_eq!(lengths(b"\nbody"), [(1, 1, true)]);
        assert!(lengths(b"").is_empty());
        let block = b"x\n".repeat(17);
        assert_eq!(line_segments(&block, false, false).count, 16);
        assert_eq!(lengths(&block[32..]), [(2, 2, true)]);
    }
}
