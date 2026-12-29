/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "IdentityCredentialRequestManager.h"
#include "mozilla/ClearOnShutdown.h"
#include "mozilla/BasePrincipal.h"
#include "nsContentUtils.h"

namespace mozilla {

NS_IMPL_ISUPPORTS0(IdentityCredentialRequestManager);

StaticRefPtr<IdentityCredentialRequestManager>
    IdentityCredentialRequestManager::sSingleton;

// static
IdentityCredentialRequestManager*
IdentityCredentialRequestManager::GetInstance() {
  if (!sSingleton) {
    sSingleton = new IdentityCredentialRequestManager();
    ClearOnShutdown(&sSingleton);
  }
  return sSingleton;
}

RefPtr<MozPromise<std::tuple<nsCString, Maybe<nsCString>>, nsresult, true>>
IdentityCredentialRequestManager::GetTokenFromPopup(
    dom::WebIdentityParent* aRelyingPartyWindow, nsIURI* aURLToOpen) {
  MOZ_ASSERT(aRelyingPartyWindow);
  MOZ_ASSERT(aURLToOpen);

  // Create the promise that will be resolved *after* the child process opens
  // the window
  RefPtr<MozPromise<std::tuple<nsCString, Maybe<nsCString>>, nsresult,
                    true>::Private>
      result = new MozPromise<std::tuple<nsCString, Maybe<nsCString>>, nsresult,
                              true>::Private(__func__);
  NotNull<nsIURI*> uri = WrapNotNull(aURLToOpen);
  RefPtr<IdentityCredentialRequestManager> self = this;

  // Tell the RP child to open an IDP popup.
  // It will either resolve with a failing nsresult or the popup BC.
  RefPtr<dom::WebIdentityParent> requester = aRelyingPartyWindow;
  const uint64_t id = requester->RequestId();
  RefPtr<dom::CanonicalBrowsingContext> opener =
      requester->MaybeBrowsingContext();
  if (!opener || !id) {
    result->Reject(NS_ERROR_DOM_ABORT_ERR, __func__);
    return result.forget();
  }
  RefPtr<BasePrincipal> provider = BasePrincipal::CreateContentPrincipal(
      aURLToOpen, opener->OriginAttributesRef());
  aRelyingPartyWindow->SendOpenContinuationWindow(
      requester->RequestGeneration(), uri,
      [result, self, requester, id, opener,
       provider](const dom::OpenContinuationWindowResponse& response) {
        if (!requester->IsCurrentRequest(id)) {
          result->Reject(NS_ERROR_DOM_ABORT_ERR, __func__);
          return;
        }
        // If it failed, reject now, rejecting the RP child's initial call.
        if (response.type() == dom::OpenContinuationWindowResponse::Tnsresult) {
          result->Reject(response.get_nsresult(), __func__);
          return;
        }
        // If we have a BC, a popup opened.
        if (response.type() == dom::OpenContinuationWindowResponse::
                                   TMaybeDiscardedBrowsingContext) {
          const dom::MaybeDiscardedBrowsingContext& bc =
              response.get_MaybeDiscardedBrowsingContext();
          if (bc.IsNullOrDiscarded()) {
            result->Reject(NS_ERROR_DOM_NETWORK_ERR, __func__);
            return;
          }
          auto* popup = bc.get_canonical();
          RefPtr<dom::BrowsingContext> actualOpener = popup->GetOpener();
          if (!popup->IsTopContent() || actualOpener != opener || !provider ||
              self->mPendingTokenRequests.Contains(popup->BrowserId())) {
            result->Reject(NS_ERROR_DOM_NOT_ALLOWED_ERR, __func__);
            return;
          }
          self->mPendingTokenRequests.InsertOrUpdate(
              popup->BrowserId(),
              PendingPopup{id, requester,
                           nsCOMPtr<nsIPrincipal>(provider.get()), result});
        }
      },
      [result](const ipc::ResponseRejectReason& rejection) {
        result->Reject(NS_ERROR_DOM_NETWORK_ERR, __func__);
      });
  return result.forget();
}

nsresult IdentityCredentialRequestManager::MaybeResolvePopup(
    dom::WebIdentityParent* aPopupWindow, const nsCString& aToken,
    const dom::IdentityResolveOptions& aOptions) {
  auto browserId = MatchingPopup(aPopupWindow);
  if (!browserId) {
    return NS_ERROR_DOM_NOT_ALLOWED_ERR;
  }
  auto pending = mPendingTokenRequests.Extract(*browserId);
  // Convert the Optional to a Maybe and send a successful response to the RP
  // window that opened this popup.
  Maybe<nsCString> overrideAccountId = Nothing();
  if (aOptions.mAccountId.WasPassed()) {
    overrideAccountId = Some(aOptions.mAccountId.Value());
  }
  pending->mResult->Resolve(std::make_tuple(aToken, overrideAccountId),
                            __func__);
  return NS_OK;
}

bool IdentityCredentialRequestManager::IsActivePopup(
    dom::WebIdentityParent* aPopupWindow) {
  return MatchingPopup(aPopupWindow).isSome();
}

Maybe<uint64_t> IdentityCredentialRequestManager::MatchingPopup(
    dom::WebIdentityParent* aWindow) {
  auto* global = static_cast<dom::WindowGlobalParent*>(aWindow->Manager());
  if (!global || !global->IsCurrentGlobal() ||
      !global->BrowsingContext()->IsTopContent()) {
    return Nothing();
  }
  const uint64_t id = global->BrowsingContext()->BrowserId();
  auto entry = mPendingTokenRequests.Lookup(id);
  if (!entry ||
      !entry.Data().mRequester->IsCurrentRequest(entry.Data().mRequestId) ||
      !entry.Data().mProvider->Equals(global->DocumentPrincipal())) {
    return Nothing();
  }
  return Some(id);
}

void IdentityCredentialRequestManager::PopupDiscarded(uint64_t aBrowserId) {
  if (sSingleton) {
    if (auto pending = sSingleton->mPendingTokenRequests.Extract(aBrowserId)) {
      if (pending->mRequester->IsCurrentRequest(pending->mRequestId)) {
        pending->mRequester->FinishRequest();
      }
      pending->mResult->Reject(NS_ERROR_DOM_NETWORK_ERR, __func__);
    }
  }
}

void IdentityCredentialRequestManager::CancelPopup(uint64_t aRequestId) {
  if (!sSingleton) {
    return;
  }
  for (auto iter = sSingleton->mPendingTokenRequests.Iter(); !iter.Done();
       iter.Next()) {
    if (iter.Data().mRequestId == aRequestId) {
      iter.Data().mResult->Reject(NS_ERROR_DOM_ABORT_ERR, __func__);
      iter.Remove();
      return;
    }
  }
}

}  // namespace mozilla
