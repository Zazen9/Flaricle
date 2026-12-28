/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "IPv4Parser.h"

#include "mozilla/net/rust_helper.h"

namespace mozilla::net::IPv4Parser {

bool EndsInANumber(const nsCString& input) {
  return rust_net_host_ends_in_number(&input);
}

// IPv4 parser spec: https://url.spec.whatwg.org/#concept-ipv4-parser
nsresult NormalizeIPv4(const nsACString& host, nsCString& result) {
  uint8_t bytes[15] = {};
  size_t length = rust_net_normalize_ipv4(&host, &bytes);
  if (!length) {
    return NS_ERROR_FAILURE;
  }
  result.Assign(reinterpret_cast<const char*>(bytes), length);
  return NS_OK;
}

}  // namespace mozilla::net::IPv4Parser
