/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use super::comparable_content_length;
use nsstring::nsACString;

#[repr(C)]
#[derive(Debug, PartialEq, Eq)]
pub enum DuplicateHeaderAction {
    Merge,
    Replace,
    Ignore,
    KeepOriginal,
    Reject,
}

fn duplicate_action(
    name: &[u8],
    previous: &[u8],
    incoming: &[u8],
    network: bool,
    merge: bool,
) -> DuplicateHeaderAction {
    use DuplicateHeaderAction::*;
    // Names are canonical Gecko atoms. RFC 6797 processes only the first STS field.
    match name {
        b"Strict-Transport-Security" => Ignore,
        b"Content-Length"
            if network
                && comparable_content_length(previous) != comparable_content_length(incoming) =>
        {
            Reject
        }
        b"Location" | b"Content-Disposition" if network && previous != incoming => Reject,
        b"Content-Type"
        | b"Content-Disposition"
        | b"Content-Length"
        | b"User-Agent"
        | b"Referer"
        | b"Host"
        | b"Authorization"
        | b"Proxy-Authorization"
        | b"If-Modified-Since"
        | b"If-Unmodified-Since"
        | b"From"
        | b"Location"
        | b"Max-Forwards"
        | b"Sec-GPC" => {
            if network {
                KeepOriginal
            } else {
                Replace
            }
        }
        _ if network || merge => Merge,
        _ => Replace,
    }
}

#[no_mangle]
pub extern "C" fn rust_net_duplicate_header_action(
    name: &nsACString,
    previous: &nsACString,
    incoming: &nsACString,
    network: bool,
    merge: bool,
) -> DuplicateHeaderAction {
    duplicate_action(name, previous, incoming, network, merge)
}

fn merge_separator(
    name: &[u8],
    previous_empty: bool,
    incoming_empty: bool,
) -> Option<&'static [u8]> {
    let keep_empty = name == b"X-Frame-Options";
    if incoming_empty && !keep_empty {
        return None;
    }
    if previous_empty && !keep_empty {
        return Some(b"");
    }
    Some(match name {
        b"Set-Cookie" | b"WWW-Authenticate" | b"Proxy-Authenticate" => b"\n",
        _ => b", ",
    })
}

#[no_mangle]
pub extern "C" fn rust_net_merge_header_value(
    name: &nsACString,
    incoming: &nsACString,
    output: &mut nsACString,
) -> bool {
    let Some(separator) = merge_separator(name, output.is_empty(), incoming.is_empty()) else {
        return false;
    };
    output.append(separator);
    output.append(incoming);
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use DuplicateHeaderAction::*;

    #[test]
    fn received_and_edited_headers() {
        for (name, received, edited) in [
            (b"Strict-Transport-Security".as_slice(), Ignore, Ignore),
            (b"Content-Disposition", Reject, Replace),
            (b"Location", Reject, Replace),
            (b"Content-Length", Reject, Replace),
            (b"Sec-GPC", KeepOriginal, Replace),
            (b"Set-Cookie", Merge, Merge),
        ] {
            assert_eq!(duplicate_action(name, b"1", b"2", true, false), received);
            assert_eq!(duplicate_action(name, b"1", b"2", false, true), edited);
        }
        assert_eq!(
            duplicate_action(b"Location", b"a", b"a", true, true),
            KeepOriginal
        );
        assert_eq!(
            duplicate_action(b"Content-Length", b"7, 7", b"7", true, true),
            KeepOriginal
        );
        assert_eq!(
            duplicate_action(b"Accept", b"a", b"b", false, false),
            Replace
        );
    }
}
