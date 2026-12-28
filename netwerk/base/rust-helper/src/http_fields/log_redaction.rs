/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nsstring::nsACString;

const PRIVATE_HEADERS: &[&[u8]] = &[
    b"cookie",
    b"set-cookie",
    b"set-cookie2",
    b"authorization",
    b"proxy-authorization",
    b"www-authenticate",
    b"proxy-authenticate",
];

fn private_header(name: &[u8]) -> bool {
    PRIVATE_HEADERS
        .iter()
        .any(|header| name.eq_ignore_ascii_case(header))
}

fn redacted_name_length(line: &[u8]) -> usize {
    let Some(colon) = line.iter().position(|&byte| byte == b':') else {
        return 0;
    };
    let mut end = colon;
    while end > 0 && matches!(line[end - 1], b' ' | b'\t') {
        end -= 1;
    }
    let name = &line[..end];
    if private_header(name)
        && line[colon + 1..]
            .iter()
            .any(|&b| !matches!(b, b' ' | b'\t'))
    {
        name.len()
    } else {
        0
    }
}

#[no_mangle]
pub extern "C" fn rust_net_header_private_in_logs(name: &nsACString) -> bool {
    private_header(name)
}

#[no_mangle]
pub extern "C" fn rust_net_redacted_header_name_length(line: &nsACString) -> u32 {
    redacted_name_length(line) as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_exact_credential_and_cookie_names() {
        for name in [
            b"Cookie".as_slice(),
            b"Set-Cookie",
            b"Set-Cookie2",
            b"Authorization",
            b"Proxy-Authorization",
            b"WWW-Authenticate",
            b"Proxy-Authenticate",
        ] {
            assert!(private_header(name));
            let mut line = name.to_vec();
            line.extend_from_slice(b": value");
            assert_eq!(redacted_name_length(&line), name.len());
        }
        for name in [
            b"cookie2".as_slice(),
            b"set-cookie-extra",
            b"x-authorization",
            b"cookie\0",
        ] {
            assert!(!private_header(name));
        }
    }

    #[test]
    fn returns_only_the_name_for_sensitive_lines_with_values() {
        assert_eq!(redacted_name_length(b"sEt-Cookie \t: \t a:b;c"), 10);
        assert_eq!(redacted_name_length(b"COOKIE:\0"), 6);
        for line in [
            b"Cookie".as_slice(),
            b"Cookie: \t",
            b"Cookie\r: value",
            b"Date: Cookie: value",
            b": value",
        ] {
            assert_eq!(redacted_name_length(line), 0);
        }
    }
}
