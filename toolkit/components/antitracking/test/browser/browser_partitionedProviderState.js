/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_provider_state_across_top_level_sites() {
  const provider = "https://example.org/" + TEST_PATH + "empty.html";
  const sites = [
    [provider, "direct"],
    [TEST_TOP_PAGE_HTTPS, "siteA"],
    ["https://example.com/" + TEST_PATH + "empty.html", "siteB"],
  ];
  registerCleanupFunction(clearSiteTestData);

  async function visit(site, marker, write) {
    await BrowserTestUtils.withNewTab(site, async browser => {
      let context = browser.browsingContext;
      if (site !== provider) {
        context = await SpecialPowers.spawn(browser, [provider], async url => {
          const frame = content.document.createElement("iframe");
          const loaded = ContentTaskUtils.waitForEvent(frame, "load");
          frame.src = url;
          content.document.body.appendChild(frame);
          await loaded;
          return frame.browsingContext;
        });
      }

      await SpecialPowers.spawn(context, [marker, write], async (value, set) => {
        const key = "providerMarker";
        if (set) {
          is(content.document.cookie, "", value + " starts without cookies");
          is(content.localStorage.getItem(key), null, value + " starts empty");
          // An ordinary cross-site cookie exercises the browser's partitioning policy.
          content.document.cookie =
            key + "=" + value + "; SameSite=None; Secure";
          content.localStorage.setItem(key, value);
        }
        const cookie = key + "=" + value;
        is(content.document.cookie, cookie, value + " script-visible cookie");
        is(content.localStorage.getItem(key), value, value + " local storage");
        const response = await content.fetch("cookies.sjs", {
          cache: "no-store",
        });
        is(
          await response.text(),
          "cookie:" + cookie,
          value + " request cookie"
        );
      });
    });
  }

  for (const [site, marker] of sites) {
    await visit(site, marker, true);
  }
  // Reopen every context after all writes so later writes cannot mask sharing.
  for (const [site, marker] of sites) {
    await visit(site, marker, false);
  }
});
