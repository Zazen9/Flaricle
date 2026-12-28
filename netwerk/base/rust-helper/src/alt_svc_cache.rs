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
#[derive(Default)]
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

// Persisted numbers used nsACString::ToInteger with the result code discarded.
fn record_integer(bytes: &[u8]) -> i32 {
    let Some(start) = bytes.iter().position(u8::is_ascii_hexdigit) else {
        return 0;
    };
    let mut value = 0i32;
    for &byte in &bytes[start..] {
        match byte {
            b'0'..=b'9' => {
                let Some(next) = value
                    .checked_mul(10)
                    .and_then(|n| n.checked_add(i32::from(byte - b'0')))
                else {
                    return 0;
                };
                value = next;
            }
            b'a'..=b'f' | b'A'..=b'F' => return 0,
            b'x' | b'X' if value == 0 => continue,
            _ => break,
        }
    }
    if bytes[..start].contains(&b'-') {
        -value
    } else {
        value
    }
}

#[derive(Default)]
struct Record<'a> {
    fields: AltSvcRecordFields,
    origin_host: &'a [u8],
    alternate_host: &'a [u8],
    username: &'a [u8],
    protocol: &'a [u8],
    suffix: &'a [u8],
}

impl<'a> Record<'a> {
    fn read(&mut self, mut input: &'a [u8]) -> Option<()> {
        let mut next = |delimiter| {
            let end = input.iter().position(|&b| b == delimiter)?;
            let field = &input[..end];
            input = &input[end + 1..];
            Some(field)
        };
        self.fields.https = next(b':')? == b"https";
        self.origin_host = next(b':')?;
        self.fields.origin_port = record_integer(next(b':')?);
        self.alternate_host = next(b':')?;
        self.fields.alternate_port = record_integer(next(b':')?);
        self.username = next(b':')?;
        self.fields.private_browsing = next(b':')? == b"y";
        self.fields.expires_at = record_integer(next(b':')?) as u32;
        self.protocol = next(b':')?;
        self.fields.validated = next(b':')? == b"y";
        self.fields.storage_epoch = record_integer(next(b':')?);
        self.fields.mixed_scheme = next(b':')? == b"y";
        self.suffix = next(b':')?;
        next(b'|')?; // The former top-window origin could contain colons.
        next(b':')?; // Former isolation flag.
        self.fields.http3 = next(b':')? == b"y";
        Some(())
    }

    fn new(epoch: i32) -> Self {
        Self {
            fields: AltSvcRecordFields {
                origin_port: -1,
                alternate_port: -1,
                storage_epoch: epoch,
                ..Default::default()
            },
            ..Default::default()
        }
    }
}

#[no_mangle]
pub extern "C" fn rust_net_read_alt_svc(
    input: &nsACString,
    epoch: i32,
    fields: &mut AltSvcRecordFields,
    origin_host: &mut nsACString,
    alternate_host: &mut nsACString,
    username: &mut nsACString,
    protocol: &mut nsACString,
    suffix: &mut nsACString,
) -> bool {
    let mut record = Record::new(epoch);
    let complete = record.read(input).is_some();
    *fields = record.fields;
    origin_host.assign(record.origin_host);
    alternate_host.assign(record.alternate_host);
    username.assign(record.username);
    protocol.assign(record.protocol);
    suffix.assign(record.suffix);
    complete
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_historical_tail_and_ignores_appended_fields() {
        let mut r = Record::new(20);
        assert!(r.read(b"https:origin:443:alt:8443:user:y:42:h3:y:17:n:^userContextId=7:https://example:443|y:y:extra:").is_some());
        assert_eq!(r.suffix, b"^userContextId=7");
        assert_eq!(r.fields.storage_epoch, 17);
        assert!(r.fields.validated && r.fields.http3 && r.fields.private_browsing);
    }

    #[test]
    fn truncated_record_applies_only_terminated_fields() {
        let mut r = Record::new(20);
        assert!(r
            .read(b"https:origin:443:alt:8443:user:y:42:h3:y:17")
            .is_none());
        assert!(r.fields.validated);
        assert_eq!(r.protocol, b"h3");
        assert_eq!(r.fields.storage_epoch, 20);
        let mut r = Record::new(3);
        assert!(r.read(b"https:origin:80").is_none());
        assert_eq!(r.origin_host, b"origin");
        assert_eq!(r.fields.origin_port, -1);
    }

    #[test]
    fn reads_gecko_signed_decimal_fields() {
        for (s, expected) in [
            (b"-0x21".as_slice(), -21),
            (b"12!", 12),
            (b"12a", 0),
            (b"2147483647", i32::MAX),
            (b"-2147483648", 0),
            (b"4294967295", 0),
        ] {
            assert_eq!(record_integer(s), expected);
        }
    }
}
