/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// HttpLog.h should generally be included first
#include "nsHttpChunkedDecoder.h"

#include "HttpLog.h"

namespace mozilla {
namespace net {

//-----------------------------------------------------------------------------
// nsHttpChunkedDecoder <public>
//-----------------------------------------------------------------------------

nsresult nsHttpChunkedDecoder::HandleChunkedContent(
    char* buf, uint32_t count, uint32_t* contentRead,
    uint32_t* contentRemaining) {
  LOG(("nsHttpChunkedDecoder::HandleChunkedContent [count=%u]\n", count));

  // from RFC 9112 section 7.1, the chunked transfer coding is defined as:
  //
  //   chunked-body   = *chunk
  //                    last-chunk
  //                    trailer-section
  //                    CRLF
  //
  //   chunk          = chunk-size [ chunk-ext ] CRLF
  //                    chunk-data CRLF
  //   chunk-size     = 1*HEXDIG
  //   last-chunk     = 1*("0") [ chunk-ext ] CRLF
  //
  //   chunk-data     = 1*OCTET ; a sequence of chunk-size octets
  //
  //   chunk-ext      = *( BWS ";" BWS chunk-ext-name
  //                       [ BWS "=" BWS chunk-ext-val ] )
  //   chunk-ext-name = token
  //   chunk-ext-val  = token / quoted-string
  //
  //   trailer-section = *( field-line CRLF )
  //
  // The chunk-size field is a string of hex digits indicating the size of the
  // chunk-data in octets. The chunked transfer coding is complete when a chunk
  // with a chunk-size of zero is received, possibly followed by a trailer
  // section, and finally terminated by an empty line.

  auto storeTrailer = [](void* context, const uint8_t* bytes, uint32_t length) {
    auto& trailers = *static_cast<UniquePtr<nsHttpHeaderArray>*>(context);
    nsDependentCSubstring line(reinterpret_cast<const char*>(bytes), length);
    if (LOG_ENABLED()) {
      nsAutoCString sanitized;
      LOG(("got trailer: %s\n",
           PromiseFlatCString(SanitizeHeaderLineForLog(line, sanitized))
               .get()));
    }
    // allocate a header array for the trailers on demand
    if (!trailers) {
      trailers = std::make_unique<nsHttpHeaderArray>();
    }

    nsHttpAtom hdr;
    nsAutoCString headerNameOriginal;
    nsAutoCString val;
    if (NS_SUCCEEDED(trailers->ParseHeaderLine(line, &hdr, &headerNameOriginal,
                                              &val))) {
      if (hdr == nsHttp::Server_Timing) {
        (void)trailers->SetHeaderFromNet(hdr, headerNameOriginal, val, true);
      }
    }
  };
  if (!rust_net_decode_chunks(&mState, &mLineBuf, mRequireCRLF,
                              reinterpret_cast<uint8_t*>(buf), count,
                              contentRead, contentRemaining, kMaxLineLength,
                              &mTrailers, storeTrailer)) {
    LOG(("invalid chunk framing line; rejecting\n"));
    return NS_ERROR_UNEXPECTED;
  }
  return NS_OK;
}

}  // namespace net
}  // namespace mozilla
