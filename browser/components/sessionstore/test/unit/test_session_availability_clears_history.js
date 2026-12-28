/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_clean_shutdown_clearing_history() {
  do_get_profile();
  Services.prefs.setBoolPref("privacy.sanitize.sanitizeOnShutdown", true);
  Services.prefs.setBoolPref(
    "privacy.clearOnShutdown_v2.browsingHistoryAndDownloads",
    true
  );
  let checkpoints = await IOUtils.readJSON(
    do_get_file("data/sessionCheckpoints_all.json").path
  );

  await promiseStartupWith({ checkpoints });

  await assertNoSessionAvailabilityEvent();
});
