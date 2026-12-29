/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_StorageAccessGrant_h
#define mozilla_dom_StorageAccessGrant_h

#include "mozilla/TimedStoragePermission.h"
#include "nsISupportsImpl.h"
#include "nsTArray.h"

namespace mozilla::dom {
class IDBDatabase;

// Used only on the owning window or worker thread.
class StorageAccessGrant final {
 public:
  NS_INLINE_DECL_REFCOUNTING(StorageAccessGrant)
  StorageAccessGrant(int64_t aDeadline, TimedStoragePermissionReader* aGrant)
      : mDeadline(aDeadline), mTimedDocumentGrant(aGrant) {}
  bool IsRevoked() const;
  static uint64_t GenerationOf(const StorageAccessGrant* aGrant) {
    return aGrant && aGrant->mTimedDocumentGrant
               ? aGrant->mTimedDocumentGrant->Generation()
               : 0;
  }
  [[nodiscard]] bool UpdateDeadline(int64_t aDeadline,
                                    TimedStoragePermissionReader* aGrant);
  void Revoke();
  void Register(IDBDatabase* aDatabase) { mDatabases.AppendElement(aDatabase); }
  void Unregister(IDBDatabase* aDatabase) {
    mDatabases.RemoveElement(aDatabase);
  }

 private:
  ~StorageAccessGrant() = default;
  nsTArray<IDBDatabase*> mDatabases;
  int64_t mDeadline;
  RefPtr<TimedStoragePermissionReader> mTimedDocumentGrant;
  bool mRevoked = false;
};
}  // namespace mozilla::dom
#endif
