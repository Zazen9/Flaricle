/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_run_after_push_run_that_quit() {
  do_get_profile();

  await promiseStartupWith({
    checkpoints: {
      "final-ui-startup": true,
      "sessionstore-windows-restored": true,
      "sessionstore-final-state-write-complete": true,
      "receive-push-messages": true,
      "receive-push-messages-quit": true,
    },
  });

  await assertNoSessionAvailabilityEvent();
});
