/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef CacheControlParser_h_
#define CacheControlParser_h_

#include "mozilla/net/rust_helper.h"

namespace mozilla {
namespace net {

class CacheControlParser final {
 public:
  explicit CacheControlParser(nsACString const& header);

  [[nodiscard]] bool MaxAge(uint32_t* seconds);
  [[nodiscard]] bool MaxStale(uint32_t* seconds);
  [[nodiscard]] bool MinFresh(uint32_t* seconds);
  [[nodiscard]] bool StaleWhileRevalidate(uint32_t* seconds);
  CacheDisposition RequestDisposition(uint32_t age, uint32_t freshness,
                                      uint32_t now, uint32_t expiration) const;
  bool NoCache();
  bool NoStore();
  bool Public();
  bool Private();
  bool Immutable();

 private:
  CacheDirectives mDirectives;
};

}  // namespace net
}  // namespace mozilla

#endif
