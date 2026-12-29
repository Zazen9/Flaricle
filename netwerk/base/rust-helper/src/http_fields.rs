/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

mod alt_svc;
mod duplicate;
mod log_redaction;
mod server_timing;
mod wire;

use crate::http_decimal::complete_decimal;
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

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct HttpHeaderLine {
    pub(crate) name_length: u32,
    value_start: u32,
    value_length: u32,
}

#[repr(C)]
#[derive(Default)]
pub struct HttpFieldSpan {
    name_start: u32,
    name_length: u32,
    value_start: u32,
    value_length: u32,
    next: u32,
}

impl HttpHeaderLine {
    fn span(self, start: usize, next: usize) -> HttpFieldSpan {
        HttpFieldSpan {
            name_start: start as u32,
            name_length: self.name_length,
            value_start: start as u32 + self.value_start,
            value_length: self.value_length,
            next: next as u32,
        }
    }
}

// A zero name length denotes a malformed line. Offsets index the original nsACString.
pub(crate) fn header_line(line: &[u8]) -> HttpHeaderLine {
    let name_end = line
        .iter()
        .position(|&b| !token_symbol(b))
        .unwrap_or(line.len());
    if name_end == 0 || line.get(name_end) != Some(&b':') {
        return HttpHeaderLine::default();
    }

    let mut start = name_end + 1;
    let mut end = line.len();
    while start < end && matches!(line[start], b' ' | b'\t') {
        start += 1;
    }
    while start < end && matches!(line[end - 1], b' ' | b'\t') {
        end -= 1;
    }
    HttpHeaderLine {
        name_length: name_end as u32,
        value_start: start as u32,
        value_length: (end - start) as u32,
    }
}

#[no_mangle]
pub extern "C" fn rust_net_parse_header_line(line: &nsACString) -> HttpHeaderLine {
    header_line(line)
}

#[no_mangle]
pub extern "C" fn rust_net_parse_response_field(
    line: &nsACString,
    field: &mut HttpHeaderLine,
) -> nserror::nsresult {
    *field = header_line(line);
    // Wire responses reject NUL in values (httpwg/http-core issue 215).
    // A malformed field name still causes the entire line to be ignored.
    if field.name_length != 0 && line[field.value_start as usize..].contains(&0) {
        return nserror::NS_ERROR_DOM_INVALID_HEADER_VALUE;
    }
    nserror::NS_OK
}

#[no_mangle]
pub extern "C" fn rust_net_next_request_field(block: &nsACString, start: u32) -> HttpFieldSpan {
    let mut start = start as usize;
    while let Some(rest) = block.get(start..) {
        let Some(end) = rest.iter().position(|&b| b == b'\r') else {
            break;
        };
        let next = start + end + 1 + usize::from(rest.get(end + 1) == Some(&b'\n'));
        let field = header_line(&rest[..end]);
        if field.name_length != 0 {
            return field.span(start, next);
        }
        start = next;
    }
    HttpFieldSpan::default()
}

#[cfg(test)]
mod header_line_tests {
    use super::header_line;

    #[test]
    fn preserves_name_and_value_bytes() {
        for (line, value) in [
            (b"X-Name: \ta:b\t c \t".as_slice(), b"a:b\t c".as_slice()),
            (b"X-Name:\xff\0\r", b"\xff\0\r"),
            (b"X-Name:", b""),
            (b"X-Name:\t ", b""),
        ] {
            let field = header_line(line);
            assert_eq!(&line[..field.name_length as usize], b"X-Name");
            let start = field.value_start as usize;
            assert_eq!(&line[start..start + field.value_length as usize], value);
        }
    }

    #[test]
    fn rejects_invalid_field_names() {
        for line in [b"".as_slice(), b"Name", b":value", b"a b:x", b"\xff:x"] {
            assert_eq!(header_line(line).name_length, 0);
        }
    }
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

#[derive(Default)]
struct HttpParameter {
    end: u32,
    name_start: u32,
    name_length: u32,
    value_start: u32,
    value_length: u32,
    quoted: bool,
}

impl HttpParameter {
    fn name<'a>(&self, entry: &'a [u8]) -> &'a [u8] {
        &entry[self.name_start as usize..(self.name_start + self.name_length) as usize]
    }

    fn value<'a>(&self, entry: &'a [u8]) -> &'a [u8] {
        &entry[self.value_start as usize..(self.value_start + self.value_length) as usize]
    }
}

fn parameters(entry: &[u8], permissive: bool) -> impl Iterator<Item = HttpParameter> + '_ {
    let mut start = 0;
    std::iter::from_fn(move || {
        if start as usize >= entry.len() {
            return None;
        }
        let parameter = parse_parameter(entry, start, permissive);
        start = parameter.end + 1;
        Some(parameter)
    })
    .filter(|parameter| parameter.name_length != 0)
}

fn assign_parameter(entry: &[u8], parameter: Option<&HttpParameter>, output: &mut nsACString) {
    match parameter {
        Some(p) if p.quoted => assign_unquoted(p.value(entry), output),
        Some(p) => output.assign(p.value(entry)),
        None => output.truncate(),
    }
}

fn space(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\r')
}

#[no_mangle]
pub extern "C" fn rust_net_first_content_type_option(value: &nsACString, output: &mut nsACString) {
    let first = value.split(|&b| b == b',').next().unwrap_or_default();
    let whitespace = |b: &u8| matches!(*b, b' ' | b'\t' | b'\r' | b'\n');
    let start = first.iter().take_while(|b| whitespace(b)).count();
    let first = &first[start..];
    let trailing = first.iter().rev().take_while(|b| whitespace(b)).count();
    output.assign(&first[..first.len() - trailing]);
}

fn trim_field_space(field: &[u8]) -> &[u8] {
    let Some(start) = field.iter().position(|&b| !space(b)) else {
        return &[];
    };
    let end = field.iter().rposition(|&b| !space(b)).unwrap();
    &field[start..=end]
}

fn final_coding_is_chunked(field: &[u8]) -> bool {
    field
        .rsplit(|&b| b == b',')
        .map(trim_field_space)
        .find(|coding| !coding.is_empty())
        .is_some_and(|coding| coding.eq_ignore_ascii_case(b"chunked"))
}

#[repr(u8)]
#[derive(Debug, PartialEq, Eq)]
pub enum HttpChunkedCoding {
    Absent,
    NonFinal,
    Final,
}

fn classify_chunked(field: &[u8]) -> HttpChunkedCoding {
    // Token lookup historically stops at NUL, while final-coding lookup
    // uses the entire stored field, including embedded NUL bytes.
    let visible = field.split(|&b| b == 0).next().unwrap_or_default();
    if find_token(visible, b"chunked", b" \t,").is_none() {
        HttpChunkedCoding::Absent
    } else if final_coding_is_chunked(field) {
        HttpChunkedCoding::Final
    } else {
        HttpChunkedCoding::NonFinal
    }
}

#[no_mangle]
pub extern "C" fn rust_net_chunked_coding(field: &nsACString) -> HttpChunkedCoding {
    classify_chunked(field)
}

#[cfg(test)]
mod transfer_coding_tests {
    use super::{classify_chunked, HttpChunkedCoding::*};

    #[test]
    fn distinguishes_absent_nonfinal_and_final_codings() {
        for (field, expected) in [
            (b"gzip, ChUnKeD \t, ,".as_slice(), Final),
            (b"chunked, gzip", NonFinal),
            (b"chunked ;ext", NonFinal),
            (b"chunked;ext", Absent),
            (b"chunked\0", NonFinal),
            (b"gzip\0,chunked", Absent),
            (b" , ,", Absent),
            (b"", Absent),
        ] {
            assert_eq!(classify_chunked(field), expected);
        }
    }
}

fn repeated_field(fields: &[u8]) -> Option<&[u8]> {
    let mut values = fields.split(|&b| b == b',').map(trim_field_space);
    let first = values.next()?;
    values.all(|value| value == first).then_some(first)
}

fn comparable_content_length(original: &[u8]) -> &[u8] {
    let fields = trim_field_space(original);
    if fields.is_empty() {
        return original;
    }
    // Gecko's cross-line comparison ignores one terminal separator.
    repeated_field(fields.strip_suffix(b",").unwrap_or(fields)).unwrap_or(original)
}

fn response_content_length(header: &[u8]) -> Result<i64, nserror::nsresult> {
    // Fetch compares the text of every split value before interpreting the number.
    let first = repeated_field(header).ok_or(nserror::NS_ERROR_ILLEGAL_VALUE)?;
    complete_decimal(first).ok_or(nserror::NS_ERROR_NOT_AVAILABLE)
}

fn range_size(header: &[u8]) -> Option<i64> {
    let slash = header.iter().rposition(|&b| b == b'/')?;
    complete_decimal(&header[slash + 1..])
}

/// The caller borrows a NUL-terminated Content-Range value from the header array.
#[no_mangle]
pub unsafe extern "C" fn rust_net_range_size(header: *const c_char) -> i64 {
    range_size(unsafe { CStr::from_ptr(header) }.to_bytes()).unwrap_or(-1)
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
    use super::{comparable_content_length, range_size, response_content_length};
    use nserror::{NS_ERROR_ILLEGAL_VALUE, NS_ERROR_NOT_AVAILABLE};

    fn parsed_length(field: &[u8]) -> Result<i64, u32> {
        response_content_length(field).map_err(|error| error.0)
    }

    #[test]
    fn cross_line_comparison() {
        assert_eq!(comparable_content_length(b" 07, 07, \t"), b"07");
        for value in [b"07,7".as_slice(), b" 7,8 ", b"7,,", b"  "] {
            assert_eq!(comparable_content_length(value), value);
        }
        assert_eq!(comparable_content_length(b",,"), b"");
    }

    #[test]
    fn content_range_total() {
        assert_eq!(range_size(b"bytes 4-7/20"), Some(20));
        assert_eq!(range_size(b"legacy/part/ +42"), Some(42));
        for header in [b"bytes 4-7/*".as_slice(), b"42", b"bytes 4-7/20 "] {
            assert_eq!(range_size(header), None);
        }
    }

    #[test]
    fn repeated_values_require_identical_spelling() {
        assert_eq!(parsed_length(b" 012,\t012 "), Ok(12));
        for field in [b"012,12".as_slice(), b"12,", b"invalid,12"] {
            assert_eq!(parsed_length(field), Err(NS_ERROR_ILLEGAL_VALUE.0));
        }
    }

    #[test]
    fn numeric_boundaries() {
        assert_eq!(parsed_length(b"9223372036854775807"), Ok(i64::MAX));
        assert_eq!(parsed_length(b"-00"), Ok(0));
        assert_eq!(parsed_length(b"\x0b+12"), Ok(12));
        assert_eq!(parsed_length(b"42\0suffix"), Ok(42));
        for field in [
            b"".as_slice(),
            b",",
            b"2x",
            b"-1",
            b"9223372036854775808",
            b"1\x0c",
        ] {
            assert_eq!(parsed_length(field), Err(NS_ERROR_NOT_AVAILABLE.0));
        }
    }
}

fn parse_parameter(list: &[u8], start: u32, permissive: bool) -> HttpParameter {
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
