/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use super::{assign_unquoted, field_end, parameters, HttpParameter};
use nsstring::{nsACString, nsCString};

#[repr(C)]
pub struct AltSvcAlternative {
    end: u32,
    protocol_start: u32,
    protocol_length: u32,
    port: i32,
    valid_port: bool,
    max_age: u32,
}

#[derive(Default)]
struct Alternative {
    protocol: Option<HttpParameter>,
    max_age: Option<HttpParameter>,
}

fn alternative(entry: &[u8]) -> Alternative {
    let mut result = Alternative::default();
    for param in parameters(entry, true) {
        let name = param.name(entry);
        if result.protocol.is_none() {
            result.protocol = Some(param);
            if name == b"clear" {
                break;
            }
        } else if name == b"ma" {
            result.max_age = Some(param);
        }
    }
    result
}

fn parse_authority(value: &[u8], origin_port: i32) -> Option<(&[u8], i32)> {
    let Some(colon) = value.iter().position(|&byte| byte == b':') else {
        // Gecko reuses both origin components when the authority has no colon.
        return Some((&[], origin_port));
    };
    let digits = &value[colon + 1..];
    Some((&value[..colon], decimal_i32(digits)?))
}

fn decimal_i32(digits: &[u8]) -> Option<i32> {
    if digits.is_empty() {
        return None;
    }
    digits.iter().try_fold(0i32, |number, &byte| {
        if !byte.is_ascii_digit() {
            return None;
        }
        number.checked_mul(10)?.checked_add(i32::from(byte - b'0'))
    })
}

fn decoded_value<'a>(
    parameter: &HttpParameter,
    entry: &'a [u8],
    scratch: &'a mut nsCString,
) -> &'a [u8] {
    let raw = parameter.value(entry);
    if parameter.quoted && raw.contains(&b'\\') {
        assign_unquoted(raw, scratch);
        scratch
    } else {
        raw
    }
}

fn max_age(value: &[u8]) -> u32 {
    if let Some(seconds) = decimal_i32(value) {
        return seconds as u32;
    }

    // Gecko accepts legacy atoi syntax and inherits the target C runtime's overflow behavior.
    use std::ffi::{c_char, c_int};
    extern "C" {
        fn atoi(text: *const c_char) -> c_int;
    }
    let mut terminated = Vec::with_capacity(value.len() + 1);
    terminated.extend_from_slice(value);
    terminated.push(0);
    // The buffer is NUL-terminated and lives through the call.
    unsafe { atoi(terminated.as_ptr().cast()) as u32 }
}

#[no_mangle]
pub extern "C" fn rust_net_alt_svc_alternative(
    header: &nsACString,
    start: u32,
    origin_port: i32,
    hostname: &mut nsACString,
) -> AltSvcAlternative {
    let end = field_end(header, start as usize, b',');
    let entry = &header[start as usize..end];
    let alternative = alternative(entry);
    let protocol = alternative.protocol.unwrap_or_default();
    let mut decoded = nsCString::new();
    let authority = decoded_value(&protocol, entry, &mut decoded);
    let parsed = parse_authority(authority, origin_port);
    let valid_port = parsed.is_some();
    let (host, port) = parsed.unwrap_or_default();
    hostname.assign(host);
    AltSvcAlternative {
        end: end as u32,
        protocol_start: start + protocol.name_start,
        protocol_length: protocol.name_length,
        port,
        valid_port,
        max_age: alternative
            .max_age
            .map_or(86400, |p| max_age(decoded_value(&p, entry, &mut decoded))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn max_age_preserves_legacy_prefixes() {
        for (value, seconds) in [
            (b"00042".as_slice(), 42),
            (b"2147483647", i32::MAX as u32),
            (b" +12seconds", 12),
            (b"-1", u32::MAX),
            (b"", 0),
            (b"bad", 0),
        ] {
            assert_eq!(max_age(value), seconds);
        }
    }

    #[test]
    fn authority_preserves_origin_fallback_and_checked_decimal_ports() {
        assert_eq!(parse_authority(b"host", -1), Some((&b""[..], -1)));
        assert_eq!(parse_authority(b":000", 443), Some((&b""[..], 0)));
        assert_eq!(
            parse_authority(b"Host:2147483647", 443),
            Some((&b"Host"[..], i32::MAX))
        );
        for value in [
            b"host:".as_slice(),
            b"a:+1",
            b"a:1:2",
            b"a: 1",
            b"a:2147483648",
            b"a:1\0",
        ] {
            assert_eq!(parse_authority(value, 443), None);
        }
    }

    #[test]
    fn parses_one_alternative_at_a_time() {
        let header = br#";=bad; h3=host:443; ignored="a,b;c"; ma=17; MA=99; ma="",h2=":8443""#;
        let end = field_end(header, 0, b',');
        let first = alternative(&header[..end]);
        let protocol = first.protocol.unwrap();
        assert_eq!(
            &header[protocol.name_start as usize..][..protocol.name_length as usize],
            b"h3"
        );
        assert_eq!(
            &header[protocol.value_start as usize..][..protocol.value_length as usize],
            b"host:443"
        );
        let age = first.max_age.unwrap();
        assert!(age.quoted);
        assert_eq!(age.value_length, 0);

        let entry = &header[end + 1..];
        let second = alternative(entry);
        let protocol = second.protocol.unwrap();
        assert!(protocol.quoted);
        assert_eq!(
            &entry[protocol.value_start as usize..][..protocol.value_length as usize],
            b":8443"
        );
        assert!(second.max_age.is_none());
    }

    #[test]
    fn clear_stops_at_first_valid_parameter() {
        assert!(alternative(b"; clear; ma=123").max_age.is_none());
        assert!(alternative(b"h3; clear; ma=123").max_age.is_some());
        assert!(alternative(b";=invalid;").protocol.is_none());
    }
}
