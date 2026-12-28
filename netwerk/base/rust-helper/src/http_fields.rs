/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nsstring::nsACString;
use std::ffi::{c_char, CStr};

/// The caller supplies a readable, nonempty byte range.
#[no_mangle]
pub unsafe extern "C" fn rust_net_is_http_token(start: *const u8, length: usize) -> bool {
    let bytes = unsafe { std::slice::from_raw_parts(start, length) };
    !bytes.is_empty() && bytes.iter().copied().all(token_symbol)
}

fn token_symbol(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b)
}

#[no_mangle]
pub extern "C" fn rust_net_is_reasonable_header_value(value: &nsACString) -> bool {
    !value.iter().any(|b| matches!(b, b'\r' | b'\n' | 0))
}

fn find_token(bytes: &[u8], token: &[u8], separators: &[u8]) -> Option<usize> {
    let last = bytes.len().checked_sub(token.len())?;
    (0..=last).find(|&start| {
        (start == 0 || separators.contains(&bytes[start - 1]))
            && bytes[start..start + token.len()].eq_ignore_ascii_case(token)
            && (start == last || separators.contains(&bytes[start + token.len()]))
    })
}

/// Inputs are NUL-terminated. A match borrows its address from the input.
#[no_mangle]
pub unsafe extern "C" fn rust_net_find_http_token(
    input: *const c_char,
    token: *const c_char,
    separators: *const c_char,
) -> *const c_char {
    if input.is_null() {
        return std::ptr::null();
    }
    let bytes = unsafe { CStr::from_ptr(input) }.to_bytes();
    let token = unsafe { CStr::from_ptr(token) }.to_bytes();
    let separators = unsafe { CStr::from_ptr(separators) }.to_bytes();
    match find_token(bytes, token, separators) {
        Some(start) => unsafe { input.add(start) },
        None => std::ptr::null(),
    }
}

pub(crate) fn quoted_end(bytes: &[u8], mut i: usize) -> usize {
    while i < bytes.len() {
        match bytes[i] {
            b'"' => break,
            b'\\' if i + 1 < bytes.len() => i += 2,
            _ => i += 1,
        }
    }
    i
}

pub(crate) fn field_end(bytes: &[u8], mut i: usize, separator: u8) -> usize {
    while i < bytes.len() {
        match bytes[i] {
            b if b == separator => break,
            b'"' => i = quoted_end(bytes, i + 1),
            _ => {}
        }
        if i < bytes.len() {
            i += 1;
        }
    }
    i
}

#[no_mangle]
pub extern "C" fn rust_net_http_list_end(header: &nsACString, start: u32) -> u32 {
    field_end(header, start as usize, b',') as u32
}

#[repr(C)]
#[derive(Default)]
pub struct HttpParameter {
    end: u32,
    name_start: u32,
    name_length: u32,
    value_start: u32,
    value_length: u32,
    quoted: bool,
}

fn space(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\r')
}

fn trim_field_space(field: &[u8]) -> &[u8] {
    let Some(start) = field.iter().position(|&b| !space(b)) else {
        return &[];
    };
    let end = field.iter().rposition(|&b| !space(b)).unwrap();
    &field[start..=end]
}

fn response_content_length(header: &[u8]) -> Result<i64, nserror::nsresult> {
    use nserror::{NS_ERROR_ILLEGAL_VALUE, NS_ERROR_NOT_AVAILABLE};

    // Fetch compares the text of every split value before interpreting the number.
    let mut values = header.split(|&b| b == b',').map(trim_field_space);
    let first = values.next().unwrap();
    if values.any(|value| value != first) {
        return Err(NS_ERROR_ILLEGAL_VALUE);
    }

    // Preserve the native strtoll boundary and leading C whitespace.
    let number = first.split(|&b| b == 0).next().unwrap();
    let text = std::str::from_utf8(number).map_err(|_| NS_ERROR_NOT_AVAILABLE)?;
    text.trim_start_matches([' ', '\t', '\n', '\r', '\x0b', '\x0c'])
        .parse::<i64>()
        .ok()
        .filter(|&n| n >= 0)
        .ok_or(NS_ERROR_NOT_AVAILABLE)
}

#[no_mangle]
pub extern "C" fn rust_net_parse_content_length(
    header: &nsACString,
    length: &mut i64,
) -> nserror::nsresult {
    match response_content_length(header) {
        Ok(value) => {
            *length = value;
            nserror::NS_OK
        }
        Err(error) => error,
    }
}

#[cfg(test)]
mod content_length_tests {
    use super::response_content_length;
    use nserror::{NS_ERROR_ILLEGAL_VALUE, NS_ERROR_NOT_AVAILABLE};

    #[test]
    fn repeated_values_require_identical_spelling() {
        assert_eq!(response_content_length(b" 012,\t012 "), Ok(12));
        for field in [b"012,12".as_slice(), b"12,", b"invalid,12"] {
            assert_eq!(response_content_length(field), Err(NS_ERROR_ILLEGAL_VALUE));
        }
    }

    #[test]
    fn numeric_boundaries() {
        assert_eq!(
            response_content_length(b"9223372036854775807"),
            Ok(i64::MAX)
        );
        assert_eq!(response_content_length(b"-00"), Ok(0));
        assert_eq!(response_content_length(b"\x0b+12"), Ok(12));
        assert_eq!(response_content_length(b"42\0suffix"), Ok(42));
        for field in [
            b"".as_slice(),
            b",",
            b"2x",
            b"-1",
            b"9223372036854775808",
            b"1\x0c",
        ] {
            assert_eq!(response_content_length(field), Err(NS_ERROR_NOT_AVAILABLE));
        }
    }
}

#[no_mangle]
pub extern "C" fn rust_net_http_parameter(
    list: &nsACString,
    start: u32,
    permissive: bool,
) -> HttpParameter {
    let end = field_end(list, start as usize, b';');
    let mut result = HttpParameter {
        end: end as u32,
        ..HttpParameter::default()
    };
    let field = &list[start as usize..end];
    let field = &field[..field.iter().position(|&b| b == 0).unwrap_or(field.len())];
    let mut i = 0;
    while i < field.len() && space(field[i]) {
        i += 1;
    }
    let name = i;
    while i < field.len() && !space(field[i]) && !matches!(field[i], b',' | b';' | b'=') {
        i += 1;
    }
    let name_length = field[name..i]
        .iter()
        .take_while(|&&b| token_symbol(b))
        .count();
    if name_length == 0 {
        return result;
    }
    result.name_start = start + name as u32;
    result.name_length = name_length as u32;
    while i < field.len() && space(field[i]) {
        i += 1;
    }
    if field.get(i) != Some(&b'=') {
        return result;
    }
    i += 1;
    while i < field.len() && space(field[i]) {
        i += 1;
    }
    if field.get(i) == Some(&b'"') {
        i += 1;
        result.quoted = true;
        let close = quoted_end(field, i);
        if close < field.len() {
            result.value_length = (close - i) as u32;
        }
    } else {
        result.value_length = field[i..]
            .iter()
            .take_while(|&&b| {
                !space(b) && !matches!(b, b',' | b';') && (permissive || token_symbol(b))
            })
            .count() as u32;
    }
    result.value_start = start + i as u32;
    result
}

#[no_mangle]
pub extern "C" fn rust_net_unquote_http_value(input: &nsACString, out: &mut nsACString) {
    assign_unquoted(input, out);
}

pub(crate) fn assign_unquoted(input: &[u8], out: &mut nsACString) {
    out.assign(input);
    if !input.contains(&b'\\') {
        return;
    }
    let bytes = out.to_mut();
    let mut read = 0;
    let mut written = 0;
    while read < bytes.len() {
        if bytes[read] == b'\\' && read + 1 < bytes.len() {
            read += 1;
        }
        bytes[written] = bytes[read];
        written += 1;
        read += 1;
    }
    // Every retained byte is initialized and written is at most the original length.
    unsafe { out.set_length(written as u32) };
}

pub(crate) fn tokenizer_word_start(b: u8) -> bool {
    // Gecko's byte tokenizer widens plain C char before Unicode case lookup.
    b.is_ascii_alphabetic()
        || b == b'_'
        || (c_char::MIN == 0
            && matches!(b, 0xb5 | 0xc0..=0xd6 | 0xd8..=0xde | 0xe0..=0xf6 | 0xf8..=0xff))
}
