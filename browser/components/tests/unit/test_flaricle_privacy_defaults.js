/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(function test_reporting_stays_disabled_for_existing_profiles() {
  for (const pref of [
    "app.shield.optoutstudies.enabled",
    "browser.attribution.enabled",
    "browser.crashReports.submitEnabled",
    "browser.crashReports.unsubmittedCheck.autoSubmit2",
    "browser.crashReports.unsubmittedCheck.enabled",
    "browser.newtabpage.activity-stream.feeds.telemetry",
    "browser.newtabpage.activity-stream.showSponsored",
    "browser.newtabpage.activity-stream.showSponsoredTopSites",
    "browser.newtabpage.activity-stream.system.showSponsored",
    "browser.newtabpage.activity-stream.telemetry",
    "browser.newtabpage.activity-stream.telemetry.privatePing.enabled",
    "browser.tabs.crashReporting.includeURL",
    "browser.tabs.crashReporting.sendReport",
    "browser.topsites.contile.enabled",
    "browser.urlbar.suggest.quicksuggest.sponsored",
    "identity.fxaccounts.telemetry.clientAssociationPing.enabled",
    "identity.fxaccounts.telemetry.clientInfoPing.enabled",
    "nimbus.rollouts.enabled",
    "nimbus.telemetry.targetingContextEnabled",
  ]) {
    Assert.ok(Services.prefs.prefIsLocked(pref), pref);
    Services.prefs.setBoolPref(pref, true);
    Assert.ok(!Services.prefs.getBoolPref(pref), pref);
    Services.prefs.clearUserPref(pref);
  }
});

add_task(async function test_attribution_avoids_disk_and_store() {
  const { AttributionCode, AttributionIOUtils } = ChromeUtils.importESModule(
    "moz-src:///browser/components/attribution/AttributionCode.sys.mjs"
  );
  const sandbox = sinon.createSandbox();
  try {
    const read = sandbox.stub(AttributionIOUtils, "read");
    const campaign = sandbox.stub(AttributionCode, "msixCampaignId");
    Assert.deepEqual(await AttributionCode.getAttrDataAsync(), {});
    Assert.ok(read.notCalled && campaign.notCalled);
    Assert.deepEqual(
      AttributionCode.parseAttributionCode("content%3Dfxrefer1234"),
      {}
    );
  } finally {
    sandbox.restore();
  }
});

add_task(async function test_crash_reports_never_queued() {
  const { AppConstants } = ChromeUtils.importESModule(
    "resource://gre/modules/AppConstants.sys.mjs"
  );
  if (!AppConstants.MOZ_CRASHREPORTER) {
    return;
  }
  const { CrashSubmit } = ChromeUtils.importESModule(
    "moz-src:///toolkit/crashreporter/CrashSubmit.sys.mjs"
  );
  for (const source of [
    CrashSubmit.SUBMITTED_FROM_AUTO,
    CrashSubmit.SUBMITTED_FROM_ABOUT_CRASHES,
    CrashSubmit.SUBMITTED_FROM_CRASH_TAB,
    CrashSubmit.SUBMITTED_FROM_INFOBAR,
  ]) {
    await Assert.rejects(
      CrashSubmit.submit("unread", source, {
        get extraExtraKeyVals() {
          throw new Error("Submission inspected crash data");
        },
      }),
      /Crash submission is disabled/
    );
  }
});
