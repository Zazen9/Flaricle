/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_malformed_session_stays_private() {
  do_get_profile();
  // Not restoring automatically makes this a deferred startup.
  Services.prefs.setIntPref("browser.startup.page", 1);

  await promiseStartupWith({
    session: {
      version: ["sessionrestore", 1],
      windows: [
        // open_window_check_failed, as tabs isn't a list.
        { tabs: 5 },
        // Still checked: open_window_grouped_tab and open_window_group.
        { tabs: [{ entries: [], groupId: "open" }], groups: [{ id: "open" }] },
      ],
      // closed_window_check_failed.
      _closedWindows: [null],
      // saved_groups_check_failed, as savedGroups isn't a list.
      savedGroups: { not: "a list" },
      // last_session_check_failed.
      lastSessionState: { windows: [null] },
    },
  });

  Assert.equal(SessionStartup.state.windows[1].tabs[0].groupId, "open");
  Assert.ok(!("lastSessionState" in SessionStartup.state));

  for (let label of [
    "open_window_group",
    "open_window_grouped_tab",
    "__other__",
  ]) {
    Assert.equal(
      Glean.sessionRestore.tabGroupIntegrityChecked[label].testGetValue(),
      null,
      `tab_group_integrity_checked.${label}`
    );
  }

  for (let label of [
    "open_window_check_failed",
    "closed_window_check_failed",
    "saved_groups_check_failed",
    "last_session_check_failed",
    "__other__",
  ]) {
    Assert.equal(
      Glean.sessionRestore.tabGroupIntegrityProblems[label].testGetValue(),
      null,
      `tab_group_integrity_problems.${label}`
    );
  }
});
