/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

do_get_profile();

const { SessionFile } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/SessionFile.sys.mjs"
);
const { RunState } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/RunState.sys.mjs"
);

const EMPTY_STATE = { windows: [], _closedWindows: [] };
const EMPTY_WINDOW_STATE = { windows: [{ tabs: [] }], _closedWindows: [] };
const TABS_STATE = {
  windows: [
    {
      tabs: [
        { entries: [{ url: "https://example.com/" }], index: 1 },
        { entries: [{ url: "https://example.org/" }], index: 1 },
      ],
    },
  ],
  _closedWindows: [{ tabs: [] }],
};

async function resetSession() {
  await SessionFile.wipe();
  await SessionFile.read();
  Services.fog.testResetFOG();
}

add_setup(async function () {
  Services.fog.initializeFOG();
  await SessionFile.read();
});

async function checkWrite(state, path) {
  await SessionFile.write(state);
  let written = await IOUtils.readJSON(path, sessionStoreReadOptions());
  Assert.deepEqual(written.windows, state.windows);
  Assert.equal(Glean.sessionRestore.emptySessionWrite.testGetValue(), null);
}

add_task(async function test_empty_and_populated_writes() {
  await resetSession();
  for (let state of [EMPTY_WINDOW_STATE, TABS_STATE, EMPTY_STATE, EMPTY_STATE]) {
    await checkWrite(state, SessionFile.Paths.recovery);
  }
});

add_task(async function test_empty_final_write() {
  await resetSession();
  await checkWrite(EMPTY_STATE, SessionFile.Paths.recovery);
  RunState.setRunning();
  RunState.setQuitting();
  RunState.setClosing();
  await checkWrite(EMPTY_STATE, SessionFile.Paths.clean);
});
