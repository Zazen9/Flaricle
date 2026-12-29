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

  async function visit(site, marker, write, tabs = gBrowser, userContextId = 0) {
    const options = {
      gBrowser: tabs,
      opening() {
        tabs.selectedTab = BrowserTestUtils.addTab(tabs, site, { userContextId });
      },
    };
    await BrowserTestUtils.withNewTab(options, async browser => {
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

      await SpecialPowers.spawn(
        context,
        [marker, write],
        async (value, set) => {
          const key = "providerMarker";
          if (set) {
            is(content.document.cookie, "", value + " starts without cookies");
            is(
              content.localStorage.getItem(key),
              null,
              value + " starts empty"
            );
            // An ordinary cross-site cookie exercises the browser's partitioning policy.
            content.document.cookie =
              key + "=" + value + "; SameSite=None; Secure";
            content.localStorage.setItem(key, value);
          }
          const db = await new Promise((resolve, reject) => {
            const request = content.indexedDB.open(key, 1);
            request.onupgradeneeded = () =>
              request.result.createObjectStore("markers");
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          try {
            await new Promise((resolve, reject) => {
              const transaction = db.transaction(
                "markers",
                set ? "readwrite" : "readonly"
              );
              transaction.oncomplete = resolve;
              transaction.onabort = () => reject(transaction.error);
              const store = transaction.objectStore("markers");
              const read = store.get(key);
              read.onsuccess = () => {
                is(
                  read.result,
                  set ? undefined : value,
                  value + " IndexedDB marker"
                );
                if (set) {
                  store.put(value, key);
                }
              };
            });
          } finally {
            db.close();
          }
          const cache = await content.caches.open(key);
          const cached = await cache.match("empty.html");
          if (set) {
            ok(!cached, value + " starts without a cached response");
            await cache.put("empty.html", new content.Response(value));
          } else {
            is(await cached?.text(), value, value + " Cache Storage marker");
            const worker = new content.Worker("providerStateWorker.js");
            try {
              const result = await new Promise((resolve, reject) => {
                worker.onmessage = event => resolve(event.data);
                worker.onerror = event => reject(new Error(event.message));
                worker.postMessage(key);
              });
              is(result.value, value, result.error || value + " worker cache");
            } finally {
              worker.terminate();
            }
          }
          const cookie = key + "=" + value;
          is(content.document.cookie, cookie, value + " script-visible cookie");
          is(
            content.localStorage.getItem(key),
            value,
            value + " local storage"
          );
          const response = await content.fetch("cookies.sjs", {
            cache: "no-store",
          });
          is(
            await response.text(),
            "cookie:" + cookie,
            value + " request cookie"
          );
        }
      );
    });
  }

  for (const [site, marker] of sites) {
    await visit(site, marker, true);
  }
  // Reopen every context after all writes so later writes cannot mask sharing.
  for (const [site, marker] of sites) {
    await visit(site, marker, false);
  }

  const embedded = TEST_TOP_PAGE_HTTPS;
  const privateWindow = await BrowserTestUtils.openNewBrowserWindow({
    private: true,
  });
  try {
    await visit(embedded, "container", true, gBrowser, 1);
    await visit(embedded, "private", true, privateWindow.gBrowser);
    await visit(embedded, "container", false, gBrowser, 1);
    await visit(embedded, "private", false, privateWindow.gBrowser);
    await visit(embedded, "siteA", false);
  } finally {
    await BrowserTestUtils.closeWindow(privateWindow);
  }

  const extension = ExtensionTestUtils.loadExtension({
    manifest: { permissions: ["cookies", "https://example.org/*"] },
    async background() {
      try {
        const [url, cases] = await new Promise(resolve =>
          browser.test.onMessage.addListener((page, partitions) =>
            resolve([page, partitions])
          )
        );
        const details = { url, name: "providerMarker" };
        for (const [site, expected] of cases) {
          const query = site
            ? { ...details, partitionKey: { topLevelSite: site } }
            : details;
          const cookie = await browser.cookies.get(query);
          browser.test.assertEq(expected, cookie?.value, expected + " cookie");
        }
        browser.test.notifyPass("partition lookup");
      } catch (error) {
        browser.test.fail(String(error));
        browser.test.notifyFail("partition lookup");
      }
    },
  });
  await extension.startup();
  try {
    extension.sendMessage(
      provider,
      sites.map(([url, marker]) => [
        url === provider ? null : new URL(url).origin,
        marker,
      ])
    );
    await extension.awaitFinish("partition lookup");
  } finally {
    await extension.unload();
  }
});

add_task(async function test_first_party_redirect_login() {
  await clearSiteTestData();
  registerCleanupFunction(clearSiteTestData);
  const provider = "https://example.org/" + TEST_PATH;
  const relyingParty = TEST_DOMAIN_HTTPS + TEST_PATH;
  const callback = relyingParty + "providerRedirect.sjs?complete";
  await BrowserTestUtils.withNewTab(provider + "empty.html", async browser => {
    await SpecialPowers.spawn(browser, [], () => {
      content.document.cookie =
        "providerSession=active; SameSite=None; Secure; Max-Age=3600";
    });
  });

  await BrowserTestUtils.withNewTab(
    relyingParty + "empty.html",
    async browser => {
      const providerPage = provider + "empty.html";
      const opened = BrowserTestUtils.browserLoaded(browser, false, providerPage);
      await SpecialPowers.spawn(browser, [providerPage], url => {
        content.document.userInteractionForTesting();
        content.location.href = url;
      });
      await opened;
      const loaded = BrowserTestUtils.browserLoaded(browser);
      await SpecialPowers.spawn(browser, [provider], base => {
        content.document.userInteractionForTesting();
        content.location.href = base + "providerRedirect.sjs?authorize";
      });
      const destination = await loaded;
      is(destination, callback, "The provider redirects to the relying party");
      if (destination !== callback) {
        return;
      }
      const child = await SpecialPowers.spawn(browser, [provider], async base => {
        is(
          content.document.cookie,
          "siteSession=active",
          "The callback creates the relying party session"
        );
        const frame = content.document.createElement("iframe");
        const frameLoaded = ContentTaskUtils.waitForEvent(frame, "load");
        frame.src = base + "empty.html";
        content.document.body.appendChild(frame);
        await frameLoaded;
        return frame.browsingContext;
      });
      await SpecialPowers.spawn(child, [], async () => {
        const response = await content.fetch("cookies.sjs", {
          cache: "no-store",
        });
        is(
          await response.text(),
          "cookie:",
          "Login leaves embedded provider requests partitioned"
        );
        is(
          content.document.cookie,
          "",
          "The iframe cannot read the provider session"
        );
      });
    }
  );
  await BrowserTestUtils.withNewTab(provider + "empty.html", async browser => {
    await SpecialPowers.spawn(browser, [], () => {
      is(
        content.document.cookie,
        "providerSession=active",
        "The provider retains its own first-party session"
      );
    });
  });
});
