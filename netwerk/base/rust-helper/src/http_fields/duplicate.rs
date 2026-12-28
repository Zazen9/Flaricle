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

#[repr(C)]
#[derive(Debug, PartialEq, Eq)]
pub enum HeaderEdit {
    Ignore,
    Remove,
    PreserveOriginal,
    Insert,
    Replace,
    Merge,
    SplitOriginal,
}

fn header_edit(
    name: &[u8],
    empty: bool,
    merge: bool,
    response_override: bool,
    exists: bool,
    shared_original: bool,
) -> HeaderEdit {
    use HeaderEdit::*;
    if empty && name != b"X-Frame-Options" && !response_override {
        return match (merge, exists, shared_original) {
            (false, true, true) => PreserveOriginal,
            (false, true, false) => Remove,
            _ => Ignore,
        };
    }
    if !exists {
        return Insert;
    }
    // Only received duplicates compare field values.
    match duplicate_action(name, &[], &[], false, merge) {
        DuplicateHeaderAction::Merge => Merge,
        DuplicateHeaderAction::Replace if shared_original => SplitOriginal,
        DuplicateHeaderAction::Replace => Replace,
        DuplicateHeaderAction::Ignore => Ignore,
        _ => unreachable!("received-field action during a header edit"),
    }
}

#[no_mangle]
pub extern "C" fn rust_net_header_edit(
    name: &nsACString,
    empty: bool,
    merge: bool,
    response_override: bool,
    exists: bool,
    shared_original: bool,
) -> HeaderEdit {
    header_edit(
        name,
        empty,
        merge,
        response_override,
        exists,
        shared_original,
    )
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
    fn edits_preserve_network_originals_and_empty_overrides() {
        use HeaderEdit as E;
        let edit = |name: &[u8], merge, force, exists, original| {
            header_edit(name, true, merge, force, exists, original)
        };
        assert_eq!(edit(b"Accept", false, false, false, false), E::Ignore);
        assert_eq!(edit(b"Accept", false, false, true, false), E::Remove);
        assert_eq!(
            edit(b"Accept", false, false, true, true),
            E::PreserveOriginal
        );
        assert_eq!(edit(b"Accept", true, false, true, true), E::Ignore);
        assert_eq!(edit(b"Accept", false, true, true, true), E::SplitOriginal);
        assert_eq!(edit(b"X-Frame-Options", true, false, true, true), E::Merge);
        assert_eq!(
            edit(b"X-Frame-Options", false, false, false, false),
            E::Insert
        );
    }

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
