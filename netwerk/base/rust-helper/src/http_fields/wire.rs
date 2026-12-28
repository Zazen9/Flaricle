/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nsstring::nsACString;

#[repr(C)]
pub struct HttpWireField<'a> {
    canonical_name: &'a nsACString,
    name: &'a nsACString,
    value: &'a nsACString,
}

/// cbindgen:derive-helper-methods
#[repr(C)]
pub enum HttpWireStart<'a> {
    Request {
        method: &'a nsACString,
        target: &'a nsACString,
        version: i32,
        terminate: bool,
    },
    Response {
        reason: &'a nsACString,
        version: i32,
        status: u16,
    },
}

fn include_field(name: &[u8], empty: bool, prune_proxy: bool, prune_transients: bool) -> bool {
    if prune_proxy && matches!(name, b"Proxy-Authorization" | b"Proxy-Connection") {
        return false;
    }
    // Revisit Set-Cookie when field-specific Cache-Control: no-cache is supported.
    !(prune_transients
        && (empty
            || matches!(
                name,
                b"Connection"
                    | b"Proxy-Connection"
                    | b"Keep-Alive"
                    | b"WWW-Authenticate"
                    | b"Proxy-Authenticate"
                    | b"Trailer"
                    | b"Transfer-Encoding"
                    | b"Upgrade"
                    | b"Set-Cookie"
            )))
}

/// The caller provides an exclusive scratch array (or null for zero fields). Its strings must outlive the
/// call and be separate from output.
#[no_mangle]
pub unsafe extern "C" fn rust_net_append_header_fields(
    output: &mut nsACString,
    fields: *mut HttpWireField,
    count: usize,
    prune_proxy: bool,
    prune_transients: bool,
    start: Option<&HttpWireStart>,
) {
    let fields = if count == 0 {
        &mut [][..]
    } else {
        unsafe { std::slice::from_raw_parts_mut(fields, count) }
    };
    let fields = if prune_proxy || prune_transients {
        let mut kept = 0;
        for index in 0..fields.len() {
            let field = &fields[index];
            if include_field(
                field.canonical_name,
                field.value.is_empty(),
                prune_proxy,
                prune_transients,
            ) {
                if index != kept {
                    fields.swap(kept, index);
                }
                kept += 1;
            }
        }
        &fields[..kept]
    } else {
        &fields[..]
    };
    let mut decimal = itoa::Buffer::new();
    let start_line: &[&[u8]] = match start {
        Some(HttpWireStart::Request {
            method,
            target,
            version,
            ..
        }) => &[
            &method[..],
            b" ",
            &target[..],
            crate::http_status::request_line_suffix(*version).as_bytes(),
        ],
        Some(HttpWireStart::Response {
            reason,
            version,
            status,
        }) => {
            let Some(prefix) = crate::http_status::response_line_prefix(*version) else {
                return;
            };
            &[
                prefix.as_bytes(),
                decimal.format(*status).as_bytes(),
                b" ",
                &reason[..],
                b"\r\n",
            ]
        }
        None => &[],
    };
    let headers = fields
        .iter()
        .flat_map(|f| [&f.name[..], b": ", &f.value[..], b"\r\n"]);
    let terminator = matches!(
        start,
        Some(HttpWireStart::Request {
            terminate: true,
            ..
        })
    )
    .then_some(b"\r\n".as_slice());
    let parts = start_line.iter().copied().chain(headers).chain(terminator);
    let prefix = output.len();
    let length = parts
        .clone()
        .try_fold(prefix, |size, part| size.checked_add(part.len()))
        .expect("HTTP header block exceeds addressable size");
    if length == prefix {
        return;
    }
    // Preserve the existing prefix and initialize every appended byte before finish.
    let mut writer =
        unsafe { output.bulk_write(length, prefix, false) }.expect("HTTP header allocation failed");
    let mut offset = prefix;
    let buffer = writer.as_mut_slice();
    for bytes in parts {
        buffer[offset..offset + bytes.len()].copy_from_slice(bytes);
        offset += bytes.len();
    }
    writer.finish(offset, false);
}
