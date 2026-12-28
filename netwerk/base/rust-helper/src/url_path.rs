/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#[repr(C)]
pub struct NormalizedUrlPath {
    last_slash: usize,
    path_end: usize,
    length: usize,
}

fn strip_dot(segment: &[u8]) -> Option<&[u8]> {
    match segment {
        [b'.', rest @ ..] | [b'%', b'2', b'e' | b'E', rest @ ..] => Some(rest),
        _ => None,
    }
}

fn normalize(bytes: &mut [u8]) -> NormalizedUrlPath {
    let mut read = 0;
    let mut written = 0;
    loop {
        let start = read + 1;
        let end = bytes[start..]
            .iter()
            .position(|b| matches!(b, b'/' | b'?' | b'#'))
            .map_or(bytes.len(), |n| start + n);
        let last = bytes.get(end) != Some(&b'/');
        let dot_tail = strip_dot(&bytes[start..end]);
        let single_dot = dot_tail == Some(&[][..]);
        let double_dot = dot_tail.and_then(strip_dot) == Some(&[][..]);

        if double_dot {
            // Pop the previous segment, including an empty one between slashes.
            written = bytes[..written]
                .iter()
                .rposition(|&b| b == b'/')
                .unwrap_or(0);
        }
        let last_slash = written;
        if single_dot || double_dot {
            if last {
                bytes[written] = b'/';
                written += 1;
            }
        } else {
            if written != read {
                bytes.copy_within(read..end, written);
            }
            written += end - read;
        }
        if last {
            let length = written + (bytes.len() - end);
            if written != end {
                bytes.copy_within(end.., written);
            }
            return NormalizedUrlPath {
                last_slash,
                path_end: written,
                length,
            };
        }
        read = end;
    }
}

/// # Safety
/// The caller supplies exclusive access to `length` initialized bytes starting
/// at `path`, beginning with a slash and excluding the C string terminator.
#[no_mangle]
pub unsafe extern "C" fn rust_net_coalesce_path(path: *mut u8, length: usize) -> NormalizedUrlPath {
    let bytes = unsafe { std::slice::from_raw_parts_mut(path, length) };
    debug_assert_eq!(bytes.first(), Some(&b'/'));
    normalize(bytes)
}
