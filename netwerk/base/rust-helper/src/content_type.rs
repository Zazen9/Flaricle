/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use crate::http_fields::{assign_unquoted, field_end, quoted_end};
use nsstring::nsACString;

#[repr(C)]
pub struct ContentTypeChanges {
    changed_type: bool,
    had_charset: bool,
    // A negative start leaves the caller's previous parameter position intact.
    parameter_start: i32,
    parameter_end: i32,
}

fn whitespace(byte: &u8) -> bool {
    matches!(byte, b' ' | b'\t')
}

fn token(bytes: &[u8]) -> &[u8] {
    let end = bytes
        .iter()
        .position(|b| whitespace(b) || matches!(b, 0 | b';'));
    &bytes[..end.unwrap_or(bytes.len())]
}

struct Charset<'a> {
    bytes: &'a [u8],
    quoted: bool,
}

impl<'a> Charset<'a> {
    fn parse(value: &'a [u8]) -> Self {
        let value = trim_lws(value);
        if let Some(body) = value.strip_prefix(b"\"") {
            Self {
                bytes: &body[..quoted_end(body, 0)],
                quoted: true,
            }
        } else {
            Self {
                bytes: token(value),
                quoted: false,
            }
        }
    }

    fn write(&self, out: &mut nsACString) {
        if self.quoted {
            assign_unquoted(self.bytes, out);
        } else {
            out.assign(self.bytes);
        }
    }
}

fn trim_lws(bytes: &[u8]) -> &[u8] {
    let start = bytes
        .iter()
        .position(|b| !whitespace(b))
        .unwrap_or(bytes.len());
    &bytes[start..]
}

struct Parsed<'a> {
    media_type: Option<&'a [u8]>,
    charset: Option<Charset<'a>>,
    position: Option<(usize, usize)>,
}

fn parse<'a>(header: &'a [u8], initial_type: &[u8], strict: bool) -> Parsed<'a> {
    let mut parsed = Parsed {
        media_type: None,
        charset: None,
        position: None,
    };
    let mut offset = 0;
    while offset < header.len() {
        let end = field_end(header, offset, b',');
        if strict && end != header.len() {
            return parsed;
        }
        let media = &header[offset..end];
        let trimmed = trim_lws(media);
        let name = token(trimmed);
        let after_name = media.len() - trimmed.len() + name.len();
        let first_param = media[after_name..]
            .iter()
            .position(|&b| b == b';')
            .map(|i| i + after_name);
        let mut param = first_param;
        let mut charset = None;
        // Strict parsing historically counts the bare token from offset zero.
        let mut consumed = name.len();
        while let Some(start) = param {
            let end = field_end(media, start + 1, b';');
            let field = trim_lws(&media[start + 1..end]);
            if let Some((key, value)) = field.split_at_checked(8) {
                if key.eq_ignore_ascii_case(b"charset=") {
                    charset = Some((value, (offset + start, offset + end)));
                }
            }
            consumed = end;
            param = (end + 1 < media.len()).then_some(end);
        }
        let valid = name.contains(&b'/')
            && if strict {
                media[consumed..].iter().all(whitespace)
            } else {
                !b"*/*".starts_with(name)
            };
        if valid {
            let changed = !parsed
                .media_type
                .unwrap_or(initial_type)
                .eq_ignore_ascii_case(name);
            if changed {
                parsed.media_type = Some(name);
                let insert = offset + first_param.unwrap_or(media.len());
                parsed.position = Some((insert, insert));
                if parsed.charset.is_some() {
                    parsed.charset = Some(Charset::parse(b""));
                }
            }
            if let Some((value, position)) = charset {
                parsed.charset = Some(Charset::parse(value));
                parsed.position = Some(position);
            }
        }
        offset = end + 1;
    }
    parsed
}

#[no_mangle]
pub extern "C" fn rust_net_parse_content_type(
    header: &nsACString,
    initial_type: &nsACString,
    strict: bool,
    media_type: &mut nsACString,
    charset: &mut nsACString,
) -> ContentTypeChanges {
    let parsed = parse(header, initial_type, strict);
    if let Some(name) = parsed.media_type {
        media_type.assign(name);
        media_type.to_mut().make_ascii_lowercase();
    }
    if let Some(value) = &parsed.charset {
        value.write(charset);
    }
    let (parameter_start, parameter_end) = parsed
        .position
        .map_or((-1, -1), |(a, b)| (a as i32, b as i32));
    ContentTypeChanges {
        changed_type: parsed.media_type.is_some(),
        had_charset: parsed.charset.is_some(),
        parameter_start,
        parameter_end,
    }
}
