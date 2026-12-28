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
    length: u32,
    field: HttpHeaderLine,
}

#[repr(C)]
pub struct CachedFieldBatch {
    lines: [CachedField; 16],
    count: u32,
    state: CachedLineState,
}

// Cache metadata uses a NUL boundary even when its backing string has more bytes.
#[no_mangle]
pub extern "C" fn rust_net_cached_fields(
    block: &nsACString,
    start: u32,
    original: bool,
) -> CachedFieldBatch {
    let mut batch = CachedFieldBatch {
        lines: [CachedField::default(); 16],
        count: 0,
        state: CachedLineState::Line,
    };
    let mut offset = start as usize;
    for slot in &mut batch.lines {
        let remaining = &block[offset..];
        let line = cached_line(remaining);
        if line.state != CachedLineState::Line {
            batch.state = line.state;
            break;
        }
        slot.length = line.length;
        if original || offset != 0 {
            slot.field = header_line(&remaining[..line.length as usize]);
        }
        batch.count += 1;
        offset += line.length as usize + 2;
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
