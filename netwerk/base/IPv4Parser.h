/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_net_IPv4Parser_h
#define mozilla_net_IPv4Parser_h

#include "nsString.h"

namespace mozilla::net::IPv4Parser {

bool EndsInANumber(const nsCString& input);
nsresult NormalizeIPv4(const nsACString& host, nsCString& result);

}  // namespace mozilla::net::IPv4Parser

#endif  // mozilla_net_IPv4Parser_h
