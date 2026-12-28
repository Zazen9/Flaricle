/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use crate::http_fields::tokenizer_word_start;
use nsstring::nsACString;

#[derive(Default)]
#[repr(C)]
pub struct CacheSeconds {
    value: u32,
    present: bool,
}

#[derive(Default)]
#[repr(C)]
pub struct CacheDirectives {
    has_field_value: bool,
    max_age: CacheSeconds,
    max_stale: CacheSeconds,
    min_fresh: CacheSeconds,
    stale_while_revalidate: CacheSeconds,
    no_cache: bool,
    no_store: bool,
    public_cache: bool,
    private_cache: bool,
    immutable: bool,
}

fn trim_space(bytes: &[u8]) -> &[u8] {
    let start = bytes.iter().position(|b| !matches!(b, b' ' | b'\t'));
    &bytes[start.unwrap_or(bytes.len())..]
}

fn word_start(b: u8) -> bool {
    b == b'-' || tokenizer_word_start(b)
}

fn skip_directive(bytes: &[u8]) -> &[u8] {
    let mut quoted = false;
    for (i, b) in bytes.iter().enumerate() {
        match b {
            b'"' => quoted = !quoted,
            b',' if !quoted => return &bytes[i..],
            _ => {}
        }
    }
    &[]
}

fn read_seconds(bytes: &mut &[u8], fallback: Option<u32>) -> CacheSeconds {
    let mut result = None;
    let before = trim_space(bytes);
    if let Some(tail) = before.strip_prefix(b"=") {
        let digits = trim_space(tail);
        let length = digits.iter().take_while(|b| b.is_ascii_digit()).count();
        if length > 0 {
            result = digits[..length].iter().try_fold(0u32, |sum, b| {
                sum.checked_mul(10)?.checked_add(u32::from(*b - b'0'))
            });
        }
        if result.is_some() {
            *bytes = &digits[length..];
        }
    }
    if result.is_none() {
        *bytes = skip_directive(before);
        result = fallback;
    }
    CacheSeconds {
        value: result.unwrap_or_default(),
        present: result.is_some(),
    }
}

fn parse(mut bytes: &[u8]) -> CacheDirectives {
    let mut result = CacheDirectives {
        has_field_value: !bytes.is_empty(),
        ..Default::default()
    };
    loop {
        bytes = trim_space(bytes);
        if !bytes.first().is_some_and(|&b| word_start(b)) {
            break;
        }
        let length = bytes
            .iter()
            .take_while(|&&b| word_start(b) || b.is_ascii_digit())
            .count();
        let (word, rest) = bytes.split_at(length);
        bytes = rest;
        if word.eq_ignore_ascii_case(b"max-age") {
            result.max_age = read_seconds(&mut bytes, None);
        } else if word.eq_ignore_ascii_case(b"max-stale") {
            result.max_stale = read_seconds(&mut bytes, Some(u32::MAX));
        } else if word.eq_ignore_ascii_case(b"min-fresh") {
            result.min_fresh = read_seconds(&mut bytes, None);
        } else if word.eq_ignore_ascii_case(b"stale-while-revalidate") {
            result.stale_while_revalidate = read_seconds(&mut bytes, None);
        } else if word.eq_ignore_ascii_case(b"no-store") {
            result.no_store = true;
        } else if word.eq_ignore_ascii_case(b"private") {
            result.private_cache = true;
        } else if word.eq_ignore_ascii_case(b"public") {
            result.public_cache = true;
        } else if word.eq_ignore_ascii_case(b"immutable") {
            result.immutable = true;
        } else {
            if word.eq_ignore_ascii_case(b"no-cache") {
                result.no_cache = true;
            }
            bytes = skip_directive(bytes);
        }
        let Some(next) = trim_space(bytes).strip_prefix(b",") else {
            break;
        };
        bytes = next;
    }
    result
}

#[no_mangle]
pub extern "C" fn rust_net_parse_cache_control(header: &nsACString) -> CacheDirectives {
    parse(header)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum CacheDisposition {
    Reuse,
    Validate,
    InspectExpired,
    BackgroundRefresh,
}

#[no_mangle]
pub extern "C" fn rust_net_request_cache_disposition(
    request: &CacheDirectives,
    age: u32,
    freshness: u32,
    now: u32,
    expiration: u32,
) -> CacheDisposition {
    let validate = if request.no_cache {
        true
    } else if request.max_stale.present {
        age.saturating_sub(freshness) > request.max_stale.value
    } else if request.max_age.present {
        // Ages are whole seconds. Even a just-received entry must honor max-age=0.
        age >= request.max_age.value
    } else if request.min_fresh.present {
        freshness.saturating_sub(age) < request.min_fresh.value
    } else if now < expiration {
        false
    } else {
        return CacheDisposition::InspectExpired;
    };
    if validate {
        CacheDisposition::Validate
    } else {
        CacheDisposition::Reuse
    }
}

#[no_mangle]
pub extern "C" fn rust_net_expired_cache_disposition(
    must_validate: bool,
    can_refresh: bool,
    once_per_session: bool,
    previous_session: bool,
    freshness: u32,
) -> CacheDisposition {
    if must_validate {
        CacheDisposition::Validate
    } else if can_refresh {
        CacheDisposition::BackgroundRefresh
    } else if once_per_session && !previous_session && freshness != 0 {
        CacheDisposition::Reuse
    } else {
        CacheDisposition::Validate
    }
}

#[cfg(test)]
mod revalidation_tests {
    use super::*;

    #[test]
    fn field_presence_is_independent_of_recognized_directives() {
        assert!(!parse(b"").has_field_value);
        for value in [b" ".as_slice(), b"unknown", b"max-age=0"] {
            assert!(parse(value).has_field_value);
        }
    }

    #[test]
    fn directive_precedence_and_boundaries() {
        use CacheDisposition::*;
        let decide = |header: &[u8], age, freshness| {
            rust_net_request_cache_disposition(&parse(header), age, freshness, 20, 20)
        };
        assert_eq!(decide(b"no-cache,max-stale", 0, 100), Validate);
        assert_eq!(decide(b"max-age=0,max-stale=2", 12, 10), Reuse);
        assert_eq!(decide(b"max-stale=2", 13, 10), Validate);
        assert_eq!(decide(b"max-age=0", 0, 10), Validate);
        assert_eq!(decide(b"min-fresh=5", 5, 10), Reuse);
        assert_eq!(decide(b"min-fresh=5", 6, 10), Validate);
        assert_eq!(decide(b"", 0, 0), InspectExpired);
        assert_eq!(
            rust_net_request_cache_disposition(&parse(b""), 0, 0, 19, 20),
            Reuse
        );
    }

    #[test]
    fn expired_entry_policy() {
        use CacheDisposition::*;
        let decide = rust_net_expired_cache_disposition;
        assert_eq!(decide(true, true, true, false, 1), Validate);
        assert_eq!(decide(false, true, true, true, 0), BackgroundRefresh);
        assert_eq!(decide(false, false, true, false, 1), Reuse);
        assert_eq!(decide(false, false, true, true, 1), Validate);
        assert_eq!(decide(false, false, true, false, 0), Validate);
        assert_eq!(decide(false, false, false, false, 1), Validate);
    }
}
