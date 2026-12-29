/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_TimedStoragePermission_h
#define mozilla_TimedStoragePermission_h

#include "mozilla/Atomics.h"
#include "mozilla/RefPtr.h"
#include "mozilla/ipc/SharedMemoryMapping.h"
#include "nsISupportsImpl.h"

namespace mozilla {

struct TimedStoragePermissionState {
  uint64_t mGeneration;
  Atomic<uint32_t> mActive{1};
};

class TimedStoragePermissionWriter final {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(TimedStoragePermissionWriter)

  static already_AddRefed<TimedStoragePermissionWriter> Create(
      int64_t aDeadline);

  // A generation can cancel a queued write. It never authorizes storage access.
  static bool IsRevoked(uint64_t aGeneration);

  mozilla::ipc::ReadOnlySharedMemoryHandle CloneHandle() const {
    return mReader.Clone();
  }

  uint64_t Generation() const {
    return mWriter.DataAs<TimedStoragePermissionState>()->mGeneration;
  }
  void Revoke();

 private:
  TimedStoragePermissionWriter(
      mozilla::ipc::ReadOnlySharedMemoryHandle&& aReader,
      mozilla::ipc::SharedMemoryMapping&& aWriter)
      : mReader(std::move(aReader)), mWriter(std::move(aWriter)) {}
  ~TimedStoragePermissionWriter() { Revoke(); }

  mozilla::ipc::ReadOnlySharedMemoryHandle mReader;
  mozilla::ipc::SharedMemoryMapping mWriter;
};

class TimedStoragePermissionReader final {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(TimedStoragePermissionReader)

  static already_AddRefed<TimedStoragePermissionReader> Map(
      const mozilla::ipc::ReadOnlySharedMemoryHandle& aHandle) {
    if (!aHandle || aHandle.Size() != sizeof(TimedStoragePermissionState)) {
      return nullptr;
    }
    auto mapping = aHandle.Map();
    if (!mapping) {
      return nullptr;
    }
    RefPtr result = new TimedStoragePermissionReader(std::move(mapping));
    return result.forget();
  }

  bool IsActive() const {
    return mMapping.DataAs<TimedStoragePermissionState>()->mActive == 1;
  }
  uint64_t Generation() const {
    return mMapping.DataAs<TimedStoragePermissionState>()->mGeneration;
  }

 private:
  explicit TimedStoragePermissionReader(
      mozilla::ipc::ReadOnlySharedMemoryMapping&& aMapping)
      : mMapping(std::move(aMapping)) {}
  ~TimedStoragePermissionReader() = default;

  mozilla::ipc::ReadOnlySharedMemoryMapping mMapping;
};

}  // namespace mozilla

#endif
