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
    private: bool,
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
    output.append(if private { "P:" } else { ".:" });
    output.append(origin_suffix);
    output.append(if http3 { ":3" } else { ":." });
}
