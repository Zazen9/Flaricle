/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "CacheControlParser.h"

namespace mozilla {
namespace net {

CacheControlParser::CacheControlParser(nsACString const& aHeader)
    : mDirectives(rust_net_parse_cache_control(&aHeader)) {}

bool CacheControlParser::MaxAge(uint32_t* seconds) {
  *seconds = mDirectives.max_age.value;
  return mDirectives.max_age.present;
}

bool CacheControlParser::MaxStale(uint32_t* seconds) {
  *seconds = mDirectives.max_stale.value;
  return mDirectives.max_stale.present;
}

bool CacheControlParser::MinFresh(uint32_t* seconds) {
  *seconds = mDirectives.min_fresh.value;
  return mDirectives.min_fresh.present;
}

bool CacheControlParser::StaleWhileRevalidate(uint32_t* seconds) {
  *seconds = mDirectives.stale_while_revalidate.value;
  return mDirectives.stale_while_revalidate.present;
}

CacheDisposition CacheControlParser::RequestDisposition(
    uint32_t age, uint32_t freshness, uint32_t now, uint32_t expiration) const {
  return rust_net_request_cache_disposition(&mDirectives, age, freshness, now,
                                            expiration);
}

bool CacheControlParser::NoCache() { return mDirectives.no_cache; }

bool CacheControlParser::NoStore() { return mDirectives.no_store; }

bool CacheControlParser::Public() { return mDirectives.public_cache; }

bool CacheControlParser::Private() { return mDirectives.private_cache; }

bool CacheControlParser::Immutable() { return mDirectives.immutable; }

}  // namespace net
}  // namespace mozilla
