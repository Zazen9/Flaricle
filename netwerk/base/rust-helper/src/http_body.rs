/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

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
