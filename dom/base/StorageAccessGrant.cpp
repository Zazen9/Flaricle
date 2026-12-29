/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/dom/StorageAccessGrant.h"

#include "mozilla/dom/IDBDatabase.h"
#include "prtime.h"

namespace mozilla::dom {

bool StorageAccessGrant::IsRevoked() const {
  return mRevoked ||
         (mTimedDocumentGrant && !mTimedDocumentGrant->IsActive()) ||
         (mDeadline && mDeadline <= PR_Now() / PR_USEC_PER_MSEC);
}

bool StorageAccessGrant::UpdateDeadline(int64_t aDeadline,
                                        TimedStoragePermissionReader* aGrant) {
  if (mTimedDocumentGrant != aGrant || IsRevoked()) {
    return false;
  }
  mDeadline = aDeadline;
  return true;
}

void StorageAccessGrant::Revoke() {
  mRevoked = true;
  nsTArray<RefPtr<IDBDatabase>> databases;
  for (auto* database : mDatabases) {
    databases.AppendElement(database);
  }
  for (const auto& database : databases) {
    database->AbortTransactions(false);
    database->Close();
  }
}

}  // namespace mozilla::dom
