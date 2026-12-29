/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "V4L2Report.h"
#include "gtest/gtest.h"
#include "nsString.h"

namespace mozilla::widget {

TEST(V4L2Report, DeviceCapabilities)
{
  const struct {
    const char* data;
    size_t devices;
    uint32_t expected;
  } reports[] = {
      {"", 1, 0},
      {"ERROR\nNot a decoder\n", 1, 0},
      {"V4L2_SUPPORTED\nTRUE\nV4L2_CAPTURE_FMTS\n NV12\nV4L2_OUTPUT_FMTS\n "
       "H264\nWARNING\nDevice failed\n",
       1, 0},
      {"V4L2_SUPPORTED\nTRUE\nV4L2_OUTPUT_FMTS\n VP80\nV4L2_CAPTURE_FMTS\n", 1,
       0},
      {"V4L2_CAPTURE_FMTS\n NV12\nV4L2_OUTPUT_FMTS\n "
       "H264\nV4L2_SUPPORTED\nFALSE\n",
       1, 0},
      {"V4L2_CAPTURE_FMTS\n YUYV\nV4L2_OUTPUT_FMTS\n "
       "VP90\nV4L2_SUPPORTED\nTRUE\n",
       1, 0},
      {"V4L2_CAPTURE_FMTS\n NV12\nV4L2_OUTPUT_FMTS\n H264X "
       "XVP80\nV4L2_SUPPORTED\nTRUE\n",
       1, 0},
      {"V4L2_CAPTURE_FMTS\n\n NV12\nV4L2_OUTPUT_FMTS\n H264  H264 VP80 VP90 "
       "AV01 HEVC\nV4L2_SUPPORTED\nTRUE\n",
       1,
       CODEC_HW_DEC_H264 | CODEC_HW_DEC_VP8 | CODEC_HW_DEC_VP9 |
           CODEC_HW_DEC_AV1 | CODEC_HW_DEC_HEVC},
      {"V4L2_CAPTURE_FMTS\n YV12\nV4L2_SUPPORTED\nTRUE\nV4L2_END_DEVICE\n"
       "V4L2_OUTPUT_FMTS\n H264\nV4L2_SUPPORTED\nTRUE\nV4L2_END_DEVICE\n",
       2, 0},
      {"ERROR\nNot a decoder\nV4L2_END_DEVICE\n"
       "V4L2_CAPTURE_FMTS\n YV12\nV4L2_OUTPUT_FMTS\n "
       "VP90\nV4L2_SUPPORTED\nTRUE\nV4L2_END_DEVICE\n"
       "V4L2_CAPTURE_FMTS\n NV12\nV4L2_OUTPUT_FMTS\n "
       "HEVC\nV4L2_SUPPORTED\nTRUE\nV4L2_END_DEVICE\n",
       3, CODEC_HW_DEC_VP9 | CODEC_HW_DEC_HEVC},
  };

  for (const auto& report : reports) {
    SCOPED_TRACE(report.data);
    for (bool useRust : {false, true}) {
      nsCString data(report.data);
      auto codecs =
          ParseV4L2Report(data.BeginWriting(), report.devices, useRust);
      ASSERT_TRUE(codecs.isSome());
      EXPECT_EQ(*codecs, report.expected);
    }
  }
}

TEST(V4L2Report, InvalidFraming)
{
  for (bool useRust : {false, true}) {
    EXPECT_TRUE(ParseV4L2Report(nullptr, 1, useRust).isNothing());
    for (const char* report :
         {"", "ERROR\nmissing\n", "ERROR\nmissing\nV4L2_END_DEVICE\n",
          "ERROR\none\nV4L2_END_DEVICE\nERROR\ntwo\nV4L2_END_DEVICE\nextra"}) {
      nsCString data(report);
      EXPECT_TRUE(ParseV4L2Report(data.BeginWriting(), 2, useRust).isNothing());
    }
  }
}

}  // namespace mozilla::widget
