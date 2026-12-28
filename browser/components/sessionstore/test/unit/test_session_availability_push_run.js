/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { BrowserInitState } = ChromeUtils.importESModule(
  "moz-src:///browser/components/BrowserGlue.sys.mjs"
);

add_task(async function test_push_run_after_incomplete_push_run() {
  do_get_profile();
  BrowserInitState.isReceivePushMessages = true;

  await promiseStartupWith({
    checkpoints: {
      "final-ui-startup": true,
      "sessionstore-windows-restored": true,
      "sessionstore-final-state-write-complete": true,
      "receive-push-messages": true,
    },
  });

  await assertNoSessionAvailabilityEvent();
});
