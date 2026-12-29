/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/TimedStoragePermission.h"

#include <new>

#include "mozilla/DataMutex.h"
#include "nsTHashMap.h"
#include "prtime.h"

namespace mozilla {
namespace {

struct ActiveStorageGrants {
  uint64_t mLastGeneration = 0;
  nsTHashMap<nsUint64HashKey, int64_t> mDeadlines;
};

StaticDataMutex<ActiveStorageGrants>& StorageGrants() {
  static StaticDataMutex<ActiveStorageGrants> grants("ActiveStorageGrants");
  return grants;
}

}  // namespace

already_AddRefed<TimedStoragePermissionWriter>
TimedStoragePermissionWriter::Create(int64_t aDeadline) {
  auto handle = mozilla::ipc::shared_memory::CreateFreezable(
      sizeof(TimedStoragePermissionState));
  if (!handle) {
    return nullptr;
  }
  auto mapping = std::move(handle).Map();
  if (!mapping) {
    return nullptr;
  }
  auto [reader, writer] = std::move(mapping).FreezeWithMutableMapping();
  if (!reader || !writer) {
    return nullptr;
  }
  {
    auto grants = StorageGrants().Lock();
    const uint64_t generation = ++grants->mLastGeneration;
    new (writer.DataAs<TimedStoragePermissionState>())
        TimedStoragePermissionState{generation};
    grants->mDeadlines.InsertOrUpdate(generation, aDeadline);
  }
  RefPtr result =
      new TimedStoragePermissionWriter(std::move(reader), std::move(writer));
  return result.forget();
}

void TimedStoragePermissionWriter::Revoke() {
  auto grants = StorageGrants().Lock();
  auto* state = mWriter.DataAs<TimedStoragePermissionState>();
  if (state->mActive.exchange(0)) {
    grants->mDeadlines.Remove(state->mGeneration);
  }
}

bool TimedStoragePermissionWriter::IsRevoked(uint64_t aGeneration) {
  if (!aGeneration) {
    return false;
  }
  auto grants = StorageGrants().Lock();
  auto deadline = grants->mDeadlines.Lookup(aGeneration);
  return !deadline || deadline.Data() <= PR_Now() / PR_USEC_PER_MSEC;
}

}  // namespace mozilla
