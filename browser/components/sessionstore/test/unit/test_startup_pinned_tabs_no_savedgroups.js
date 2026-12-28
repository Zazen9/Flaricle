/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

do_get_profile();

const { SessionFile } = ChromeUtils.importESModule(
  "moz-src:///browser/components/sessionstore/SessionFile.sys.mjs"
);

// One window with a single pinned tab, and no savedGroups property.
const LEGACY_SESSION = JSON.stringify({
  version: ["sessionrestore", 1],
  windows: [
    {
      tabs: [{ entries: [{ url: "about:blank" }], pinned: true }],
      selected: 1,
    },
  ],
});

add_task(async function test_pinned_tab_count_without_savedGroups() {
  Services.fog.testResetFOG();

  await IOUtils.writeUTF8(SessionFile.Paths.clean, LEGACY_SESSION, {
    compress: true,
  });

  await new Promise(resolve => afterSessionStartupInitialization(resolve));

  Assert.equal(SessionStartup.state.windows[0].tabs[0].pinned, true);
  await new Promise(resolve => Services.tm.idleDispatchToMainThread(resolve));

  Assert.equal(
    Glean.browserEngagement.maxConcurrentTabPinnedCount.testGetValue(),
    null,
    "Reading a legacy session leaves the pinned-tab count private."
  );
});
