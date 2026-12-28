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

#[no_mangle]
pub extern "C" fn rust_net_response_no_cache(
    no_cache: bool,
    pragma: bool,
    immutable: bool,
) -> bool {
    // Honor legacy Pragma alongside Cache-Control for compatibility (bug 1937766).
    // Immutable suppresses only the Pragma fallback.
    no_cache || (pragma && !immutable)
}

#[repr(C)]
#[derive(Debug, PartialEq, Eq)]
pub enum ResponseValidation {
    UncacheableStatus,
    NoCache,
    NoStore,
    CheckExpiration,
}

#[no_mangle]
pub extern "C" fn rust_net_response_validation(
    status: u16,
    no_cache: bool,
    pragma: bool,
    immutable: bool,
    no_store: bool,
) -> ResponseValidation {
    // Keep the supported statuses in sync with nsHttpChannel::ContinueProcessResponse3.
    match status {
        200 | 203 | 204 | 206 | 300..=304 | 307 | 308 | 410 => {
            if rust_net_response_no_cache(no_cache, pragma, immutable) {
                ResponseValidation::NoCache
            } else if no_store {
                ResponseValidation::NoStore
            } else {
                ResponseValidation::CheckExpiration
            }
        }
        _ => ResponseValidation::UncacheableStatus,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pragma_and_immutable() {
        assert!(rust_net_response_no_cache(false, true, false));
        assert!(!rust_net_response_no_cache(false, true, true));
        assert!(rust_net_response_no_cache(true, true, true));
        assert!(!rust_net_response_no_cache(false, false, false));
    }

    #[test]
    fn response_validation_precedence() {
        use ResponseValidation::*;
        for status in [200, 203, 204, 206, 300, 301, 302, 303, 304, 307, 308, 410] {
            assert_eq!(
                rust_net_response_validation(status, false, false, false, false),
                CheckExpiration
            );
            assert_eq!(
                rust_net_response_validation(status, false, false, false, true),
                NoStore
            );
            assert_eq!(
                rust_net_response_validation(status, true, false, false, true),
                NoCache
            );
        }
        for status in [0, 201, 205, 305, 306, 309, 404, 500, u16::MAX] {
            assert_eq!(
                rust_net_response_validation(status, false, false, false, false),
                UncacheableStatus
            );
        }
    }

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
