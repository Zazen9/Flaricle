/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

function tab(groupId) {
  return { entries: [], groupId };
}

add_task(async function test_grouped_session_stays_private() {
  do_get_profile();
  // Not restoring automatically makes this a deferred startup.
  Services.prefs.setIntPref("browser.startup.page", 1);

  await promiseStartupWith({
    session: {
      version: ["sessionrestore", 1],
      windows: [
        {
          tabs: [
            // open_window_grouped_tab, with a matching group. Two tabs, so the
            // grouped tab and group counts differ.
            tab("open"),
            tab("open"),
            // open_window_grouped_tab and open_window_tab_missing_group.
            tab("open-missing"),
          ],
          groups: [
            // open_window_group, with a tab.
            { id: "open" },
            // open_window_group and open_window_group_without_tabs.
            { id: "open-empty" },
          ],
          // closed_group and closed_group_without_tabs.
          closedGroups: [{ id: "closed-empty", tabs: [] }],
        },
      ],
      _closedWindows: [
        {
          tabs: [
            // closed_window_grouped_tab, with a matching group. Two tabs, so
            // the grouped tab and group counts differ.
            tab("closed-window"),
            tab("closed-window"),
            // closed_window_grouped_tab and closed_window_tab_missing_group.
            tab("closed-window-missing"),
          ],
          groups: [
            // closed_window_group, with a tab.
            { id: "closed-window" },
            // closed_window_group and closed_window_group_without_tabs.
            { id: "closed-window-empty" },
          ],
        },
      ],
      savedGroups: [
        // saved_group and saved_group_stale_restore_flag, as lastSessionState
        // does not reopen it.
        { id: "flagged", tabs: [{}], removeAfterRestore: true },
        // saved_group and saved_group_without_tabs.
        { id: "saved-empty", tabs: [] },
        // saved_group_not_object, and not counted as a saved_group.
        null,
      ],
      // Reopens only "other", so the "flagged" saved group's flag is stale.
      lastSessionState: {
        windows: [{ tabs: [tab("other")], groups: [{ id: "other" }] }],
      },
    },
  });

  Assert.equal(SessionStartup.state.windows[0].tabs[0].groupId, "open");
  Assert.ok(!("lastSessionState" in SessionStartup.state));

  for (let label of [
    "open_window_group",
    "open_window_grouped_tab",
    "closed_window_group",
    "closed_window_grouped_tab",
    "closed_group",
    "saved_group",
    "__other__",
  ]) {
    Assert.equal(
      Glean.sessionRestore.tabGroupIntegrityChecked[label].testGetValue(),
      null,
      `tab_group_integrity_checked.${label}`
    );
  }

  for (let label of [
    "open_window_group_without_tabs",
    "open_window_tab_missing_group",
    "closed_window_group_without_tabs",
    "closed_window_tab_missing_group",
    "closed_group_without_tabs",
    "saved_group_without_tabs",
    "saved_group_not_object",
    "saved_group_stale_restore_flag",
    "__other__",
  ]) {
    Assert.equal(
      Glean.sessionRestore.tabGroupIntegrityProblems[label].testGetValue(),
      null,
      `tab_group_integrity_problems.${label}`
    );
  }
});
