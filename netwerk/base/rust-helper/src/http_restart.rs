/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nserror::{nsresult, NS_ERROR_ILLEGAL_DURING_SHUTDOWN, NS_ERROR_NET_RESET, NS_OK};

/// A streaming request can be replayed only at a known zero position.
/// Gecko supplies zero for ordinary bodies, which it rewinds during restart.
#[no_mangle]
pub extern "C" fn rust_net_check_http_restart(
    position: i64,
    restarts: u16,
    max_attempts: u16,
    shutting_down: bool,
) -> nsresult {
    if position != 0 || u32::from(restarts) + 1 >= u32::from(max_attempts) {
        return NS_ERROR_NET_RESET;
    }
    if shutting_down {
        return NS_ERROR_ILLEGAL_DURING_SHUTDOWN;
    }
    NS_OK
}

#[no_mangle]
pub extern "C" fn rust_net_retry_timeout(multiplexed: bool, elapsed_ms: f64) -> bool {
    multiplexed || elapsed_ms >= 1000.0
}

// A sticky connection may already have authenticated via NTLM (bug 1609410).
// Fetch also excludes streaming uploads with no replayable source from 421 retries.
#[no_mangle]
pub extern "C" fn rust_net_retry_misdirected(restarts: u16, sticky: bool, streaming: bool) -> bool {
    restarts == 0 && !sticky && !streaming
}

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HttpEarlyDataAction {
    Continue,
    RetryWithoutEarlyData,
    RetryWithoutEarlyDataAndReuse,
}

#[no_mangle]
pub extern "C" fn rust_net_retry_too_early(
    rejected: bool,
    disabled: bool,
    multiplexed: bool,
) -> HttpEarlyDataAction {
    if !rejected || disabled {
        HttpEarlyDataAction::Continue
    } else if multiplexed {
        HttpEarlyDataAction::RetryWithoutEarlyDataAndReuse
    } else {
        HttpEarlyDataAction::RetryWithoutEarlyData
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timeout_depends_on_protocol_and_idle_interval() {
        assert!(rust_net_retry_timeout(true, 0.0));
        assert!(!rust_net_retry_timeout(false, 999.999));
        assert!(rust_net_retry_timeout(false, 1000.0));
        assert!(rust_net_retry_timeout(false, 1001.0));
    }

    #[test]
    fn misdirected_request_requires_replayable_first_attempt() {
        assert!(rust_net_retry_misdirected(0, false, false));
        assert!(!rust_net_retry_misdirected(1, false, false));
        assert!(!rust_net_retry_misdirected(0, true, false));
        assert!(!rust_net_retry_misdirected(0, false, true));
    }

    #[test]
    fn rejected_early_data_retries_once_and_reuses_multiplexed_connections() {
        use HttpEarlyDataAction::*;
        for multiplexed in [false, true] {
            assert_eq!(
                rust_net_retry_too_early(false, false, multiplexed),
                Continue
            );
            assert_eq!(rust_net_retry_too_early(true, true, multiplexed), Continue);
        }
        assert_eq!(
            rust_net_retry_too_early(true, false, false),
            RetryWithoutEarlyData
        );
        assert_eq!(
            rust_net_retry_too_early(true, false, true),
            RetryWithoutEarlyDataAndReuse
        );
    }

    #[test]
    fn replayability_and_attempt_limit_precede_shutdown() {
        for (position, count, limit, shutdown, expected) in [
            (0, 0, 2, false, NS_OK),
            (0, 1, 2, false, NS_ERROR_NET_RESET),
            (0, u16::MAX, u16::MAX, false, NS_ERROR_NET_RESET),
            (0, 0, 0, true, NS_ERROR_NET_RESET),
            (-1, 0, 2, true, NS_ERROR_NET_RESET),
            (1, 0, 2, false, NS_ERROR_NET_RESET),
            (0, 0, 2, true, NS_ERROR_ILLEGAL_DURING_SHUTDOWN),
        ] {
            assert_eq!(
                rust_net_check_http_restart(position, count, limit, shutdown).0,
                expected.0
            );
        }
    }
}
