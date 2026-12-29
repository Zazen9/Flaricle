/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

add_task(function traffic_category_metrics_are_absent() {
  Assert.equal(Glean.networking.httpChunkedLineEndings, undefined);
  Assert.equal(Glean.networking.connectionAddressType, undefined);
  Assert.equal(Glean.http.trafficAnalysis, undefined);
  Assert.equal(Glean.networking.dataTransferredV3Kb, undefined);
  Assert.equal(
    Services.prefs
      .getDefaultBranch("")
      .getPrefType("network.traffic_analyzer.enabled"),
    Ci.nsIPrefBranch.PREF_INVALID
  );
});
