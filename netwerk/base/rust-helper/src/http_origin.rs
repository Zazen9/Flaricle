/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nsstring::nsACString;

fn write_parts(output: &mut nsACString, parts: &[&[u8]]) {
    let length = parts
        .iter()
        .try_fold(0usize, |n, part| n.checked_add(part.len()))
        .expect("HTTP origin string exceeds addressable size");
    // Initialize the entire replacement before publishing its length.
    let mut writer =
        unsafe { output.bulk_write(length, 0, false) }.expect("HTTP origin allocation failed");
    let mut remaining = writer.as_mut_slice();
    for part in parts {
        let (dest, tail) = remaining.split_at_mut(part.len());
        dest.copy_from_slice(part);
        remaining = tail;
    }
    writer.finish(length, false);
}

#[no_mangle]
pub extern "C" fn rust_net_http_origin(
    scheme: &nsACString,
    host: &nsACString,
    port: i32,
    output: &mut nsACString,
) {
    if port < 0 {
        write_parts(output, &[scheme, b"://", host]);
    } else {
        let mut decimal = itoa::Buffer::new();
        write_parts(
            output,
            &[scheme, b"://", host, b":", decimal.format(port).as_bytes()],
        );
    }
}

#[no_mangle]
pub extern "C" fn rust_net_http_push_key(
    origin: &nsACString,
    suffix: &nsACString,
    serial: u64,
    path: &nsACString,
    output: &mut nsACString,
) {
    let mut decimal = itoa::Buffer::new();
    write_parts(
        output,
        &[
            origin,
            b"/[",
            suffix,
            b"]/[http2.",
            decimal.format(serial).as_bytes(),
            b"]",
            path,
        ],
    );
}
