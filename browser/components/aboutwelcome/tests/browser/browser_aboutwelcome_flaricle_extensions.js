/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AboutWelcomeDefaults } = ChromeUtils.importESModule(
  "resource:///modules/aboutwelcome/AboutWelcomeDefaults.sys.mjs"
);
const { SpecialMessageActions } = ChromeUtils.importESModule(
  "resource://messaging-system/lib/SpecialMessageActions.sys.mjs"
);

add_task(async function test_optional_extension_listings() {
  const listings = {
    bitwarden:
      "https://addons.mozilla.org/firefox/addon/bitwarden-password-manager/",
    adguard: "https://addons.mozilla.org/firefox/addon/adguard-adblocker/",
  };
  const { screens } = AboutWelcomeDefaults.getDefaults();
  const extensions = screens.find(
    screen => screen.id === "AW_FLARICLE_EXTENSIONS"
  );
  const sandbox = sinon.createSandbox();
  const handle = sandbox.stub(SpecialMessageActions, "handleAction").resolves();
  registerCleanupFunction(() => sandbox.restore());

  for (const { choices, skip } of [
    { choices: [] },
    { choices: ["bitwarden"] },
    { choices: ["adguard"] },
    { choices: ["bitwarden", "adguard"] },
    { choices: ["bitwarden", "adguard"], skip: true },
  ]) {
    await setAboutWelcomeMultiStage(
      JSON.stringify([extensions, makeTestContent("AW_DONE")])
    );
    const { browser, cleanup } = await openMRAboutWelcome();
    try {
      await test_screen_content(
        browser,
        "Neither extension is preselected",
        ["input#flaricle-bitwarden", "input#flaricle-adguard"],
        ["input:checked"]
      );
      for (const id of choices) {
        await onButtonClick(browser, `#flaricle-${id}`);
      }
      Assert.ok(handle.notCalled, "Selecting a listing does not open it");
      const button = skip ? "secondary_button" : "primary_button";
      await onButtonClick(browser, `button[value='${button}']`);
      await test_screen_content(browser, "Onboarding continues", [
        "main.AW_DONE",
      ]);
      if (skip) {
        Assert.ok(handle.notCalled, "Skip ignores all selections");
      } else {
        Assert.ok(handle.calledOnce, "Only a single action was sent");
        const [action] = handle.firstCall.args;
        Assert.equal(action.type, "MULTI_ACTION");
        Assert.deepEqual(
          action.data.actions,
          choices.map(id => ({
            type: "OPEN_URL",
            data: { args: listings[id], where: "tab" },
          })),
          "Only chosen listings open and no installation is requested"
        );
      }
    } finally {
      handle.resetHistory();
      await cleanup();
      await popPrefs();
    }
  }
});
