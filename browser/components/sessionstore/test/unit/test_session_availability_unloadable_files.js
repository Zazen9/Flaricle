/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_unloadable_session_after_unclean_shutdown() {
  do_get_profile();
  Services.prefs.setCharPref(
    "browser.startup.homepage_override.mstone",
    "150.0"
  );
  let checkpoints = await IOUtils.readJSON(
    do_get_file("data/sessionCheckpoints_all.json").path
  );
  delete checkpoints["sessionstore-final-state-write-complete"];

  await promiseStartupWith({ session: "{ this is not json", checkpoints });

  await assertNoSessionAvailabilityEvent();
});
