/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use crate::http_fields::{header_line, HttpHeaderLine};
use nsstring::nsACString;

#[repr(C)]
#[derive(Debug, PartialEq, Eq)]
pub enum CachedLineState {
    Line,
    End,
    Incomplete,
}

struct CachedHeaderLine {
    state: CachedLineState,
    length: u32,
}

fn cached_line(bytes: &[u8]) -> CachedHeaderLine {
    use CachedLineState::*;
    let mut state = End;
    let mut length = 0;
    for (i, &b) in bytes.iter().enumerate() {
        if b == 0 {
            break;
        }
        if b == b'\r' && bytes.get(i + 1) == Some(&b'\n') {
            state = Line;
            length = i as u32;
            break;
        }
        state = Incomplete;
    }
    CachedHeaderLine { state, length }
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct CachedField {
    start: u32,
    field: HttpHeaderLine,
}

#[repr(C)]
pub struct CachedFieldBatch {
    lines: [CachedField; 16],
    count: u32,
    next: u32,
    status_length: u32,
    state: CachedLineState,
}

// Cache metadata uses a NUL boundary even when its backing string has more bytes.
#[no_mangle]
pub extern "C" fn rust_net_cached_fields(
    block: &nsACString,
    start: u32,
    original: bool,
) -> CachedFieldBatch {
    cached_fields(block, start, original)
}

fn cached_fields(block: &[u8], start: u32, original: bool) -> CachedFieldBatch {
    let mut batch = CachedFieldBatch {
        lines: [CachedField::default(); 16],
        count: 0,
        next: start,
        status_length: 0,
        state: CachedLineState::Line,
    };
    while (batch.count as usize) < batch.lines.len() {
        let offset = batch.next;
        let remaining = &block[offset as usize..];
        let line = cached_line(remaining);
        if line.state != CachedLineState::Line {
            batch.state = if !original && offset == 0 {
                CachedLineState::Incomplete
            } else {
                line.state
            };
            break;
        }
        batch.next += line.length + 2;
        if !original && offset == 0 {
            batch.status_length = line.length;
            continue;
        }
        let field = header_line(&remaining[..line.length as usize]);
        if field.name_length == 0 {
            if original {
                batch.state = CachedLineState::End;
                break;
            }
            continue;
        }
        batch.lines[batch.count as usize] = CachedField {
            start: offset,
            field,
        };
        batch.count += 1;
    }
    batch
}

fn imf_fixdate(value: &[u8]) -> Option<u32> {
    if value.len() != 29 || &value[3..5] != b", " || &value[25..] != b" GMT" {
        return None;
    }
    let time = httpdate::parse_http_date(std::str::from_utf8(value).ok()?).ok()?;
    let seconds = time.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
    Some(seconds as u32)
}

#[no_mangle]
pub extern "C" fn rust_net_parse_imf_fixdate(value: &nsACString) -> i64 {
    imf_fixdate(value).map_or(-1, i64::from)
}

/// Receives the canonical Gecko atom spelling, independent of the wire casing.
#[no_mangle]
pub extern "C" fn rust_net_can_update_cached_header(name: &nsACString) -> bool {
    !matches!(
        &name[..],
        b"Connection" | b"Proxy-Connection" | b"Keep-Alive" | b"Proxy-Authenticate"
        | b"Proxy-Authorization" | b"TE" | b"Trailer" | b"Transfer-Encoding" | b"Upgrade"
        | b"Content-Location" | b"Content-MD5" | b"Etag"
        // Preserve the cached representation, including when a 304 reports a zero length.
        | b"Content-Encoding" | b"Content-Range" | b"Content-Type" | b"Content-Length"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_records_have_distinct_malformed_field_rules() {
        let block = b"S\r\nBad Name: x\r\nx: y\r\npartial";
        let effective = cached_fields(block, 0, false);
        assert_eq!(effective.status_length, 1);
        assert_eq!(effective.count, 1);
        assert_eq!(&block[effective.lines[0].start as usize..][..4], b"x: y");
        assert_eq!(effective.state, CachedLineState::Incomplete);
        let originals = cached_fields(block, 3, true);
        assert_eq!(originals.count, 0);
        assert_eq!(originals.state, CachedLineState::End);
        assert_eq!(
            cached_fields(b"", 0, false).state,
            CachedLineState::Incomplete
        );
        assert_eq!(cached_fields(b"", 0, true).state, CachedLineState::End);
    }

    #[test]
    fn canonical_http_dates() {
        assert_eq!(imf_fixdate(b"Thu, 01 Jan 1970 00:00:00 GMT"), Some(0));
        assert_eq!(
            imf_fixdate(b"Sun, 06 Nov 1994 08:49:37 GMT"),
            Some(784111777)
        );
        assert_eq!(
            imf_fixdate(b"Tue, 29 Feb 2000 00:00:00 GMT"),
            Some(951782400)
        );
        assert_eq!(imf_fixdate(b"Sunday, 06-Nov-94 08:49:37 GMT"), None);
        assert_eq!(imf_fixdate(b"Sun, 31 Feb 2000 00:00:00 GMT"), None);
    }

    #[test]
    fn metadata_boundaries() {
        use CachedLineState::*;
        for (input, state, length) in [
            (b"one\r\ntwo".as_slice(), Line, 3),
            (b"a\rb\n\r\n", Line, 4),
            (b"\r\n", Line, 0),
            (b"", End, 0),
            (b"\0tail", End, 0),
            (b"x\0\r\n", Incomplete, 0),
            (b"x\r", Incomplete, 0),
        ] {
            let line = cached_line(input);
            assert_eq!((line.state, line.length), (state, length));
        }
    }
}
