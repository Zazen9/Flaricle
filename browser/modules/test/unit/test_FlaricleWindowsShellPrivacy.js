/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(function test_shell_history_preferences() {
  for (const pref of [
    "browser.download.manager.addToRecentDocs",
    "browser.taskbar.lists.frequent.enabled",
    "browser.taskbar.lists.recent.enabled",
  ]) {
    Assert.ok(Services.prefs.prefIsLocked(pref), pref);
    Assert.ok(!Services.prefs.getBoolPref(pref), pref);
  }
});
