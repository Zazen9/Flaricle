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

#[cfg(test)]
mod tests {
    use super::*;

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
                rust_net_check_http_restart(position, count, limit, shutdown),
                expected
            );
        }
    }
}
