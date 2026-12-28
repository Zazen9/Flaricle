/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use super::{assign_parameter, field_end, parameters, HttpParameter};
use nsstring::nsACString;

#[repr(C)]
pub struct AltSvcAlternative {
    end: u32,
    protocol_start: u32,
    protocol_length: u32,
    has_max_age: bool,
}

#[derive(Default)]
struct Alternative {
    protocol: Option<HttpParameter>,
    max_age: Option<HttpParameter>,
}

fn alternative(entry: &[u8]) -> Alternative {
    let mut result = Alternative::default();
    for param in parameters(entry, true) {
        let name = param.name(entry);
        if result.protocol.is_none() {
            result.protocol = Some(param);
            if name == b"clear" {
                break;
            }
        } else if name == b"ma" {
            result.max_age = Some(param);
        }
    }
    result
}

#[no_mangle]
pub extern "C" fn rust_net_alt_svc_alternative(
    header: &nsACString,
    start: u32,
    authority: &mut nsACString,
    max_age: &mut nsACString,
) -> AltSvcAlternative {
    let end = field_end(header, start as usize, b',');
    let entry = &header[start as usize..end];
    let alternative = alternative(entry);
    assign_parameter(entry, alternative.protocol.as_ref(), authority);
    assign_parameter(entry, alternative.max_age.as_ref(), max_age);
    let protocol = alternative.protocol.unwrap_or_default();
    AltSvcAlternative {
        end: end as u32,
        protocol_start: start + protocol.name_start,
        protocol_length: protocol.name_length,
        has_max_age: alternative.max_age.is_some(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_one_alternative_at_a_time() {
        let header = br#";=bad; h3=host:443; ignored="a,b;c"; ma=17; MA=99; ma="",h2=":8443""#;
        let end = field_end(header, 0, b',');
        let first = alternative(&header[..end]);
        let protocol = first.protocol.unwrap();
        assert_eq!(
            &header[protocol.name_start as usize..][..protocol.name_length as usize],
            b"h3"
        );
        assert_eq!(
            &header[protocol.value_start as usize..][..protocol.value_length as usize],
            b"host:443"
        );
        let age = first.max_age.unwrap();
        assert!(age.quoted);
        assert_eq!(age.value_length, 0);

        let entry = &header[end + 1..];
        let second = alternative(entry);
        let protocol = second.protocol.unwrap();
        assert!(protocol.quoted);
        assert_eq!(
            &entry[protocol.value_start as usize..][..protocol.value_length as usize],
            b":8443"
        );
        assert!(second.max_age.is_none());
    }

    #[test]
    fn clear_stops_at_first_valid_parameter() {
        assert!(alternative(b"; clear; ma=123").max_age.is_none());
        assert!(alternative(b"h3; clear; ma=123").max_age.is_some());
        assert!(alternative(b";=invalid;").protocol.is_none());
    }
}
