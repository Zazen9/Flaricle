/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nsstring::nsACString;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum HttpMethodKind {
    Custom,
    Get,
    Post,
    Patch,
    Options,
    Connect,
    Head,
    Put,
    Trace,
}

// The native request head historically compared NUL-terminated method names.
fn method_name(raw: &[u8]) -> &[u8] {
    raw.split(|&b| b == 0).next().unwrap()
}

fn classify(raw: &[u8]) -> HttpMethodKind {
    use HttpMethodKind::*;
    match method_name(raw) {
        b"GET" => Get,
        b"POST" => Post,
        b"PATCH" => Patch,
        b"OPTIONS" => Options,
        b"CONNECT" => Connect,
        b"HEAD" => Head,
        b"PUT" => Put,
        b"TRACE" => Trace,
        _ => Custom,
    }
}

#[no_mangle]
pub extern "C" fn rust_net_method_kind(raw: &nsACString) -> HttpMethodKind {
    classify(raw)
}

fn safe_method(kind: HttpMethodKind, raw: &[u8]) -> bool {
    use HttpMethodKind::*;
    match kind {
        Get | Head | Options | Trace => true,
        Custom => matches!(method_name(raw), b"PROPFIND" | b"REPORT" | b"SEARCH"),
        _ => false,
    }
}

#[no_mangle]
pub extern "C" fn rust_net_method_is_safe(kind: HttpMethodKind, raw: &nsACString) -> bool {
    safe_method(kind, raw)
}

#[repr(C)]
pub struct RedirectMethod {
    rewrite_to_get: bool,
    strip_body_headers: bool,
}

#[no_mangle]
pub extern "C" fn rust_net_redirect_method(status: u32, kind: HttpMethodKind) -> RedirectMethod {
    use HttpMethodKind::*;
    let rewrite_to_get = match status {
        301 | 302 => kind == Post,
        303 => kind != Head,
        _ => false,
    };
    RedirectMethod {
        rewrite_to_get,
        strip_body_headers: rewrite_to_get && kind != Get,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use HttpMethodKind::*;

    #[test]
    fn request_method_classification() {
        for (raw, kind, safe) in [
            (b"GET".as_slice(), Get, true),
            (b"POST", Post, false),
            (b"PATCH", Patch, false),
            (b"OPTIONS", Options, true),
            (b"CONNECT", Connect, false),
            (b"HEAD", Head, true),
            (b"PUT", Put, false),
            (b"TRACE", Trace, true),
            (b"PROPFIND", Custom, true),
            (b"REPORT", Custom, true),
            (b"SEARCH", Custom, true),
            (b"get", Custom, false),
            (b"DELETE", Custom, false),
            (b"GET\0suffix", Get, true),
        ] {
            assert_eq!(classify(raw), kind);
            assert_eq!(safe_method(kind, raw), safe);
        }
    }

    #[test]
    fn redirect_rewrite_and_body_headers() {
        for (status, kind, rewrite, strip) in [
            (301, Post, true, true),
            (302, Post, true, true),
            (302, Put, false, false),
            (303, Head, false, false),
            (303, Get, true, false),
            (303, Custom, true, true),
            (307, Post, false, false),
            (308, Post, false, false),
        ] {
            let result = rust_net_redirect_method(status, kind);
            assert_eq!(
                (result.rewrite_to_get, result.strip_body_headers),
                (rewrite, strip)
            );
        }
    }
}
