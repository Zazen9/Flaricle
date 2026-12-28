/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nsstring::nsACString;
use std::ffi::c_char;

#[derive(Default)]
#[repr(C)]
pub struct CacheSeconds {
    value: u32,
    present: bool,
}

#[derive(Default)]
#[repr(C)]
pub struct CacheDirectives {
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
    // Gecko's byte tokenizer widens plain C char before Unicode case lookup.
    b.is_ascii_alphabetic()
        || matches!(b, b'_' | b'-')
        || (c_char::MIN == 0
            && matches!(b, 0xb5 | 0xc0..=0xd6 | 0xd8..=0xde | 0xe0..=0xf6 | 0xf8..=0xff))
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
    let mut result = CacheDirectives::default();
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
