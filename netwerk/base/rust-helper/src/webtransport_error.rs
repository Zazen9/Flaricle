/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nserror::{nsresult, NS_ERROR_WEBTRANSPORT_CODE_BASE};

// draft-ietf-webtrans-http3 section 4.4 reserves one wire code after each 30 application codes.
const FIRST: u64 = 0x52e4_a40f_a8db;
const LAST: u64 = wire_code(u32::MAX);

const fn wire_code(code: u32) -> u64 {
    let code = code as u64;
    FIRST + code + code / 30
}

fn application_code(wire: u64) -> Option<u32> {
    if !(FIRST..=LAST).contains(&wire) {
        return None;
    }
    let offset = wire - FIRST;
    (offset % 31 != 30).then_some((offset - offset / 31) as u32)
}

#[no_mangle]
pub extern "C" fn rust_net_webtransport_to_http3(code: u32) -> u64 {
    wire_code(code)
}

#[no_mangle]
pub extern "C" fn rust_net_http3_to_webtransport(wire: u64, code: &mut u32) -> bool {
    if let Some(value) = application_code(wire) {
        *code = value;
        true
    } else {
        false
    }
}

#[no_mangle]
pub extern "C" fn rust_net_webtransport_to_result(code: u8) -> nsresult {
    nsresult(NS_ERROR_WEBTRANSPORT_CODE_BASE.0 + u32::from(code))
}

#[no_mangle]
pub extern "C" fn rust_net_result_to_webtransport(result: nsresult) -> u8 {
    result
        .0
        .checked_sub(NS_ERROR_WEBTRANSPORT_CODE_BASE.0)
        .and_then(|offset| u8::try_from(offset).ok())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wire_boundaries_and_reserved_slots() {
        assert_eq!(wire_code(0), 0x52e4_a40f_a8db);
        assert_eq!(wire_code(u32::MAX), 0x52e5_ac98_3162);
        for start in [
            FIRST,
            FIRST + 31,
            FIRST + 31 * (u64::from(u32::MAX) / 30 - 1),
        ] {
            let before = application_code(start + 29).unwrap();
            assert_eq!(wire_code(before), start + 29);
            assert_eq!(application_code(start + 30), None);
            assert_eq!(application_code(start + 31), Some(before + 1));
        }
        assert_eq!(application_code(LAST), Some(u32::MAX));
        for invalid in [0, FIRST - 1, LAST + 1, u64::MAX] {
            let mut code = 123;
            assert!(!rust_net_http3_to_webtransport(invalid, &mut code));
            assert_eq!(code, 123);
        }
    }

    #[test]
    fn gecko_byte_errors_round_trip() {
        for code in 0..=u8::MAX {
            assert_eq!(
                rust_net_result_to_webtransport(rust_net_webtransport_to_result(code)),
                code
            );
        }
        for value in [
            NS_ERROR_WEBTRANSPORT_CODE_BASE.0 - 1,
            NS_ERROR_WEBTRANSPORT_CODE_BASE.0 + 256,
        ] {
            assert_eq!(rust_net_result_to_webtransport(nsresult(value)), 0);
        }
    }
}
