/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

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

#[cfg(test)]
mod tests {
    use super::*;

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
