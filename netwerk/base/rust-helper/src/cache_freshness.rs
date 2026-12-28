/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#[no_mangle]
pub extern "C" fn rust_net_cache_current_age(now: u32, request: u32, date: u32, age: u32) -> u32 {
    // Gecko exposes the sum as an unsigned 32-bit age.
    now.saturating_sub(date)
        .max(age)
        .wrapping_add(now.saturating_sub(request))
}

#[repr(C)]
pub struct CacheFreshness {
    seconds: u32,
    needs_last_modified: bool,
}

/// Called after checking max-age. Defer reading Last-Modified until the status
/// and the absence of an explicit lifetime allow a heuristic.
#[no_mangle]
pub extern "C" fn rust_net_cache_freshness(
    date: u32,
    expires: Option<&u32>,
    status: u16,
    explicitly_cacheable: bool,
) -> CacheFreshness {
    let seconds = if let Some(expires) = expires {
        Some(expires.saturating_sub(date))
    } else {
        match status {
            410 => Some(u32::MAX),
            400.. => Some(0),
            302 | 303 | 304 | 307 if !explicitly_cacheable => Some(0),
            _ => None,
        }
    };
    CacheFreshness {
        seconds: seconds.unwrap_or_default(),
        needs_last_modified: seconds.is_none(),
    }
}

#[no_mangle]
pub extern "C" fn rust_net_cache_modified_lifetime(date: u32, modified: u32) -> u32 {
    const WEEK: u32 = 7 * 24 * 60 * 60;
    (date.saturating_sub(modified) / 10).min(WEEK)
}

#[no_mangle]
pub extern "C" fn rust_net_cache_stale_window(
    now: u32,
    expiration: u32,
    window: Option<&u32>,
) -> bool {
    expiration != 0 && window.is_some_and(|&seconds| now <= expiration.saturating_add(seconds))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apparent_age_and_residence() {
        assert_eq!(rust_net_cache_current_age(100, 90, 50, 20), 60);
        assert_eq!(rust_net_cache_current_age(100, 120, 110, 0), 0);
        assert_eq!(rust_net_cache_current_age(1, 0, 1, u32::MAX), 0);
    }

    #[test]
    fn last_modified_heuristic() {
        assert_eq!(rust_net_cache_modified_lifetime(250, 111), 13);
        assert_eq!(rust_net_cache_modified_lifetime(250, 251), 0);
    }
}
