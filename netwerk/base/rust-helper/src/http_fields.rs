/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nsstring::nsACString;
use std::ffi::{c_char, CStr};

/// The caller supplies a readable, nonempty byte range.
#[no_mangle]
pub unsafe extern "C" fn rust_net_is_http_token(start: *const u8, length: usize) -> bool {
    let bytes = unsafe { std::slice::from_raw_parts(start, length) };
    !bytes.is_empty()
        && bytes.iter().all(|&b| {
            b.is_ascii_alphanumeric()
                || matches!(
                    b,
                    b'!' | b'#'
                        ..=b'\'' | b'*' | b'+' | b'-' | b'.' | b'^' | b'_' | b'`' | b'|' | b'~'
                )
        })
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
