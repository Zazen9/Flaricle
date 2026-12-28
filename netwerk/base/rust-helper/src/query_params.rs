/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nsstring::{nsACString, nsCString};
use thin_vec::ThinVec;

#[no_mangle]
pub extern "C" fn rust_net_compare_url_param_keys(lhs: &nsACString, rhs: &nsACString) -> i32 {
    for (i, (left, right)) in lhs.iter().zip(rhs.iter()).enumerate() {
        if !left.is_ascii() && !right.is_ascii() {
            // Ordering a supplementary character requires its UTF-16 surrogate pair.
            let left = String::from_utf8_lossy(&lhs[i..]);
            let right = String::from_utf8_lossy(&rhs[i..]);
            return left.encode_utf16().cmp(right.encode_utf16()) as i32;
        }
        if left != right {
            return left.cmp(right) as i32;
        }
    }
    lhs.len().cmp(&rhs.len()) as i32
}

#[no_mangle]
pub extern "C" fn rust_net_serialize_url_param(input: &nsACString, output: &mut nsACString) {
    for chunk in form_urlencoded::byte_serialize(input) {
        output.append(chunk);
    }
}

#[no_mangle]
pub extern "C" fn rust_net_decode_url_param(output: &mut nsACString, start: u32) {
    let start = start as usize;
    if let Some(offset) = output[start..]
        .iter()
        .position(|b| matches!(b, b'+' | b'%'))
    {
        let bytes = output.to_mut();
        let mut read = start + offset;
        let mut write = read;
        while read < bytes.len() {
            let byte = match &bytes[read..] {
                [b'+', ..] => b' ',
                [b'%', hi, lo, ..] if hi.is_ascii_hexdigit() && lo.is_ascii_hexdigit() => {
                    let digit = |b: u8| char::from(b).to_digit(16).unwrap() as u8;
                    let decoded = digit(*hi) << 4 | digit(*lo);
                    read += 2;
                    decoded
                }
                tail => tail[0],
            };
            bytes[write] = byte;
            read += 1;
            write += 1;
        }
        // Decoding only contracts the initialized byte range.
        unsafe { output.set_length(write as u32) };
    }
    if let std::borrow::Cow::Owned(repaired) = String::from_utf8_lossy(output) {
        output.assign(&repaired);
    }
}

fn next_field<'a>(query: &'a [u8], offset: &mut u32) -> Option<(&'a [u8], Option<&'a [u8]>)> {
    let remaining = &query[*offset as usize..];
    let Some(start) = remaining.iter().position(|&b| b != b'&') else {
        *offset = query.len() as u32;
        return None;
    };
    let tail = &remaining[start..];
    let field = match tail.iter().position(|&b| b == b'&') {
        Some(end) => {
            *offset += (start + end + 1) as u32;
            &tail[..end]
        }
        None => {
            *offset = query.len() as u32;
            tail
        }
    };
    let mut parts = field.splitn(2, |&b| b == b'=');
    Some((parts.next().unwrap(), parts.next()))
}

fn assign_decoded(dest: &mut nsACString, bytes: &[u8]) {
    dest.assign(bytes);
    rust_net_decode_url_param(dest, 0);
}

#[no_mangle]
pub extern "C" fn rust_net_next_url_param(
    query: &nsACString,
    offset: &mut u32,
    decode: bool,
    name: &mut nsACString,
    value: &mut nsACString,
    has_equals: &mut bool,
) -> bool {
    let Some((key, val)) = next_field(query, offset) else {
        return false;
    };
    *has_equals = val.is_some();
    for (bytes, dest) in [(key, name), (val.unwrap_or_default(), value)] {
        if decode {
            assign_decoded(dest, bytes);
        } else {
            dest.assign(String::from_utf8_lossy(bytes).as_ref());
        }
    }
    true
}

#[no_mangle]
pub extern "C" fn rust_net_extract_url_param(
    query: &nsACString,
    wanted: &nsACString,
    output: &mut nsACString,
) -> bool {
    let mut offset = 0;
    let mut decoded = nsCString::new();
    while let Some((key, value)) = next_field(query, &mut offset) {
        let name = if key
            .iter()
            .all(|b| b.is_ascii() && !matches!(b, b'%' | b'+'))
        {
            key
        } else {
            assign_decoded(&mut decoded, key);
            &decoded[..]
        };
        if name == &wanted[..] {
            assign_decoded(output, value.unwrap_or_default());
            return true;
        }
    }
    false
}

/// Shared with Gecko's nsTArray through the generated C++ header.
#[repr(C)]
pub struct UrlQueryPair {
    key: nsCString,
    value: nsCString,
}

impl UrlQueryPair {
    fn matches(&self, key: &nsACString, value: Option<&nsACString>) -> bool {
        self.key[..] == key[..] && value.is_none_or(|v| self.value[..] == v[..])
    }
}

#[no_mangle]
pub extern "C" fn rust_net_has_param(
    pairs: &ThinVec<UrlQueryPair>,
    key: &nsACString,
    value: Option<&nsACString>,
) -> bool {
    pairs.iter().any(|p| p.matches(key, value))
}

#[no_mangle]
pub extern "C" fn rust_net_get_param(
    pairs: &ThinVec<UrlQueryPair>,
    key: &nsACString,
    out: &mut nsACString,
) {
    if let Some(pair) = pairs.iter().find(|p| p.matches(key, None)) {
        out.assign(&pair.value);
    } else {
        out.set_is_void(true);
    }
}

#[no_mangle]
pub extern "C" fn rust_net_get_all_params(
    pairs: &ThinVec<UrlQueryPair>,
    key: &nsACString,
    out: &mut ThinVec<nsCString>,
) {
    out.clear();
    out.extend(
        pairs
            .iter()
            .filter(|p| p.matches(key, None))
            .map(|p| p.value.clone()),
    );
}

#[no_mangle]
pub extern "C" fn rust_net_append_param(
    pairs: &mut ThinVec<UrlQueryPair>,
    key: &nsACString,
    value: &nsACString,
) {
    pairs.push(UrlQueryPair {
        key: key.into(),
        value: value.into(),
    });
}

#[no_mangle]
pub extern "C" fn rust_net_set_param(
    pairs: &mut ThinVec<UrlQueryPair>,
    key: &nsACString,
    value: &nsACString,
) {
    let mut replaced = false;
    pairs.retain_mut(|pair| {
        if !pair.matches(key, None) {
            return true;
        }
        if replaced {
            return false;
        }
        pair.value.assign(value);
        replaced = true;
        true
    });
    if !replaced {
        rust_net_append_param(pairs, key, value);
    }
}

#[no_mangle]
pub extern "C" fn rust_net_delete_param(
    pairs: &mut ThinVec<UrlQueryPair>,
    key: &nsACString,
    value: Option<&nsACString>,
) {
    pairs.retain(|p| !p.matches(key, value));
}

#[no_mangle]
pub extern "C" fn rust_net_parse_params(pairs: &mut ThinVec<UrlQueryPair>, query: &nsACString) {
    pairs.clear();
    let mut offset = 0;
    while let Some((raw_key, raw_value)) = next_field(query, &mut offset) {
        let mut key = nsCString::new();
        let mut value = nsCString::new();
        assign_decoded(&mut key, raw_key);
        assign_decoded(&mut value, raw_value.unwrap_or_default());
        pairs.push(UrlQueryPair { key, value });
    }
}

#[no_mangle]
pub extern "C" fn rust_net_serialize_params(
    pairs: &ThinVec<UrlQueryPair>,
    encode: bool,
    output: &mut nsACString,
) {
    output.truncate();
    // Batch short encoded runs into one Gecko string append. Long runs can
    // go straight to the destination without a query-sized temporary buffer.
    let mut buffer = [0u8; 512];
    let mut used = 0;
    let mut append = |bytes: &[u8]| {
        if bytes.len() > buffer.len() - used {
            output.append(&buffer[..used]);
            used = 0;
        }
        if bytes.len() >= buffer.len() {
            output.append(bytes);
        } else {
            buffer[used..used + bytes.len()].copy_from_slice(bytes);
            used += bytes.len();
        }
    };
    for (index, pair) in pairs.iter().enumerate() {
        if index != 0 {
            append(b"&");
        }
        for (is_value, field) in [(false, &pair.key), (true, &pair.value)] {
            if is_value {
                append(b"=");
            }
            if encode {
                for chunk in form_urlencoded::byte_serialize(field) {
                    append(chunk.as_bytes());
                }
            } else {
                append(field);
            }
        }
    }
    output.append(&buffer[..used]);
}

#[no_mangle]
pub extern "C" fn rust_net_sort_params(pairs: &mut ThinVec<UrlQueryPair>) {
    pairs.sort_by(|a, b| rust_net_compare_url_param_keys(&a.key, &b.key).cmp(&0));
}
