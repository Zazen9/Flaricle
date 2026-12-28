/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use std::ffi::c_char;

#[repr(C)]
#[derive(Debug, PartialEq, Eq)]
pub struct HttpDecimal {
    value: i64,
    consumed: usize,
}

// Zero terminates both the bounded header field and the native string input.
fn signed_prefix(byte_at: impl Fn(usize) -> u8) -> Result<Option<HttpDecimal>, ()> {
    let mut offset = 0;
    let mut byte = byte_at(offset);
    while matches!(byte, b' ' | b'\t'..=b'\r') {
        offset += 1;
        byte = byte_at(offset);
    }

    let negative = byte == b'-';
    if negative || byte == b'+' {
        offset += 1;
        byte = byte_at(offset);
    }
    if !byte.is_ascii_digit() {
        return Ok(None);
    }

    let mut value = 0i64;
    while byte.is_ascii_digit() {
        let digit = i64::from(byte - b'0');
        value = value
            .checked_mul(10)
            .and_then(|v| v.checked_add(digit))
            .ok_or(())?;
        offset += 1;
        byte = byte_at(offset);
    }
    Ok(Some(HttpDecimal {
        value: if negative { -value } else { value },
        consumed: offset,
    }))
}

fn decimal_prefix(byte_at: impl Fn(usize) -> u8) -> Option<HttpDecimal> {
    signed_prefix(byte_at)
        .ok()
        .flatten()
        .filter(|parsed| parsed.value >= 0)
}

fn age_seconds(byte_at: impl Fn(usize) -> u8) -> Option<u32> {
    let Some(parsed) = signed_prefix(byte_at).ok()? else {
        return Some(0);
    };
    i32::try_from(parsed.value).ok().map(|value| value as u32)
}

/// The caller supplies a NUL-terminated field. Preserve host atoi behavior outside int range.
#[no_mangle]
pub unsafe extern "C" fn rust_net_http_age(input: *const c_char) -> i64 {
    age_seconds(|offset| unsafe { *input.add(offset) as u8 }).map_or(-1, i64::from)
}

pub(crate) fn complete_decimal(field: &[u8]) -> Option<i64> {
    let byte_at = |offset| field.get(offset).copied().unwrap_or(0);
    let parsed = decimal_prefix(byte_at)?;
    (byte_at(parsed.consumed) == 0).then_some(parsed.value)
}

/// The caller supplies a NUL-terminated string. A negative result denotes failure.
#[no_mangle]
pub unsafe extern "C" fn rust_net_http_decimal(input: *const c_char) -> HttpDecimal {
    // decimal_prefix reads sequentially and stops at or before the first NUL.
    decimal_prefix(|offset| unsafe { *input.add(offset) as u8 }).unwrap_or(HttpDecimal {
        value: -1,
        consumed: 0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn age_decimal_prefixes() {
        for (input, seconds) in [
            (b"  +19, 27".as_slice(), Some(19)),
            (b"-1", Some(u32::MAX)),
            (b"-2147483648", Some(1 << 31)),
            (b"2147483647", Some(i32::MAX as u32)),
            (b"2147483648", None),
            (b"-2147483649", None),
            (b"999999999999999999999", None),
            (b"+junk", Some(0)),
            (b"9\0more", Some(9)),
        ] {
            assert_eq!(age_seconds(|i| input.get(i).copied().unwrap_or(0)), seconds);
        }
    }

    #[test]
    fn consumed_includes_whitespace_and_sign() {
        for (bytes, value, consumed) in [
            (b"\x0c\x0b+0019;rest".as_slice(), 19, 7),
            (b"-000 ", 0, 4),
            (b"9223372036854775807,", i64::MAX, 19),
        ] {
            assert_eq!(
                decimal_prefix(|i| bytes.get(i).copied().unwrap_or(0)),
                Some(HttpDecimal { value, consumed })
            );
            assert_eq!(complete_decimal(bytes), None);
        }
    }

    #[test]
    fn complete_field_and_numeric_limits() {
        assert_eq!(complete_decimal(b"42\0ignored"), Some(42));
        assert_eq!(complete_decimal(b"-0"), Some(0));
        for bytes in [
            b"-1".as_slice(),
            b"+",
            b"9223372036854775808",
            b"  ",
            b"0x20",
        ] {
            assert_eq!(complete_decimal(bytes), None);
        }
    }
}
