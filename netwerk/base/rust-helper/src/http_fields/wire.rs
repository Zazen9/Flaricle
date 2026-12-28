/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nsstring::nsACString;

#[repr(C)]
pub struct HttpWireField<'a> {
    name: &'a nsACString,
    value: &'a nsACString,
}

/// The caller keeps the nonempty field array and its strings alive and separate from output.
#[no_mangle]
pub unsafe extern "C" fn rust_net_append_header_fields(
    output: &mut nsACString,
    fields: *const HttpWireField,
    count: usize,
) {
    let fields = unsafe { std::slice::from_raw_parts(fields, count) };
    let prefix = output.len();
    let length = fields
        .iter()
        .try_fold(prefix, |size, field| {
            size.checked_add(field.name.len())?
                .checked_add(field.value.len())?
                .checked_add(4)
        })
        .expect("HTTP header block exceeds addressable size");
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
