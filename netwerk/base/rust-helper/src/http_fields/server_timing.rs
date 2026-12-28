/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use super::{assign_unquoted, field_end, parse_parameter};
use nsstring::nsACString;

#[repr(C)]
pub struct ServerTimingMetric {
    end: u32,
    name_start: u32,
    name_length: u32,
}

struct TimingParameter<'a> {
    bytes: &'a [u8],
    quoted: bool,
}

impl TimingParameter<'_> {
    fn assign(&self, out: &mut nsACString) {
        if self.quoted {
            assign_unquoted(self.bytes, out);
        } else {
            out.assign(self.bytes);
        }
    }
}

#[derive(Default)]
struct TimingParameters<'a> {
    name: Option<(u32, u32)>,
    duration: Option<TimingParameter<'a>>,
    description: Option<TimingParameter<'a>>,
}

fn timing_parameters(metric: &[u8]) -> TimingParameters<'_> {
    let mut result = TimingParameters::default();
    let mut start = 0;
    while (start as usize) < metric.len() {
        let param = parse_parameter(metric, start, false);
        start = param.end + 1;
        if param.name_length == 0 {
            continue;
        }
        if result.name.is_none() {
            result.name = Some((param.name_start, param.name_length));
            continue;
        }

        let key =
            &metric[param.name_start as usize..(param.name_start + param.name_length) as usize];
        let field = if key.eq_ignore_ascii_case(b"dur") && result.duration.is_none() {
            &mut result.duration
        } else if key.eq_ignore_ascii_case(b"desc") && result.description.is_none() {
            &mut result.description
        } else {
            continue;
        };
        *field = Some(TimingParameter {
            bytes: &metric
                [param.value_start as usize..(param.value_start + param.value_length) as usize],
            quoted: param.quoted,
        });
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
    let fields = timing_parameters(&header[start as usize..end]);
    for (parameter, output) in [
        (fields.duration, duration),
        (fields.description, description),
    ] {
        if let Some(parameter) = parameter {
            parameter.assign(output);
        } else {
            output.truncate();
        }
    }
    let (offset, name_length) = fields.name.unwrap_or_default();
    ServerTimingMetric {
        end: end as u32,
        name_start: start + offset,
        name_length,
    }
}

#[cfg(test)]
mod server_timing_tests {
    use super::*;

    #[test]
    fn first_parameter_wins_even_when_empty() {
        let fields = timing_parameters(br#"; ;metric;DuR;dur=27;DESC="a;,b";desc=other"#);
        assert_eq!(fields.name, Some((3, 6)));
        assert_eq!(fields.duration.unwrap().bytes, b"");
        let description = fields.description.unwrap();
        assert!(description.quoted);
        assert_eq!(description.bytes, b"a;,b");
    }
}
