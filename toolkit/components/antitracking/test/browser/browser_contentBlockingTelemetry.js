/**
 * Bug 1668199 - Testing the content blocking telemetry.
 */

"use strict";

function clearTelemetry() {
  Services.fog.testResetFOG();
}

async function cleanup() {
  await clearSiteTestData();
}

async function checkGrantMetricsAbsent() {
  await Services.fog.testFlushAllChildren();
  Assert.deepEqual(
    Glean.contentblocking.storageAccessGrantedCount.testGetValue() ?? {},
    {},
    "Granting storage access records no counters"
  );
  Assert.deepEqual(
    Glean.dom.storageAccessApiUi.testGetValue() ?? {},
    {},
    "The storage access prompt records no decisions"
  );
  ok(
    !("@mozilla.org/content-blocking-telemetry-service;1" in Cc),
    "The daily storage permission reporting service is absent"
  );
}

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      ["network.cookie.cookieBehavior", BEHAVIOR_REJECT_TRACKER],
      ["network.cookie.cookieBehavior.pbmode", BEHAVIOR_REJECT_TRACKER],
      ["privacy.trackingprotection.annotate_channels", true],
      [
        "privacy.restrict3rdpartystorage.userInteractionRequiredForHosts",
        "tracking.example.com,tracking.example.org",
      ],
      // Enable SA heuristics for trackers because the test depends on it.
      [
        "privacy.restrict3rdpartystorage.heuristic.exclude_third_party_trackers",
        false,
      ],
      ["network.lna.block_trackers", false],
    ],
  });

  // Clear Telemetry probes before testing.
  // There can be telemetry race conditions if the previous test generates
  // content blocking telemetry.
  // See Bug 1686836, Bug 1686894.
  clearTelemetry();

  await UrlClassifierTestUtils.addTestTrackers();
  registerCleanupFunction(_ => {
    Services.perms.removeAll();
    UrlClassifierTestUtils.cleanupTestTrackers();
  });
});

add_task(async function testTelemetryForStorageAccessAPI() {
  info("Starting testing if storage access API send telemetry probe ...");

  // First, clear all permissions.
  Services.perms.removeAll();

  info("Creating a new tab");
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_TOP_PAGE
  );
  let browser = gBrowser.getBrowserForTab(tab);

  info("Loading the tracking iframe and call the RequestStorageAccess.");
  await SpecialPowers.spawn(
    browser,
    [
      {
        page: TEST_3RD_PARTY_PAGE_UI,
      },
    ],
    async obj => {
      let msg = {};
      msg.callback = (async _ => {
        /* import-globals-from storageAccessAPIHelpers.js */
        await callRequestStorageAccess();
      }).toString();

      await new content.Promise(resolve => {
        let ifr = content.document.createElement("iframe");
        ifr.onload = function () {
          info("Sending code to the 3rd party content");
          ifr.contentWindow.postMessage(msg, "*");
        };

        content.addEventListener("message", function msg(event) {
          if (event.data.type == "finish") {
            content.removeEventListener("message", msg);
            resolve();
            return;
          }

          if (event.data.type == "ok") {
            ok(event.data.what, event.data.msg);
            return;
          }

          if (event.data.type == "info") {
            info(event.data.msg);
            return;
          }

          ok(false, "Unknown message");
        });

        ifr.src = obj.page;
        content.document.body.appendChild(ifr);
      });
    }
  );

  info("Removing the tab");
  BrowserTestUtils.removeTab(tab);

  await checkGrantMetricsAbsent();
  await cleanup();
});

add_task(async function testTelemetryForUserInteractionHeuristic() {
  info(
    "Starting testing if UserInteraction heuristic send telemetry probe ..."
  );
  await SpecialPowers.pushPrefEnv({
    set: [
      [
        "privacy.restrict3rdpartystorage.heuristic.opened_window_after_interaction",
        true,
      ],
    ],
  });

  // First, clear all permissions.
  Services.perms.removeAll();

  info("Creating a new tab");
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_TOP_PAGE
  );
  let browser = gBrowser.getBrowserForTab(tab);

  info("Interact with the tracker in top-level.");
  await AntiTracking.interactWithTracker();

  info("Loading the tracking iframe and trigger the heuristic");
  await SpecialPowers.spawn(
    browser,
    [
      {
        page: TEST_3RD_PARTY_PAGE_UI,
        popup: TEST_POPUP_PAGE,
      },
    ],
    async obj => {
      let msg = {};
      msg.blockingCallback = (async _ => {
        await noStorageAccessInitially();
      }).toString();

      msg.nonBlockingCallback = (async _ => {
        /* import-globals-from storageAccessAPIHelpers.js */
        await hasStorageAccessInitially();
      }).toString();

      let ifr = content.document.createElement("iframe");
      const loading = ContentTaskUtils.waitForEvent(ifr, "load");
      ifr.src = obj.page;
      content.document.body.appendChild(ifr);
      await loading;

      info("Opening a window from the iframe.");
      await SpecialPowers.spawn(ifr, [obj.popup], async popup => {
        let windowClosed = new content.Promise(resolve => {
          Services.ww.registerNotification(
            function notification(aSubject, aTopic) {
              // We need to check the document URI here as well for the same
              // reason above.
              if (
                aTopic == "domwindowclosed" &&
                aSubject.document.documentURI ==
                  "https://tracking.example.org/browser/toolkit/components/antitracking/test/browser/3rdPartyOpenUI.html"
              ) {
                Services.ww.unregisterNotification(notification);
                resolve();
              }
            }
          );
        });

        content.open(popup);

        info("Let's wait for the window to be closed");
        await windowClosed;
      });
    }
  );

  // The heuristic grants the storage access asynchronously, so wait for the
  // permission before closing the tab.
  await TestUtils.waitForCondition(
    () =>
      SpecialPowers.testPermission(
        `3rdPartyStorage^${TEST_3RD_PARTY_DOMAIN.slice(0, -1)}`,
        Services.perms.ALLOW_ACTION,
        TEST_DOMAIN
      ),
    "The storage access permission should be granted"
  );

  info("Removing the tab");
  BrowserTestUtils.removeTab(tab);

  await checkGrantMetricsAbsent();
  await cleanup();
});

add_task(async function testTelemetryForNavigationHeuristic() {
  info("Check the navigation grant deadline and telemetry after repeat visits.");

  const TEST_TRACKING_PAGE = TEST_3RD_PARTY_DOMAIN + TEST_PATH + "page.html";

  await SpecialPowers.pushPrefEnv({
    set: [
      [
        "privacy.restrict3rdpartystorage.heuristic.opened_window_after_interaction",
        false,
      ],
      ["privacy.restrict3rdpartystorage.heuristic.navigation", true],
      ["privacy.antitracking.testing", true],
    ],
  });

  // First, clear all permissions.
  Services.perms.removeAll();

  info("Creating a new tab");
  let tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_TOP_PAGE_HTTPS
  );
  let browser = gBrowser.getBrowserForTab(tab);

  async function navigateWithInteraction(url) {
    const loaded = BrowserTestUtils.browserLoaded(browser, false, url);
    await SpecialPowers.spawn(browser, [url], destination => {
      content.document.userInteractionForTesting();
      const link = content.document.createElement("a");
      link.href = destination;
      content.document.body.appendChild(link);
      link.click();
    });
    await loaded;
  }

  const principal = Services.scriptSecurityManager.createContentPrincipal(
    Services.io.newURI(TEST_TOP_PAGE_HTTPS),
    {}
  );
  const type = "3rdPartyStorage^" + new URL(TEST_TRACKING_PAGE).origin;
  async function grantAfterReturnVisit() {
    await navigateWithInteraction(TEST_TRACKING_PAGE);
    const added = TestUtils.topicObserved(
      "antitracking-test-storage-access-perm-added"
    );
    await navigateWithInteraction(TEST_TOP_PAGE_HTTPS);
    await added;
    const grant = Services.perms.getPermissionObject(principal, type, true);
    Assert.ok(grant, "The return visit grants storage access to the provider");
    Assert.equal(grant.capability, Services.perms.ALLOW_ACTION);
    Assert.equal(grant.expireType, Services.perms.EXPIRE_SESSION);
    return grant.expireTime;
  }

  const deadline = await grantAfterReturnVisit();
  const now = Date.now();
  Assert.greater(deadline, now);
  Assert.lessOrEqual(deadline, now + 600_000);
  Assert.equal(
    await grantAfterReturnVisit(),
    deadline,
    "A repeat navigation grant keeps the original deadline"
  );

  const secondTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_TOP_PAGE_HTTPS
  );
  await BrowserTestUtils.removeTab(tab);
  Assert.equal(
    Services.perms.getPermissionObject(principal, type, true)?.expireTime,
    deadline,
    "Closing the initiating tab preserves the grant for the other tab"
  );
  await BrowserTestUtils.removeTab(secondTab);
  await TestUtils.waitForCondition(
    () => !Services.perms.getPermissionObject(principal, type, true),
    "Closing the last requesting-site tab revokes the grant"
  );

  await SpecialPowers.pushPrefEnv({
    set: [["privacy.restrict3rdpartystorage.session_grant_limit", 5]],
  });
  const expiryTab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    TEST_TOP_PAGE_HTTPS
  );
  browser = expiryTab.linkedBrowser;
  const removed = TestUtils.topicObserved("perm-changed", (subject, change) => {
    if (change != "deleted") {
      return false;
    }
    const permission = subject.QueryInterface(Ci.nsIPermission);
    return permission.type == type && permission.principal.equals(principal);
  });
  await grantAfterReturnVisit();
  await removed;
  Assert.ok(
    !Services.perms.getPermissionObject(principal, type, true),
    "The deadline removes the permission while the requesting tab is still open"
  );
  await BrowserTestUtils.removeTab(expiryTab);

  await checkGrantMetricsAbsent();
  await cleanup();
});
