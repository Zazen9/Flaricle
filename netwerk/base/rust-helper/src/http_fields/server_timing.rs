/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use super::{assign_parameter, field_end, parameters, HttpParameter};
use nsstring::nsACString;

#[repr(C)]
pub struct ServerTimingMetric {
    end: u32,
    name_start: u32,
    name_length: u32,
}

#[derive(Default)]
struct TimingParameters {
    name: Option<(u32, u32)>,
    duration: Option<HttpParameter>,
    description: Option<HttpParameter>,
}

fn timing_parameters(metric: &[u8]) -> TimingParameters {
    let mut result = TimingParameters::default();
    for param in parameters(metric, false) {
        if result.name.is_none() {
            result.name = Some((param.name_start, param.name_length));
            continue;
        }

        let key = param.name(metric);
        let field = if key.eq_ignore_ascii_case(b"dur") && result.duration.is_none() {
            &mut result.duration
        } else if key.eq_ignore_ascii_case(b"desc") && result.description.is_none() {
            &mut result.description
        } else {
            continue;
        };
        *field = Some(param);
        if result.duration.is_some() && result.description.is_some() {
            break;
        }
    }
    result
}

#[no_mangle]
pub extern "C" fn rust_net_server_timing_metric(
    header: &nsACString,
    start: u32,
    duration: &mut nsACString,
    description: &mut nsACString,
) -> ServerTimingMetric {
    let end = field_end(header, start as usize, b',');
    let metric = &header[start as usize..end];
    let fields = timing_parameters(metric);
    assign_parameter(metric, fields.duration.as_ref(), duration);
    assign_parameter(metric, fields.description.as_ref(), description);
    let (offset, name_length) = fields.name.unwrap_or_default();
    ServerTimingMetric {
        end: end as u32,
        name_start: start + offset,
        name_length,
    }
}

#[repr(C)]
#[derive(Default)]
pub struct ServerTimingTrailer {
    name_start: u32,
    name_length: u32,
    value_start: u32,
    value_length: u32,
    next: u32,
}

fn next_timing_trailer(block: &[u8], mut start: usize) -> ServerTimingTrailer {
    while let Some(rest) = block.get(start..).filter(|rest| !rest.is_empty()) {
        let end = rest.iter().position(|&byte| byte == b'\n');
        let line = &rest[..end.unwrap_or(rest.len())];
        let next = start + line.len() + usize::from(end.is_some());
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        let field = super::header_line(line);
        if line[..field.name_length as usize].eq_ignore_ascii_case(b"Server-Timing") {
            return ServerTimingTrailer {
                name_start: start as u32,
                name_length: field.name_length,
                value_start: start as u32 + field.value_start,
                value_length: field.value_length,
                next: next as u32,
            };
        }
        start = next;
    }
    ServerTimingTrailer::default()
}

#[no_mangle]
pub extern "C" fn rust_net_next_timing_trailer(
    block: &nsACString,
    start: u32,
) -> ServerTimingTrailer {
    next_timing_trailer(block, start as usize)
}

#[cfg(test)]
mod server_timing_tests {
    use super::*;

    #[test]
    fn first_parameter_wins_even_when_empty() {
        let metric = br#"; ;metric;DuR;dur=27;DESC="a;,b";desc=other"#;
        let fields = timing_parameters(metric);
        assert_eq!(fields.name, Some((3, 6)));
        assert_eq!(fields.duration.unwrap().value(metric), b"");
        let description = fields.description.unwrap();
        assert!(description.quoted);
        assert_eq!(description.value(metric), b"a;,b");
    }
}

#[cfg(test)]
mod trailer_tests {
    use super::next_timing_trailer;

    #[test]
    fn preserves_matching_fields_across_line_endings() {
        let block =
            b"Other: no\nServer-Timing : bad\r\n\r\nsErVeR-tImInG: \ta\0b \r\nServer-Timing:\r";
        let first = next_timing_trailer(block, 0);
        let name = first.name_start as usize;
        let value = first.value_start as usize;
        assert_eq!(
            &block[name..name + first.name_length as usize],
            b"sErVeR-tImInG"
        );
        assert_eq!(&block[value..value + first.value_length as usize], b"a\0b");
        let second = next_timing_trailer(block, first.next as usize);
        assert_eq!(second.name_length, 13);
        assert_eq!(second.value_length, 0);
        assert_eq!(second.next as usize, block.len());
        assert_eq!(
            next_timing_trailer(block, second.next as usize).name_length,
            0
        );
    }
}
