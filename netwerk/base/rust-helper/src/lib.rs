/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use std::{
    fs::File,
    io::{self, BufRead},
    net::Ipv4Addr,
    path::Path,
};

use nserror::*;
use nsstring::{nsACString, nsCString};
use thin_vec::ThinVec;

#[cfg(windows)]
use {
    std::{fs::OpenOptions, os::windows::fs::OpenOptionsExt},
    windows_sys::Win32::Storage::FileSystem::{
        FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
    },
};

// Small helper that opens for reading in a fail-fast, cross-platform way.
// This is necessary because on windows it's possible that File::open will
// succeed but reading from the file would hang. See bug 1970349
fn open_read_fast_fail(path: &Path) -> io::Result<File> {
    #[cfg(windows)]
    {
        // If another process opened the file with *no* sharing, this will fail
        // immediately with a sharing violation instead of letting a later read hang.
        OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
            .open(path)
    }

    #[cfg(not(windows))]
    {
        File::open(path)
    }
}

#[no_mangle]
/// Allocates an nsACString that contains a ISO 639 language list
/// notated with HTTP "q" values for output with an HTTP Accept-Language
/// header. q-values decrease by 0.1 for each subsequent language,
/// with a minimum value of 0.1.
///
/// Ex: passing: ["en", "ja"]
///     returns: "en,ja;q=0.9"
///
///     passing: ["en", "ja", "fr-CA"]
///     returns: "en,ja;q=0.9,fr-CA;q=0.8"
pub extern "C" fn rust_prepare_accept_languages(
    i_accept_languages: &ThinVec<nsCString>,
    o_accept_languages: &mut nsACString,
) -> nsresult {
    if i_accept_languages.is_empty() {
        return NS_OK;
    }

    for (count_n, i_token) in i_accept_languages.iter().enumerate() {
        // delimiter if not first item
        if count_n != 0 {
            o_accept_languages.append(",");
        }

        let token_pos = o_accept_languages.len();
        o_accept_languages.append(i_token as &[u8]);

        {
            let o_token = o_accept_languages.to_mut();
            canonicalize_language_tag(&mut o_token[token_pos..]);
        }

        //Since we need to emulate chrome behavior i.e languages should get q=1.0,0.9,0.8 and so on...
        let q_val_max = 10;
        let weight_of_decrement = 1;
        let step = std::cmp::min(10, count_n); //if num_language > 10, q_val_max - curr_cnt*weight_of_decrement underflows
        let q_val = std::cmp::max(q_val_max - step * weight_of_decrement, 1); //q-weight shouldn't go below 0.1

        if count_n > 0 && q_val < 10 {
            o_accept_languages.append(&format!(";q=0.{}", q_val));
        }
    }

    NS_OK
}

/// Defines a consistent capitalization for a given language string.
///
/// # Arguments
/// * `token` - a narrow char slice describing a language.
///
/// Valid language tags are of the form
/// "*", "fr", "en-US", "es-419", "az-Arab", "x-pig-latin", "man-Nkoo-GN"
///
/// Language tags are defined in the
/// [rfc5646](https://tools.ietf.org/html/rfc5646) spec. According to
/// the spec:
///
/// > At all times, language tags and their subtags, including private
/// > use and extensions, are to be treated as case insensitive: there
/// > exist conventions for the capitalization of some of the subtags,
/// > but these MUST NOT be taken to carry meaning.
///
/// So why is this code even here? See bug 1108183, I guess.
fn canonicalize_language_tag(token: &mut [u8]) {
    for c in token.iter_mut() {
        *c = c.to_ascii_lowercase();
    }

    let sub_tags = token.split_mut(|c| *c == b'-');
    for (i, sub_tag) in sub_tags.enumerate() {
        if i == 0 {
            // ISO 639-1 language code, like the "en" in "en-US"
            continue;
        }

        match sub_tag.len() {
            // Singleton tag, like "x" or "i". These signify a
            // non-standard language, so we stop capitalizing after
            // these.
            1 => break,
            // ISO 3166-1 Country code, like "US"
            2 => {
                sub_tag[0] = sub_tag[0].to_ascii_uppercase();
                sub_tag[1] = sub_tag[1].to_ascii_uppercase();
            }
            // ISO 15924 script code, like "Nkoo"
            4 => {
                sub_tag[0] = sub_tag[0].to_ascii_uppercase();
            }
            _ => {}
        };
    }
}

// Gecko also accepts the nonstandard DNS name characters $, + and _ (bug 355181).
#[no_mangle]
pub extern "C" fn rust_net_has_dns_name_chars(host: &nsACString) -> bool {
    host.iter().all(|&byte| {
        byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'$' | b'+' | b'_')
    })
}

#[no_mangle]
pub extern "C" fn rust_net_is_valid_ipv4_addr(addr: &nsACString) -> bool {
    is_valid_ipv4_addr(addr)
}

#[inline]
fn try_apply_digit(current_octet: u8, digit_to_apply: u8) -> Option<u8> {
    current_octet.checked_mul(10)?.checked_add(digit_to_apply)
}

pub fn is_valid_ipv4_addr(addr: &[u8]) -> bool {
    let mut current_octet: Option<u8> = None;
    let mut dots: u8 = 0;
    for c in addr {
        let c = *c as char;
        match c {
            '.' => {
                match current_octet {
                    None => {
                        // starting an octet with a . is not allowed
                        return false;
                    }
                    Some(_) => {
                        dots += 1;
                        current_octet = None;
                    }
                }
            }
            // The character is not a digit
            no_digit if no_digit.to_digit(10).is_none() => {
                return false;
            }
            digit => {
                match current_octet {
                    None => {
                        // Unwrap is sound because it has been checked in the previous arm
                        current_octet = Some(digit.to_digit(10).unwrap() as u8);
                    }
                    Some(octet) => {
                        if let Some(0) = current_octet {
                            // Leading 0 is not allowed
                            return false;
                        }
                        if let Some(applied) =
                            try_apply_digit(octet, digit.to_digit(10).unwrap() as u8)
                        {
                            current_octet = Some(applied);
                        } else {
                            // Multiplication or Addition overflowed
                            return false;
                        }
                    }
                }
            }
        }
    }
    dots == 3 && current_octet.is_some()
}

#[no_mangle]
pub extern "C" fn rust_net_is_valid_ipv6_addr(addr: &nsACString) -> bool {
    is_valid_ipv6_addr(addr)
}

pub fn is_valid_ipv6_addr(addr: &[u8]) -> bool {
    let mut double_colon = false;
    let mut colon_before = false;
    let mut digits: u8 = 0;
    let mut blocks: u8 = 0;

    // The smallest ipv6 is unspecified (::)
    // The IP starts with a single colon
    if addr.len() < 2 || addr[0] == b':' && addr[1] != b':' {
        return false;
    }
    //Enumerate with an u8 for cache locality
    for (i, c) in (0u8..).zip(addr) {
        match c {
            maybe_digit if maybe_digit.is_ascii_hexdigit() => {
                // Too many digits in the block
                if digits == 4 {
                    return false;
                }
                colon_before = false;
                digits += 1;
            }
            b':' => {
                // Too many columns
                if double_colon && colon_before || blocks == 8 {
                    return false;
                }
                if !colon_before {
                    if digits != 0 {
                        blocks += 1;
                    }
                    digits = 0;
                    colon_before = true;
                } else if !double_colon {
                    double_colon = true;
                }
            }
            b'.' => {
                // IPv4 from the last block
                if is_valid_ipv4_addr(&addr[(i - digits) as usize..]) {
                    return double_colon && blocks < 6 || !double_colon && blocks == 6;
                }
                return false;
            }
            _ => {
                // Invalid character
                return false;
            }
        }
    }
    if colon_before && !double_colon {
        // The IP ends with a single colon
        return false;
    }
    if digits != 0 {
        blocks += 1;
    }

    double_colon && blocks < 8 || !double_colon && blocks == 8
}

fn parse_ipv4_digits<const RADIX: u32>(digits: &[u8]) -> Option<u32> {
    digits.iter().try_fold(0u32, |value, &byte| {
        let digit = char::from(byte).to_digit(RADIX)?;
        value.checked_mul(RADIX)?.checked_add(digit)
    })
}

fn parse_ipv4_host(host: &[u8]) -> Option<u32> {
    let host = host.strip_suffix(b".").unwrap_or(host);
    let mut parts = host.split(|&byte| byte == b'.').peekable();
    let mut address = 0;
    let mut shift = 24;
    while let Some(part) = parts.next() {
        let last = parts.peek().is_none();
        let value = match part {
            [] => return None,
            // Gecko accepts a bare hex prefix only in a non-final component.
            [b'0', b'x' | b'X', digits @ ..] if !last || !digits.is_empty() => {
                parse_ipv4_digits::<16>(digits)?
            }
            [b'0', rest @ ..] => parse_ipv4_digits::<8>(rest)?,
            digits => parse_ipv4_digits::<10>(digits)?,
        };
        if last {
            // The final component fills all remaining octets.
            return (value <= (u32::MAX >> (24 - shift))).then_some(address | value);
        }
        if shift == 0 || value > 255 {
            return None;
        }
        address |= value << shift;
        shift -= 8;
    }
    None
}

#[no_mangle]
pub extern "C" fn rust_net_normalize_ipv4(host: &nsACString, output: &mut [u8; 15]) -> usize {
    use std::io::Write;

    let Some(address) = parse_ipv4_host(host) else {
        return 0;
    };
    let mut dest = &mut output[..];
    if write!(dest, "{}", Ipv4Addr::from(address)).is_err() {
        return 0;
    }
    15 - dest.len()
}

/// Implements the URL Standard's [ends in a number](https://url.spec.whatwg.org/#ends-in-a-number-checker)
/// check. A decimal label such as `09` selects IPv4 parsing even if parsing later fails.
#[no_mangle]
pub extern "C" fn rust_net_host_ends_in_number(host: &nsACString) -> bool {
    // Ignore exactly one trailing dot: "1." ends in a number, but "1.." does not.
    let host = host.strip_suffix(b".").unwrap_or(host);
    let last = host.rsplit(|&byte| byte == b'.').next().unwrap_or_default();
    match last {
        // The IPv4 number grammar accepts an empty sequence after the hex prefix.
        [b'0', b'x' | b'X', digits @ ..] => digits.iter().all(u8::is_ascii_hexdigit),
        digits => !digits.is_empty() && digits.iter().all(u8::is_ascii_digit),
    }
}

fn is_url_tab_or_newline(byte: u8) -> bool {
    matches!(byte, b'\r' | b'\n' | b'\t')
}

/// Append the normalized URL only if a backslash precedes the fragment.
#[no_mangle]
pub extern "C" fn rust_net_normalize_windows_file_url(
    url: &nsACString,
    result: &mut nsACString,
) -> bool {
    let Some(first) = url.iter().position(|&byte| matches!(byte, b'\\' | b'#')) else {
        return false;
    };
    if url[first] == b'#' {
        return false;
    }

    let offset = result.len() + first;
    result.append(url);
    for byte in &mut result.to_mut()[offset..] {
        match *byte {
            b'\\' => *byte = b'/',
            b'#' => break,
            _ => {}
        }
    }
    true
}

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

#[no_mangle]
pub extern "C" fn rust_net_next_url_param(
    query: &nsACString,
    offset: &mut u32,
    decode: bool,
    name: &mut nsACString,
    value: &mut nsACString,
    has_equals: &mut bool,
) -> bool {
    let remaining = &query[*offset as usize..];
    let Some(start) = remaining.iter().position(|&b| b != b'&') else {
        *offset = query.len() as u32;
        return false;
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
    let key = parts.next().unwrap();
    let val = parts.next();
    *has_equals = val.is_some();
    for (bytes, dest) in [(key, name), (val.unwrap_or_default(), value)] {
        if decode {
            dest.assign(bytes);
            rust_net_decode_url_param(dest, 0);
        } else {
            dest.assign(String::from_utf8_lossy(bytes).as_ref());
        }
    }
    true
}

fn trimmed_uri_range(input: &[u8]) -> std::ops::Range<usize> {
    let start = input.iter().position(|&b| b > b' ').unwrap_or(input.len());
    let end = input[start..]
        .iter()
        .rposition(|&b| b > b' ')
        .map_or(start, |i| start + i + 1);
    start..end
}

#[no_mangle]
pub extern "C" fn rust_net_trim_uri(input: &nsACString, length: &mut u32) -> u32 {
    let range = trimmed_uri_range(input);
    *length = range.len() as u32;
    range.start as u32
}

#[no_mangle]
pub extern "C" fn rust_net_filter_uri_string(input: &nsACString, result: &mut nsACString) {
    let trimmed = &input[trimmed_uri_range(input)];
    let Some(mut write) = trimmed.iter().position(|&b| is_url_tab_or_newline(b)) else {
        if trimmed.len() == input.len() {
            result.assign(input);
        } else {
            result.assign(trimmed);
        }
        return;
    };

    result.assign(trimmed);
    let bytes = result.to_mut();
    for read in write + 1..bytes.len() {
        let byte = bytes[read];
        if !is_url_tab_or_newline(byte) {
            bytes[write] = byte;
            write += 1;
        }
    }
    // The compacted prefix is initialized and fits in the original nsCString.
    unsafe { result.set_length(write as u32) };
}

// Return the original scheme bytes and the suffix after the colon. Leading C0
// and space are discarded; within the scheme only tab, CR and LF are ignored.
fn split_url_scheme(uri: &[u8]) -> Option<(&[u8], &[u8])> {
    let start = uri.iter().position(|&byte| byte > b' ')?;
    let uri = &uri[start..];
    if !uri.first()?.is_ascii_alphabetic() {
        return None;
    }
    let end = uri
        .iter()
        .position(|&byte| !is_valid_scheme_char(byte) && !is_url_tab_or_newline(byte))?;
    let (scheme, rest) = uri.split_at(end);
    Some((scheme, rest.strip_prefix(b":")?))
}

#[no_mangle]
pub extern "C" fn rust_net_is_absolute_url(uri: &nsACString) -> bool {
    // Only the authority form overrides a base URI in nsStandardURL::Init.
    let Some((_, rest)) = split_url_scheme(uri) else {
        return false;
    };
    let mut bytes = rest.iter().copied().filter(|&b| !is_url_tab_or_newline(b));
    bytes.next() == Some(b'/') && bytes.next() == Some(b'/')
}

#[no_mangle]
pub extern "C" fn rust_net_extract_scheme(uri: &nsACString, normalized: &mut nsACString) -> bool {
    let Some((scheme, _)) = split_url_scheme(uri) else {
        return false;
    };
    normalized.truncate();
    for part in scheme.split(|&byte| is_url_tab_or_newline(byte)) {
        normalized.append(part);
    }
    normalized.to_mut().make_ascii_lowercase();
    true
}

#[no_mangle]
pub extern "C" fn rust_net_is_valid_scheme(scheme: &nsACString) -> bool {
    if scheme.is_empty() {
        return false;
    }

    // first char must be alpha
    if !scheme[0].is_ascii_alphabetic() {
        return false;
    }

    scheme[1..]
        .iter()
        .all(|a_char| is_valid_scheme_char(*a_char))
}

fn is_valid_scheme_char(a_char: u8) -> bool {
    a_char.is_ascii_alphanumeric() || a_char == b'+' || a_char == b'.' || a_char == b'-'
}

pub type ParsingCallback = extern "C" fn(&ThinVec<nsCString>) -> bool;

#[no_mangle]
pub extern "C" fn rust_parse_etc_hosts(path: &nsACString, callback: ParsingCallback) {
    let path_str = path.to_utf8();
    let path = Path::new(&*path_str);

    // Try to open in a way that fails immediately if locked (on Windows).
    let file = match open_read_fast_fail(path) {
        Ok(f) => io::BufReader::new(f),
        Err(..) => return, // Not readable right now; bail out quietly like before.
    };

    let mut array = ThinVec::new();
    for line in file.lines() {
        // Invalid UTF-8 consumes the bad line, but other read errors may
        // repeat forever without making progress.
        let line = match line {
            Ok(l) => l,
            Err(e) if e.kind() == io::ErrorKind::InvalidData => continue,
            Err(..) => break,
        };

        let mut iter = line.split('#').next().unwrap().split_whitespace();
        iter.next(); // skip the IP

        array.extend(
            iter.filter(|host| {
                // Make sure it's a valid domain
                let invalid = [
                    '\0', '\t', '\n', '\r', ' ', '#', '%', '/', ':', '?', '@', '[', '\\', ']',
                ];
                host.parse::<Ipv4Addr>().is_err() && !host.contains(&invalid[..])
            })
            .map(nsCString::from),
        );

        // /etc/hosts files can be huge. To make sure we don't block shutdown
        // for every 100 domains that we parse we call the callback passing the
        // domains and see if we should keep parsing.
        if array.len() > 100 {
            let keep_going = callback(&array);
            array.clear();
            if !keep_going {
                break;
            }
        }
    }

    if !array.is_empty() {
        callback(&array);
    }
}
