/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

use std::ffi::c_void;

use nsstring::nsACString;

fn parse_chunk_size(line: &[u8], strict: bool) -> Option<u32> {
    let mut parts = line.splitn(2, |&byte| byte == b';');
    let size = parts.next()?;
    if strict
        && parts.next().is_some_and(|ext| {
            ext.iter()
                .any(|&byte| byte.is_ascii_control() && byte != b'\t')
        })
    {
        return None;
    }
    let end = size
        .iter()
        .rposition(|byte| !matches!(byte, b' ' | b'\t'))?;
    size[..=end].iter().try_fold(0u32, |value, &byte| {
        let digit = char::from(byte).to_digit(16)?;
        value.checked_mul(16)?.checked_add(digit)
    })
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum HttpChunkPhase {
    Size,
    DataEnd,
    Trailers,
    Finished,
}

#[repr(C)]
pub struct HttpChunkState {
    pub phase: HttpChunkPhase,
    pub remaining: u32,
}

impl HttpChunkState {
    fn parse_line<'a>(&mut self, raw: &'a [u8], strict: bool) -> Result<Option<&'a [u8]>, ()> {
        // RFC 9112 section 7.1 requires every framing line to end in CRLF.
        let line = match raw.strip_suffix(b"\r") {
            Some(line) => line,
            None if strict => return Err(()),
            None => raw,
        };
        if line.contains(&0) || (strict && line.contains(&b'\r')) {
            return Err(());
        }
        self.phase = match self.phase {
            HttpChunkPhase::Size => {
                self.remaining = parse_chunk_size(line, strict).ok_or(())?;
                if self.remaining == 0 {
                    HttpChunkPhase::Trailers
                } else {
                    HttpChunkPhase::DataEnd
                }
            }
            HttpChunkPhase::DataEnd if line.is_empty() => HttpChunkPhase::Size,
            HttpChunkPhase::Trailers if line.is_empty() => HttpChunkPhase::Finished,
            HttpChunkPhase::Trailers => return Ok(Some(line)),
            _ => return Err(()),
        };
        Ok(None)
    }
}

pub type HttpTrailerCallback = extern "C" fn(*mut c_void, *const u8, u32);

/// # Safety
/// For a nonzero count, buf points to count exclusively writable initialized bytes.
/// The synchronous trailer callback borrows its line only until it returns.
#[no_mangle]
pub unsafe extern "C" fn rust_net_decode_chunks(
    state: &mut HttpChunkState,
    partial: &mut nsACString,
    strict: bool,
    buf: *mut u8,
    count: u32,
    content_read: &mut u32,
    content_remaining: &mut u32,
    max_line_length: u32,
    trailer_context: *mut c_void,
    trailer: HttpTrailerCallback,
) -> bool {
    *content_read = 0;
    if count == 0 {
        *content_remaining = 0;
        return true;
    }
    let bytes = unsafe { std::slice::from_raw_parts_mut(buf, count as usize) };
    let mut cursor = 0;
    while cursor < bytes.len() {
        if state.remaining != 0 {
            let amount = (count - cursor as u32).min(state.remaining);
            let end = cursor + amount as usize;
            bytes.copy_within(cursor..end, *content_read as usize);
            cursor = end;
            state.remaining -= amount;
            *content_read += amount;
            continue;
        }
        if state.phase == HttpChunkPhase::Finished {
            bytes.copy_within(cursor.., *content_read as usize);
            break;
        }

        let unread = &bytes[cursor..];
        let newline = unread.iter().position(|&b| b == b'\n');
        let len = newline.unwrap_or(unread.len());
        if len > (max_line_length as usize).saturating_sub(partial.len()) {
            partial.truncate();
            return false;
        }
        let segment = &unread[..len];
        if newline.is_none() {
            partial.append(segment);
            cursor = bytes.len();
            break;
        }
        let line = if partial.is_empty() {
            segment
        } else {
            partial.append(segment);
            &partial[..]
        };
        let parsed = state.parse_line(line, strict);
        if let Ok(Some(value)) = parsed {
            trailer(trailer_context, value.as_ptr(), value.len() as u32);
        }
        let valid = parsed.is_ok();
        if !partial.is_empty() {
            partial.truncate();
        }
        if !valid {
            return false;
        }
        cursor += len + 1;
    }
    *content_remaining = count - cursor as u32;
    true
}

#[derive(Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum HttpResponseStart {
    Ordinary,
    SwitchProtocols,
    NoBody,
    RequestTimeout,
    Misdirected,
    TooEarly,
}

#[no_mangle]
pub extern "C" fn rust_net_response_start(status: u16) -> HttpResponseStart {
    match status {
        101 => HttpResponseStart::SwitchProtocols,
        204 | 205 | 304 => HttpResponseStart::NoBody,
        408 => HttpResponseStart::RequestTimeout,
        421 => HttpResponseStart::Misdirected,
        425 => HttpResponseStart::TooEarly,
        _ => HttpResponseStart::Ordinary,
    }
}

/// Split an unchunked socket read at the declared body boundary. Old
/// nonpersistent HTTP/1.0 servers can understate the length, so Gecko allows
/// their observed body to grow unless the stream is reserved for an upgrade.
#[no_mangle]
pub extern "C" fn rust_net_read_http_body(
    available: u32,
    enforce_length: bool,
    length: &mut i64,
    total: &mut i64,
    consumed: &mut u32,
) -> bool {
    let count = if *length >= 0 && enforce_length {
        i64::from(available).min(length.saturating_sub(*total).max(0)) as u32
    } else {
        available
    };
    let Some(next) = total.checked_add(i64::from(count)) else {
        return false;
    };
    if *length >= 0 && !enforce_length {
        *length = (*length).max(next);
    }
    *total = next;
    *consumed = count;
    true
}

#[repr(u32)]
#[derive(Clone, Copy)]
pub enum FrameCheckLevel {
    Lax,
    Soft,
    StrictChunked,
    Strict,
}

/// Called on a clean close with an incomplete, explicitly framed response.
/// Soft enforcement tolerates a missing terminal chunk at a chunk boundary
/// and lets content decoders validate their own streams.
#[no_mangle]
pub extern "C" fn rust_net_report_partial_body(
    level: FrameCheckLevel,
    status: u16,
    http11_or_later: bool,
    chunked: bool,
    inside_chunk: bool,
    check_plain_length: bool,
) -> bool {
    if !http11_or_later || !(200..300).contains(&status) {
        return false;
    }
    match level {
        FrameCheckLevel::Lax => false,
        FrameCheckLevel::Strict => true,
        FrameCheckLevel::StrictChunked if chunked => true,
        _ if chunked => inside_chunk,
        _ => check_plain_length,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunk_size_boundaries() {
        for strict in [false, true] {
            for (line, expected) in [
                (&b"000;end"[..], Some(0)),
                (b"000FfFfFfFf \t;key=\t\xff", Some(u32::MAX)),
                (b"100000000", None),
                (b" a", None),
                (b"a b", None),
                (b"\t;ignored", None),
                (b"", None),
                (b"0x10", None),
                (b"1;ok;\x7f", if strict { None } else { Some(1) }),
                (b"f;\x01", if strict { None } else { Some(15) }),
            ] {
                assert_eq!(parse_chunk_size(line, strict), expected);
            }
        }
    }

    #[test]
    fn status_dispatch_preserves_upgrade_body_and_retry_behavior() {
        use HttpResponseStart::*;
        for (status, action) in [
            (100, Ordinary),
            (101, SwitchProtocols),
            (200, Ordinary),
            (204, NoBody),
            (205, NoBody),
            (206, Ordinary),
            (304, NoBody),
            (408, RequestTimeout),
            (421, Misdirected),
            (425, TooEarly),
            (500, Ordinary),
        ] {
            assert_eq!(rust_net_response_start(status), action);
        }
    }

    #[test]
    fn incomplete_body_enforcement_depends_on_the_framing_mode() {
        use FrameCheckLevel::*;
        // Mid-chunk, chunk boundary, plain length underrun, decoded length underrun.
        for (level, expected) in [
            (Lax, [false, false, false, false]),
            (Soft, [true, false, true, false]),
            (StrictChunked, [true, true, true, false]),
            (Strict, [true, true, true, true]),
        ] {
            for ((chunked, inside, plain), report) in [
                (true, true, false),
                (true, false, true),
                (false, false, true),
                (false, false, false),
            ]
            .into_iter()
            .zip(expected)
            {
                for status in [200, 206, 299] {
                    assert_eq!(
                        rust_net_report_partial_body(level, status, true, chunked, inside, plain),
                        report
                    );
                }
            }
        }
        for (status, modern) in [(199, true), (300, true), (200, false)] {
            assert!(!rust_net_report_partial_body(
                Strict, status, modern, true, true, true
            ));
        }
    }

    #[test]
    fn splits_reads_and_preserves_the_delimiting_mode() {
        for (mut length, mut total, available, enforce, expected) in [
            (10, 1, 4, true, (10, 5, 4)),
            (10, 5, 20, true, (10, 10, 5)),
            (0, 0, 20, true, (0, 0, 0)),
            (10, 5, 20, false, (25, 25, 20)),
            (10, 5, 2, false, (10, 7, 2)),
            (-1, 5, 20, false, (-1, 25, 20)),
            (
                i64::MAX,
                i64::MAX - 1,
                u32::MAX,
                true,
                (i64::MAX, i64::MAX, 1),
            ),
        ] {
            let mut consumed = 0;
            assert!(rust_net_read_http_body(
                available,
                enforce,
                &mut length,
                &mut total,
                &mut consumed
            ));
            assert_eq!((length, total, consumed), expected);
        }
    }

    #[test]
    fn overflow_leaves_the_cursor_and_output_untouched() {
        let (mut length, mut total, mut consumed) = (-1, i64::MAX, 0);
        assert!(!rust_net_read_http_body(
            1,
            false,
            &mut length,
            &mut total,
            &mut consumed
        ));
        assert_eq!((length, total, consumed), (-1, i64::MAX, 0));
    }
}
