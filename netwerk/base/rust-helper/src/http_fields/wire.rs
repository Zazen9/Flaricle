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

/// The caller provides an exclusive nonempty scratch array. Its strings must outlive the
/// call and be separate from output.
#[no_mangle]
pub unsafe extern "C" fn rust_net_append_header_fields(
    output: &mut nsACString,
    fields: *mut HttpWireField,
    count: usize,
    prune_proxy: bool,
    prune_transients: bool,
) {
    let fields = unsafe { std::slice::from_raw_parts_mut(fields, count) };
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
    let prefix = output.len();
    let length = fields
        .iter()
        .try_fold(prefix, |size, field| {
            size.checked_add(field.name.len())?
                .checked_add(field.value.len())?
                .checked_add(4)
        })
        .expect("HTTP header block exceeds addressable size");
    if length == prefix {
        return;
    }
    // Preserve the existing prefix and initialize every appended byte before finish.
    let mut writer =
        unsafe { output.bulk_write(length, prefix, false) }.expect("HTTP header allocation failed");
    let mut offset = prefix;
    let buffer = writer.as_mut_slice();
    for field in fields {
        for bytes in [&field.name[..], b": ", &field.value[..], b"\r\n"] {
            buffer[offset..offset + bytes.len()].copy_from_slice(bytes);
            offset += bytes.len();
        }
    }
    writer.finish(offset, false);
}
