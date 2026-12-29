/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "gtest/gtest.h"
#include "mozilla/TimedStoragePermission.h"
#include "prtime.h"

namespace mozilla {

TEST(TimedStoragePermission, RevokeDuringHandoff)
{
  const int64_t deadline = PR_Now() / PR_USEC_PER_MSEC + 600000;
  RefPtr writer = TimedStoragePermissionWriter::Create(deadline);
  ASSERT_TRUE(writer);
  auto inTransit = writer->CloneHandle();
  ASSERT_TRUE(inTransit);
  RefPtr existing = TimedStoragePermissionReader::Map(inTransit);
  ASSERT_TRUE(existing);
  ASSERT_TRUE(existing->IsActive());
  const auto generation = existing->Generation();
  EXPECT_NE(generation, 0u);
  EXPECT_EQ(generation, writer->Generation());
  EXPECT_FALSE(TimedStoragePermissionWriter::IsRevoked(generation));

  writer->Revoke();
  writer->Revoke();
  EXPECT_TRUE(TimedStoragePermissionWriter::IsRevoked(generation));
  RefPtr replacement = TimedStoragePermissionWriter::Create(deadline);
  ASSERT_TRUE(replacement);
  RefPtr current =
      TimedStoragePermissionReader::Map(replacement->CloneHandle());
  ASSERT_TRUE(current);
  RefPtr arriving = TimedStoragePermissionReader::Map(inTransit);
  ASSERT_TRUE(arriving);
  EXPECT_FALSE(existing->IsActive());
  EXPECT_FALSE(arriving->IsActive());
  EXPECT_TRUE(current->IsActive());
  EXPECT_NE(current->Generation(), generation);
  EXPECT_EQ(arriving->Generation(), generation);
  EXPECT_TRUE(TimedStoragePermissionWriter::IsRevoked(generation));
  EXPECT_FALSE(TimedStoragePermissionWriter::IsRevoked(current->Generation()));
  replacement = nullptr;
  EXPECT_FALSE(current->IsActive());
  EXPECT_TRUE(TimedStoragePermissionWriter::IsRevoked(current->Generation()));
}

TEST(TimedStoragePermission, BackendDeadline)
{
  RefPtr expired =
      TimedStoragePermissionWriter::Create(PR_Now() / PR_USEC_PER_MSEC);
  ASSERT_TRUE(expired);
  EXPECT_TRUE(TimedStoragePermissionWriter::IsRevoked(expired->Generation()));
  EXPECT_FALSE(TimedStoragePermissionWriter::IsRevoked(0));
}

}  // namespace mozilla
