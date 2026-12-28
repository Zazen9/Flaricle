/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_new_profile_without_checkpoints() {
  do_get_profile();

  await promiseStartupWith({});

  await assertNoSessionAvailabilityEvent();
});
