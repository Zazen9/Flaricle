/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "TemporaryAccessGrantObserver.h"

#include "mozilla/AppShutdown.h"
#include "mozilla/ClearOnShutdown.h"
#include "mozilla/PermissionManager.h"
#include "mozilla/Services.h"
#include "nsIPermission.h"
#include "nsITimer.h"
#include "prtime.h"

#include <algorithm>
#include "nsTHashtable.h"
#include "nsXULAppAPI.h"

using namespace mozilla;

StaticAutoPtr<TemporaryAccessGrantObserver::ObserversTable>
    TemporaryAccessGrantObserver::sObservers;

TemporaryAccessGrantObserver::TemporaryAccessGrantObserver(
    PermissionManager* aPM, nsIPrincipal* aPrincipal, const nsACString& aType,
    bool aTimedSession)
    : mTimedSession(aTimedSession),
      mPM(aPM),
      mPrincipal(aPrincipal),
      mType(aType) {
  MOZ_ASSERT(XRE_IsParentProcess(),
             "Enforcing temporary access grant lifetimes can only be done in "
             "the parent process");
}

NS_IMPL_ISUPPORTS(TemporaryAccessGrantObserver, nsIObserver, nsINamed)

// static
nsresult TemporaryAccessGrantObserver::Create(PermissionManager* aPM,
                                              nsIPrincipal* aPrincipal,
                                              const nsACString& aType,
                                              int64_t aDeadline) {
  MOZ_ASSERT(XRE_IsParentProcess());
  MOZ_ASSERT(NS_IsMainThread());

  if (!sObservers) {
    // Prevent us from resurrection during shutdown. Note that ClearOnShutdown
    // would kill us right away in this case, but we want to return with no-op.
    if (AppShutdown::IsInOrBeyond(ShutdownPhase::XPCOMWillShutdown)) {
      return NS_ERROR_ABORT;
    }
    sObservers = new ObserversTable();
    // PermissionManager shuts down in this phase, so we should avoid to keep
    // references to it for longer. Clearing will cancel all outstanding timers
    // and clear the table. This is safe as the timers have been created from
    // and target to the main thread (so we do not need an explicit Cancel).
    ClearOnShutdown(&sObservers, ShutdownPhase::XPCOMWillShutdown);
  }
  auto key =
      std::make_pair(nsCOMPtr<nsIPrincipal>(aPrincipal), nsCString(aType));
  if (!aDeadline && sObservers->Contains(key)) {
    return NS_OK;
  }

  uint32_t delay = 24 * 60 * 60 * 1000;
  if (aDeadline) {
    delay = std::clamp<int64_t>(aDeadline - PR_Now() / PR_USEC_PER_MSEC, 0,
                                UINT32_MAX);
  }
  nsCOMPtr<nsITimer> timer;
  RefPtr<TemporaryAccessGrantObserver> observer =
      new TemporaryAccessGrantObserver(aPM, aPrincipal, aType, !!aDeadline);
  nsresult rv = NS_NewTimerWithObserver(getter_AddRefs(timer), observer, delay,
                                        nsITimer::TYPE_ONE_SHOT);
  NS_ENSURE_SUCCESS(rv, rv);
  sObservers->InsertOrUpdate(key, std::move(timer));
  return NS_OK;
}

NS_IMETHODIMP
TemporaryAccessGrantObserver::Observe(nsISupports* aSubject, const char* aTopic,
                                      const char16_t* aData) {
  if (strcmp(aTopic, NS_TIMER_CALLBACK_TOPIC) || !sObservers) {
    return NS_OK;
  }

  auto key = std::make_pair(mPrincipal, mType);
  nsCOMPtr<nsITimer> timer = do_QueryInterface(aSubject);
  if (!timer || sObservers->Get(key) != timer.get()) {
    return NS_OK;
  }
  sObservers->Remove(key);
  if (!mTimedSession) {
    return mPM->RemoveFromPrincipal(mPrincipal, mType);
  }

  // An exact lookup removes an expired grant and notifies its live windows.
  // If the clock moved backwards or another grant replaced it, honor its
  // deadline.
  nsCOMPtr<nsIPermission> permission;
  nsresult rv = mPM->GetPermissionObject(mPrincipal, mType, true,
                                         getter_AddRefs(permission));
  if (NS_FAILED(rv) || !permission) {
    return rv;
  }
  uint32_t expireType;
  int64_t deadline;
  if (NS_SUCCEEDED(permission->GetExpireType(&expireType)) &&
      expireType == nsIPermissionManager::EXPIRE_SESSION &&
      NS_SUCCEEDED(permission->GetExpireTime(&deadline)) && deadline) {
    rv = Create(mPM, mPrincipal, mType, deadline);
    if (NS_FAILED(rv)) {
      return mPM->RemoveFromPrincipal(mPrincipal, mType);
    }
  }
  return NS_OK;
}

NS_IMETHODIMP
TemporaryAccessGrantObserver::GetName(nsACString& aName) {
  aName.AssignLiteral("TemporaryAccessGrantObserver");
  return NS_OK;
}
