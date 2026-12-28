/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nsstring::nsACString;
use std::ffi::c_char;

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
