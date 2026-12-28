/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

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
