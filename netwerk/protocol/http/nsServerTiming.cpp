/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "nsServerTiming.h"

#include "mozilla/net/rust_helper.h"

NS_IMPL_ISUPPORTS(nsServerTiming, nsIServerTiming)

NS_IMETHODIMP
nsServerTiming::GetName(nsACString& aName) {
  aName.Assign(mName);
  return NS_OK;
}

NS_IMETHODIMP
nsServerTiming::GetDuration(double* aDuration) {
  *aDuration = mDuration;
  return NS_OK;
}

NS_IMETHODIMP
nsServerTiming::GetDescription(nsACString& aDescription) {
  aDescription.Assign(mDescription);
  return NS_OK;
}

size_t nsServerTiming::SizeOfIncludingThis(
    mozilla::MallocSizeOf aMallocSizeOf) {
  return aMallocSizeOf(this) +
         mName.SizeOfExcludingThisIfUnshared(aMallocSizeOf) +
         mDescription.SizeOfExcludingThisIfUnshared(aMallocSizeOf);
}

namespace mozilla {
namespace net {

static double ParseDouble(const nsACString& aString) {
  nsresult rv;
  double val = PromiseFlatCString(aString).ToDouble(&rv);
  return NS_FAILED(rv) ? 0.0f : val;
}

void ServerTimingParser::Parse() {
  nsAutoCString duration, description;
  uint32_t start = 0;
  while (start < mValue.Length()) {
    const auto metric =
        rust_net_server_timing_metric(&mValue, start, &duration, &description);
    if (metric.name_length) {
      RefPtr<nsServerTiming> timing = new nsServerTiming();
      timing->SetName(Substring(mValue, metric.name_start, metric.name_length));
      if (!duration.IsEmpty()) {
        timing->SetDuration(ParseDouble(duration));
      }
      timing->SetDescription(description);
      mServerTimingHeaders.AppendElement(timing);
    }
    start = metric.end + 1;
  }
}

nsTArray<nsCOMPtr<nsIServerTiming>>&&
ServerTimingParser::TakeServerTimingHeaders() {
  return std::move(mServerTimingHeaders);
}

}  // namespace net
}  // namespace mozilla
