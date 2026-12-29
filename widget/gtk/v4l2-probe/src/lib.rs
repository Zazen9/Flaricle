// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

#![forbid(unsafe_op_in_unsafe_fn)]

use nsstring::nsACString;

// The decoder bits are shared with the other GTK graphics probes.
const H264: u32 = 1 << 4;
const VP8: u32 = 1 << 6;
const VP9: u32 = 1 << 8;
const AV1: u32 = 1 << 10;
const HEVC: u32 = 1 << 12;

fn parse_device(report: &[u8]) -> Result<u32, &[u8]> {
    let mut lines = report
        .split(|&c| c == b'\n')
        .filter(|line| !line.is_empty());
    let mut supported = false;
    let mut capture = false;
    let mut codecs = 0;

    while let Some(key) = lines.next() {
        match key {
            b"V4L2_SUPPORTED" => {
                supported = lines.next().ok_or(&b"Failed to get V4L2 support"[..])? == b"TRUE";
            }
            b"V4L2_CAPTURE_FMTS" => {
                let formats = lines
                    .next()
                    .ok_or(&b"Failed to get V4L2 CAPTURE formats"[..])?;
                capture |= formats
                    .split(|&c| c == b' ')
                    .any(|fmt| matches!(fmt, b"YV12" | b"NV12"));
            }
            b"V4L2_OUTPUT_FMTS" => {
                let formats = lines
                    .next()
                    .ok_or(&b"Failed to get V4L2 OUTPUT formats"[..])?;
                for fmt in formats.split(|&c| c == b' ') {
                    codecs |= match fmt {
                        b"H264" => H264,
                        b"VP80" => VP8,
                        b"VP90" => VP9,
                        b"AV01" => AV1,
                        b"HEVC" => HEVC,
                        _ => 0,
                    };
                }
            }
            b"WARNING" | b"ERROR" => return Err(lines.next().unwrap_or_default()),
            _ => {}
        }
    }
    Ok(if supported && capture { codecs } else { 0 })
}

#[no_mangle]
pub extern "C" fn flaricle_parse_v4l2_device(report: &nsACString, warning: &mut nsACString) -> u32 {
    parse_device(report).unwrap_or_else(|message| {
        warning.assign(message);
        0
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_formats() {
        let input = b"V4L2_CAPTURE_FMTS\n NV12\nV4L2_OUTPUT_FMTS\n H264 VP80  VP90 AV01 HEVC\nV4L2_SUPPORTED\nTRUE\n";
        assert_eq!(parse_device(input), Ok(H264 | VP8 | VP9 | AV1 | HEVC));
        for len in 0..input.len() - 1 {
            assert_eq!(parse_device(&input[..len]).unwrap_or(0), 0);
        }
    }

    #[test]
    fn separate_devices() {
        assert_eq!(
            parse_device(b"V4L2_CAPTURE_FMTS\n YV12\nV4L2_SUPPORTED\nTRUE"),
            Ok(0)
        );
        assert_eq!(
            parse_device(b"V4L2_OUTPUT_FMTS\n H264\nV4L2_SUPPORTED\nTRUE"),
            Ok(0)
        );
        assert_eq!(
            parse_device(b"ERROR\nbad device\n"),
            Err(&b"bad device"[..])
        );
    }
}
