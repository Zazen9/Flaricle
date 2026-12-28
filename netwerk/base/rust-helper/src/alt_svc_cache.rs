/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nsstring::nsACString;
use std::fmt::Write;

#[no_mangle]
pub extern "C" fn rust_net_alt_svc_cache_key(
    scheme: &nsACString,
    host: &nsACString,
    port: i32,
    private_browsing: bool,
    origin_suffix: &nsACString,
    http3: bool,
    output: &mut nsACString,
) {
    let port = match (port, &scheme[..]) {
        (-1, b"https") => 443,
        (-1, _) => 80,
        (explicit, _) => explicit,
    };
    output.assign(scheme);
    output.append(":");
    output.append(host);
    write!(output, ":{port}:").unwrap();
    output.append(if private_browsing { "P:" } else { ".:" });
    output.append(origin_suffix);
    output.append(if http3 { ":3" } else { ":." });
}

#[repr(C)]
pub struct AltSvcRecordFields {
    origin_port: i32,
    alternate_port: i32,
    expires_at: u32,
    storage_epoch: i32,
    https: bool,
    private_browsing: bool,
    validated: bool,
    mixed_scheme: bool,
    http3: bool,
}

/// Append new fields after the last delimiter so older profiles keep their field positions.
#[no_mangle]
pub extern "C" fn rust_net_serialize_alt_svc(
    fields: &AltSvcRecordFields,
    origin_host: &nsACString,
    alternate_host: &nsACString,
    username: &nsACString,
    protocol: &nsACString,
    origin_suffix: &nsACString,
    output: &mut nsACString,
) {
    let flag = |enabled| if enabled { 'y' } else { 'n' };
    output.assign(if fields.https { "https:" } else { "http:" });
    output.append(origin_host);
    write!(output, ":{}:", fields.origin_port).unwrap();
    output.append(alternate_host);
    write!(output, ":{}:", fields.alternate_port).unwrap();
    output.append(username);
    write!(
        output,
        ":{}:{}:",
        flag(fields.private_browsing),
        fields.expires_at
    )
    .unwrap();
    output.append(protocol);
    write!(
        output,
        ":{}:{}:{}:",
        flag(fields.validated),
        fields.storage_epoch,
        flag(fields.mixed_scheme)
    )
    .unwrap();
    output.append(origin_suffix);
    // Older readers expect the empty top-window origin, its pipe delimiter, and the isolation flag.
    write!(output, ":|n:{}:", flag(fields.http3)).unwrap();
}
