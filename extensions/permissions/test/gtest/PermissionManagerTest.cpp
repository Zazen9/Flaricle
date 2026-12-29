/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "nsNetUtil.h"
#include "prtime.h"
#include "mozilla/BasePrincipal.h"
#include "mozilla/OriginAttributes.h"
#include "mozilla/PermissionManager.h"
#include "mozilla/RefPtr.h"
#include "mozilla/gtest/MozAssertions.h"
#include "gtest/gtest.h"
#include "gtest/MozGTestBench.h"

using namespace mozilla;

class PermissionManagerTester : public ::testing::Test {
 protected:
  PermissionManagerTester()
      : mNonExistentType("permissionTypeThatIsGuaranteedToNeverExist"_ns) {}
  void SetUp() override {
    mPermissionManager = PermissionManager::GetInstance();
    nsCOMPtr<nsIURI> uri;
    nsresult rv =
        NS_NewURI(getter_AddRefs(uri),
                  "https://test.origin.with.subdomains.example.com"_ns);
    MOZ_RELEASE_ASSERT(NS_SUCCEEDED(rv));
    mPrincipal =
        mozilla::BasePrincipal::CreateContentPrincipal(uri, OriginAttributes());
  }

  void TearDown() override {
    mPermissionManager = nullptr;
    mPrincipal = nullptr;
  }

  static const unsigned kNumIterations = 100000;

  nsLiteralCString mNonExistentType;
  RefPtr<PermissionManager> mPermissionManager;
  nsCOMPtr<nsIPrincipal> mPrincipal;
};

MOZ_GTEST_BENCH_F(PermissionManagerTester,
                  TestNonExistentPermissionFromPrincipal, [this] {
                    for (unsigned i = 0; i < kNumIterations; ++i) {
                      uint32_t result = 0;
                      (void)mPermissionManager->TestPermissionFromPrincipal(
                          mPrincipal, mNonExistentType, &result);
                    }
                  });

TEST_F(PermissionManagerTester, IdentityRequestRemovesOnlyItsOwnGrant) {
  const auto type = "3rdPartyFrameStorage^https://provider.example"_ns;
  const int64_t deadline = PR_Now() / PR_USEC_PER_MSEC + 60000;
  auto capability = [&] {
    uint32_t value = nsIPermissionManager::UNKNOWN_ACTION;
    EXPECT_NS_SUCCEEDED(mPermissionManager->TestExactPermissionFromPrincipal(
        mPrincipal, type, &value));
    return value;
  };

  ASSERT_NS_SUCCEEDED(mPermissionManager->AddStorageGrantForIdentityRequest(
      mPrincipal, type, deadline, 1));
  mPermissionManager->RemoveGrantForIdentityRequest(mPrincipal, type, 2);
  EXPECT_EQ(capability(), nsIPermissionManager::ALLOW_ACTION);
  mPermissionManager->RemoveGrantForIdentityRequest(mPrincipal, type, 1);
  EXPECT_EQ(capability(), nsIPermissionManager::UNKNOWN_ACTION);

  ASSERT_NS_SUCCEEDED(mPermissionManager->AddStorageGrantForIdentityRequest(
      mPrincipal, type, deadline, 2));
  mPermissionManager->RemoveGrantForIdentityRequest(mPrincipal, type, 1);
  EXPECT_EQ(capability(), nsIPermissionManager::ALLOW_ACTION);
  mPermissionManager->RemoveGrantForIdentityRequest(mPrincipal, type, 2);
  EXPECT_EQ(capability(), nsIPermissionManager::UNKNOWN_ACTION);
}
