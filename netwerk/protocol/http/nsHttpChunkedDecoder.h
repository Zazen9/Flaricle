/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef nsHttpChunkedDecoder_h_
#define nsHttpChunkedDecoder_h_

#include "mozilla/net/rust_helper.h"
#include "nsError.h"
#include "nsHttpHeaderArray.h"
#include "nsString.h"

namespace mozilla {
namespace net {

class nsHttpChunkedDecoder {
 public:
  // Longest accepted chunk-size or trailer line, counting every byte before
  // the LF.
  static constexpr uint32_t kMaxLineLength = 16 * 1024;

  // aRequireCRLF: reject chunked lines that are not terminated by CRLF.
  explicit nsHttpChunkedDecoder(bool aRequireCRLF)
      : mRequireCRLF(aRequireCRLF) {}
  ~nsHttpChunkedDecoder() = default;

  bool ReachedEOF() { return mState.phase == HttpChunkPhase::Finished; }

  // called by the transaction to handle chunked content.
  [[nodiscard]] nsresult HandleChunkedContent(char* buf, uint32_t count,
                                              uint32_t* contentRead,
                                              uint32_t* contentRemaining);

  nsHttpHeaderArray* Trailers() { return mTrailers.get(); }

  UniquePtr<nsHttpHeaderArray> TakeTrailers() { return std::move(mTrailers); }

  // How mush data is still missing(needs to arrive) from the current chunk.
  uint32_t GetChunkRemaining() { return mState.remaining; }

 private:
  UniquePtr<nsHttpHeaderArray> mTrailers;
  HttpChunkState mState{HttpChunkPhase::Size, 0};
  nsCString mLineBuf;  // may hold a partial line
  const bool mRequireCRLF;
};

}  // namespace net
}  // namespace mozilla

#endif
