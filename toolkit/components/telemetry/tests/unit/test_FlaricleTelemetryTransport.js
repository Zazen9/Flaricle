/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_disabled_transports() {
  const { TelemetrySend: sender, sendStandalonePing } =
    ChromeUtils.importESModule("resource://gre/modules/TelemetrySend.sys.mjs");
  Services.prefs.setBoolPref("datareporting.healthreport.uploadEnabled", true);
  sender.setTestModeEnabled(true);
  Assert.ok(!sender.sendingEnabled());
  Assert.ok(!sender.sendingEnabled({ type: "deletion-request" }));

  // A closed endpoint would reject the promise if the standalone transport ran.
  await sendStandalonePing("http://127.0.0.1:1/", "{}");
  await sender.submitPing({ type: "deletion-request", id: "discard" });
  await sender.submitPing(
    {
      get payload() {
        throw new Error("Disabled submission read the report payload");
      },
    },
    { usePingSender: true }
  );
  Assert.equal(sender.pendingPingCount, 0);
});
