/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_widget_V4L2Report_h
#define mozilla_widget_V4L2Report_h

#include <stddef.h>
#include <stdint.h>

#include "mozilla/Maybe.h"

namespace mozilla::widget {

constexpr uint32_t CODEC_HW_DEC_H264 = 1 << 4;
constexpr uint32_t CODEC_HW_DEC_VP8 = 1 << 6;
constexpr uint32_t CODEC_HW_DEC_VP9 = 1 << 8;
constexpr uint32_t CODEC_HW_DEC_AV1 = 1 << 10;
constexpr uint32_t CODEC_HW_DEC_HEVC = 1 << 12;

Maybe<uint32_t> ParseV4L2Report(char* aData, size_t aDevices, bool aUseRust);

}  // namespace mozilla::widget

#endif
