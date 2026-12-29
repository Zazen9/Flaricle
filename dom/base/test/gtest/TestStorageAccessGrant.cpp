/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "gtest/gtest.h"
#include "mozilla/dom/StorageAccessGrant.h"
#include "prtime.h"

namespace mozilla::dom {

TEST(StorageAccessGrant, ExpiryAndReapproval)
{
  const int64_t now = PR_Now() / PR_USEC_PER_MSEC;
  RefPtr grant = new StorageAccessGrant(now - 1, nullptr);
  EXPECT_FALSE(grant->UpdateDeadline(now + 600000, nullptr));
  EXPECT_TRUE(grant->IsRevoked());

  RefPtr writer = TimedStoragePermissionWriter::Create(now + 600000);
  ASSERT_TRUE(writer);
  RefPtr reader = TimedStoragePermissionReader::Map(writer->CloneHandle());
  ASSERT_TRUE(reader);
  RefPtr current = new StorageAccessGrant(now + 600000, reader);
  EXPECT_TRUE(current->UpdateDeadline(now + 300000, reader));
  EXPECT_FALSE(current->IsRevoked());
  EXPECT_EQ(StorageAccessGrant::GenerationOf(current), writer->Generation());
  EXPECT_EQ(StorageAccessGrant::GenerationOf(nullptr), 0u);
  RefPtr replacement = TimedStoragePermissionWriter::Create(now + 600000);
  ASSERT_TRUE(replacement);
  RefPtr next = TimedStoragePermissionReader::Map(replacement->CloneHandle());
  ASSERT_TRUE(next);
  EXPECT_FALSE(current->UpdateDeadline(now + 600000, next));
  writer->Revoke();
  EXPECT_FALSE(current->UpdateDeadline(now + 600000, reader));
  EXPECT_TRUE(current->IsRevoked());
  RefPtr renewed = new StorageAccessGrant(now + 600000, next);
  EXPECT_FALSE(renewed->IsRevoked());
  renewed->Revoke();
  EXPECT_FALSE(renewed->UpdateDeadline(now + 600000, next));
}

}  // namespace mozilla::dom
