/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const PATH =
  "/browser/dom/credentialmanagement/identity/tests/browser/server_grant_lifecycle.sjs";
const RP = "https://example.com" + PATH;
const IDP = "https://example.net" + PATH;
const PERMISSION = "3rdPartyFrameStorage^https://example.net";

add_setup(async function () {
  await SpecialPowers.pushPrefEnv({
    set: [
      [
        "dom.security.credentialmanagement.identity.select_first_in_ui_lists",
        true,
      ],
      [
        "dom.security.credentialmanagement.identity.reject_delay.enabled",
        false,
      ],
      ["dom.storage_access.prompt.testing", true],
      ["dom.storage_access.prompt.testing.allow", true],
      ["dom.storage_access.frame_only", true],
      ["dom.storage_access.fedcm_grants", false],
      ["dom.storage_access.auto_grants", false],
      [
        "network.cookie.cookieBehavior",
        Ci.nsICookieService.BEHAVIOR_REJECT_TRACKER_AND_PARTITION_FOREIGN,
      ],
    ],
  });
});

async function openTab(url, userContextId) {
  const tab = await BrowserTestUtils.openNewForegroundTab({
    gBrowser,
    opening() {
      gBrowser.selectedTab = BrowserTestUtils.addTab(gBrowser, url, {
        userContextId,
      });
    },
  });
  registerCleanupFunction(
    () => tab.parentNode && BrowserTestUtils.removeTab(tab)
  );
  return tab;
}

function grant(browser) {
  return Services.perms.testExactPermissionFromPrincipal(
    browser.contentPrincipal,
    PERMISSION
  );
}

async function startAttempt(browser) {
  const result = SpecialPowers.spawn(
    browser,
    [IDP + "?manifest"],
    async configURL => {
      const controller = new content.AbortController();
      content.addEventListener("cancel-login", () => controller.abort(), {
        once: true,
      });
      content.document.notifyUserGestureActivation();
      try {
        const credential = await content.navigator.credentials.get({
          signal: controller.signal,
          identity: {
            mode: "active",
            providers: [{ configURL, clientId: "123" }],
          },
        });
        return credential.token;
      } catch (error) {
        return error.name;
      }
    }
  );
  return { result, ...(await nextProviderPopup(browser)) };
}

const knownPopups = new Set();

async function nextProviderPopup(browser) {
  const before = browser.browsingContext;
  const popup = await TestUtils.waitForCondition(() => {
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      for (const candidate of win.gBrowser?.browsers ?? []) {
        if (
          candidate.currentURI?.spec === IDP + "?popup" &&
          candidate.browsingContext?.opener === before &&
          !knownPopups.has(candidate.browsingContext.id)
        ) {
          return candidate;
        }
      }
    }
    return null;
  }, "Wait for the provider continuation opened by this request");
  knownPopups.add(popup.browsingContext.id);
  const popupTab = popup.ownerGlobal.gBrowser.getTabForBrowser(popup);
  registerCleanupFunction(
    () => popupTab.parentNode && BrowserTestUtils.removeTab(popupTab)
  );
  return { popup, popupTab };
}

async function abortAttempt(browser) {
  await SpecialPowers.spawn(browser, [], () => {
    content.dispatchEvent(new content.Event("cancel-login"));
  });
}

async function requestGrant(browser) {
  const id = await SpecialPowers.spawn(browser, [IDP + "?frame"], async url => {
    const frame = content.document.createElement("iframe");
    const loaded = new Promise(resolve => {
      frame.addEventListener("load", resolve, { once: true });
    });
    frame.src = url;
    content.document.body.appendChild(frame);
    await loaded;
    return frame.browsingContext.id;
  });
  return SpecialPowers.spawn(BrowsingContext.get(id), [], async () => {
    content.document.notifyUserGestureActivation();
    try {
      await content.document.requestStorageAccess();
      return content.document.hasStorageAccess();
    } catch (error) {
      return error.name;
    }
  });
}

async function deliver(popup) {
  await SpecialPowers.spawn(popup, [], () => {
    content.document.notifyUserGestureActivation();
    content.IdentityProvider.resolve("delivered");
  });
}

add_task(async function timed_permission_at_document_handoff() {
  const tab = await openTab(RP, 1);
  const principal = tab.linkedBrowser.contentPrincipal;
  const type = "3rdPartyStorage^https://example.net";
  const cases = [
    ["active", true],
    ["revoked", false],
    ["replaced", false],
    ["expired", false],
    ["allowlisted", true],
  ];

  for (const [name, expected] of cases) {
    const deadline = Date.now() + 600_000;
    const url = IDP + "?handoff-" + name;
    let originalDeadline;
    function addGrant(expires) {
      Services.perms.addFromPrincipal(
        principal,
        type,
        Services.perms.ALLOW_ACTION,
        Services.perms.EXPIRE_SESSION,
        expires
      );
    }
    if (name !== "allowlisted") {
      addGrant(deadline);
    }
    function setChannelDecision(subject) {
      const channel = subject.QueryInterface(Ci.nsIHttpChannel);
      if (channel.URI.spec !== url) {
        return;
      }
      originalDeadline = channel.loadInfo.storagePermissionDeadline;
      if (name === "revoked" || name === "replaced") {
        Services.perms.removeFromPrincipal(principal, type);
        if (name === "replaced") {
          addGrant(deadline);
        }
      } else if (name === "expired") {
        channel.loadInfo.storagePermissionDeadline = Date.now() - 1;
      } else if (name === "allowlisted") {
        channel.loadInfo.storagePermission =
          Ci.nsILoadInfo.StoragePermissionAllowListed;
      }
    }
    Services.obs.addObserver(setChannelDecision, "http-on-examine-response");
    try {
      const id = await SpecialPowers.spawn(
        tab.linkedBrowser,
        [url],
        async src => {
          const frame = content.document.createElement("iframe");
          const loaded = new Promise(resolve => {
            frame.addEventListener("load", resolve, { once: true });
          });
          frame.src = src;
          content.document.body.appendChild(frame);
          await loaded;
          return frame.browsingContext.id;
        }
      );
      Assert.equal(
        originalDeadline,
        name === "allowlisted" ? 0 : deadline,
        "The parent captured the original deadline before " + name
      );
      Assert.equal(
        BrowsingContext.get(id).currentWindowGlobal.usingStorageAccess,
        expected,
        "The new frame applied the " + name + " decision"
      );
    } finally {
      Services.obs.removeObserver(
        setChannelDecision,
        "http-on-examine-response"
      );
      Services.perms.removeFromPrincipal(principal, type);
    }
  }
});

add_task(async function timed_cookie_grant_in_cached_document() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.sessionhistory.max_total_viewers", 10]],
  });
  const provider = await openTab(IDP + "?history", 1);
  const marker =
    "historyProbe=" + Services.uuid.generateUUID().toString().slice(1, -1);
  await SpecialPowers.spawn(provider.linkedBrowser, [marker], cookie => {
    content.document.cookie = cookie + "; Path=/; Secure; SameSite=None";
    Assert.ok(content.document.cookie.split("; ").includes(cookie));
  });

  const tab = await openTab(RP + "?history", 1);
  const browser = tab.linkedBrowser;
  const top = browser.contentPrincipal;
  const type = "3rdPartyStorage^https://example.net";
  try {
    Services.perms.addFromPrincipal(
      top,
      type,
      Services.perms.ALLOW_ACTION,
      Services.perms.EXPIRE_SESSION,
      Date.now() + 600_000
    );
    const id = await SpecialPowers.spawn(
      browser,
      [IDP + "?history"],
      async url => {
        const frame = content.document.createElement("iframe");
        const loaded = new Promise(resolve =>
          frame.addEventListener("load", resolve, { once: true })
        );
        frame.src = url;
        content.document.body.appendChild(frame);
        await loaded;
        return frame.browsingContext.id;
      }
    );
    const frame = BrowsingContext.get(id);
    if (SpecialPowers.useRemoteSubframes) {
      Assert.notEqual(
        frame.currentWindowGlobal.osPid,
        browser.browsingContext.currentWindowGlobal.osPid,
        "The cross-site frame runs in a separate process"
      );
    }
    await SpecialPowers.spawn(frame, [marker], async cookie => {
      Assert.ok(await content.document.hasStorageAccess());
      Assert.ok(content.document.cookie.split("; ").includes(cookie));
      content.wrappedJSObject.historyRestoreCount = 0;
      content.addEventListener("pageshow", event => {
        if (event.persisted) {
          content.wrappedJSObject.historyRestoreCount++;
          content.wrappedJSObject.cookieOnRestore = content.document.cookie
            .split("; ")
            .includes(cookie);
        }
      });
    });

    for (const revoke of [false, true]) {
      const away = RP + "?away";
      const loaded = BrowserTestUtils.browserLoaded(browser, false, away);
      BrowserTestUtils.startLoadingURIString(browser, away);
      await loaded;
      if (revoke) {
        Services.perms.removeFromPrincipal(top, type);
      }

      const shown = BrowserTestUtils.waitForContentEvent(browser, "pageshow");
      browser.goBack();
      await shown;
      await SpecialPowers.spawn(frame, [revoke], async cancelled => {
        Assert.equal(
          content.wrappedJSObject.historyRestoreCount,
          cancelled ? 2 : 1
        );
        Assert.equal(
          content.wrappedJSObject.cookieOnRestore,
          !cancelled,
          "The first cookie read on restored pageshow reflects the current grant"
        );
        Assert.equal(await content.document.hasStorageAccess(), !cancelled);
      });
    }
    await SpecialPowers.spawn(provider.linkedBrowser, [marker], cookie => {
      Assert.ok(
        content.document.cookie.split("; ").includes(cookie),
        "The provider still has its first-party cookie"
      );
    });
  } finally {
    Services.perms.removeFromPrincipal(top, type);
    await SpecialPowers.spawn(provider.linkedBrowser, [], () => {
      content.document.cookie =
        "historyProbe=; Max-Age=0; Path=/; Secure; SameSite=None";
    });
  }
});

add_task(async function retained_unpartitioned_window_storage() {
  const provider = (await openTab(IDP + "?frame", 1)).linkedBrowser;
  const browser = (await openTab(RP + "?frame", 1)).linkedBrowser;
  const top = browser.contentPrincipal;
  const type = "3rdPartyStorage^https://example.net";
  const name = "window-" + Services.uuid.generateUUID();
  const deadline = Date.now() + 600_000;
  const approve = () =>
    Services.perms.addFromPrincipal(
      top,
      type,
      Services.perms.ALLOW_ACTION,
      Services.perms.EXPIRE_SESSION,
      deadline
    );
  async function openFrame() {
    const id = await SpecialPowers.spawn(
      browser,
      [IDP + "?frame"],
      async url => {
        const iframe = content.document.createElement("iframe");
        const loaded = new Promise(resolve =>
          iframe.addEventListener("load", resolve, { once: true })
        );
        iframe.src = url;
        content.document.body.appendChild(iframe);
        await loaded;
        return iframe.browsingContext.id;
      }
    );
    const frame = BrowsingContext.get(id);
    Assert.ok(
      frame.currentWindowGlobal.usingStorageAccess,
      "Document loaded with the timed grant"
    );
    return frame;
  }
  async function checkRevoked(frame) {
    await SpecialPowers.spawn(frame, [name], async store => {
      const page = content.wrappedJSObject;
      for (const [operation, expected] of [
        [() => page.savedFactory.open(store), "SecurityError"],
        [() => page.savedFactory.databases(), "SecurityError"],
        [() => page.savedDatabase.transaction("markers"), "InvalidStateError"],
        [() => page.savedStorage.open(store), "SecurityError"],
        [() => page.savedCache.keys(), "SecurityError"],
      ]) {
        let errorName;
        try {
          await operation();
        } catch (error) {
          errorName = error.name;
        }
        Assert.equal(
          errorName,
          expected,
          "Retained handle rejects the operation"
        );
      }
    });
  }

  await SpecialPowers.pushPermissions([
    {
      type: "cookie",
      allow: Services.perms.ALLOW_ACTION,
      context: {
        url: IDP,
        originAttributes: provider.contentPrincipal.originAttributes,
      },
    },
  ]);
  try {
    approve();
    const original = await openFrame();
    await SpecialPowers.spawn(original, [name], async store => {
      const doc = content.document;
      Assert.ok(
        doc.effectiveStoragePrincipal.equals(doc.nodePrincipal),
        "The provider cookie exception selects its regular storage principal"
      );
      const page = content.wrappedJSObject;
      page.savedFactory = content.indexedDB;
      const request = page.savedFactory.open(store);
      page.savedDatabase = await new Promise((resolve, reject) => {
        request.onupgradeneeded = () =>
          request.result.createObjectStore("markers");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = page.savedDatabase.transaction("markers", "readwrite");
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        tx.objectStore("markers").put("original", "id");
      });
      page.savedStorage = content.caches;
      page.savedCache = await page.savedStorage.open(store);
      await page.savedCache.put("marker", new content.Response("original"));

      const stream = new content.TransformStream();
      page.bodyWriter = stream.writable.getWriter();
      page.savedCache.put("marker", new content.Response(stream.readable)).then(
        () => (page.cacheOutcome = "committed"),
        error => (page.cacheOutcome = error.name)
      );
      await page.bodyWriter.write(new content.Uint8Array([1, 2, 3]));

      const pending = page.savedDatabase.transaction("markers", "readwrite");
      const markers = pending.objectStore("markers");
      pending.onabort = () => (page.transactionOutcome = "aborted");
      pending.oncomplete = () => (page.transactionOutcome = "committed");
      const stopAt = content.performance.now() + 10_000;
      await new Promise((resolve, reject) => {
        const write = markers.put("pending", "id");
        write.onerror = () => reject(write.error);
        write.onsuccess = () => {
          function readAgain() {
            if (content.performance.now() < stopAt) {
              markers.get("id").onsuccess = readAgain;
            }
          }
          readAgain();
          resolve();
        };
      });

      await new Promise((resolve, reject) => {
        const deletion = page.savedFactory.deleteDatabase(store);
        deletion.onblocked = resolve;
        deletion.onsuccess = () => (page.deleteOutcome = "deleted");
        deletion.onerror = event => {
          event.preventDefault();
          page.deleteOutcome = deletion.error.name;
          reject(deletion.error);
        };
      });
    });

    Services.perms.removeFromPrincipal(top, type);
    await TestUtils.waitForCondition(
      () => !original.currentWindowGlobal.usingStorageAccess,
      "The original document observed revocation"
    );
    const outcome = await TestUtils.waitForCondition(
      () =>
        SpecialPowers.spawn(
          original,
          [],
          () => content.wrappedJSObject.transactionOutcome
        ),
      "The in-flight readwrite transaction settled after revocation"
    );
    Assert.equal(outcome, "aborted");
    await checkRevoked(original);

    approve();
    await SpecialPowers.spawn(original, [], async () => {
      await content.wrappedJSObject.bodyWriter.close();
    });
    for (const [key, expected] of [
      ["deleteOutcome", "AbortError"],
      ["cacheOutcome", "SecurityError"],
    ]) {
      const result = await TestUtils.waitForCondition(
        () =>
          SpecialPowers.spawn(original, [key], k => content.wrappedJSObject[k]),
        "The pending operation settled after revocation"
      );
      Assert.equal(result, expected, key);
    }
    const replacement = await openFrame();
    await SpecialPowers.spawn(replacement, [name], async store => {
      const cache = await content.caches.open(store);
      Assert.equal(await (await cache.match("marker")).text(), "original");
      const request = content.indexedDB.open(store);
      const db = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const read = db.transaction("markers").objectStore("markers").get("id");
        const marker = await new Promise((resolve, reject) => {
          read.onsuccess = () => resolve(read.result);
          read.onerror = () => reject(read.error);
        });
        Assert.equal(marker, "original");
      } finally {
        db.close();
      }
    });
    await checkRevoked(original);
  } finally {
    Services.perms.removeFromPrincipal(top, type);
    await BrowserTestUtils.removeTab(gBrowser.getTabForBrowser(browser));
    await SpecialPowers.spawn(provider, [name], async store => {
      await content.caches.delete(store);
      await new Promise((resolve, reject) => {
        const request = content.indexedDB.deleteDatabase(store);
        request.onsuccess = resolve;
        request.onerror = () => reject(request.error);
      });
    });
    await SpecialPowers.popPermissions();
  }
});

async function probeWorker(context, data) {
  return SpecialPowers.spawn(context, [data], async command => {
    const page = content.wrappedJSObject;
    if (command.command === "open") {
      page.storageWorker = new content.Worker("file_retainedWorkerStorage.js");
    }
    const worker = page.storageWorker;
    try {
      const reply = await new Promise((resolve, reject) => {
        worker.onmessage = event => resolve(event.data);
        worker.onerror = event => reject(new Error(event.message));
        worker.postMessage(Cu.cloneInto(command, content));
      });
      if (reply.error) {
        throw new Error(reply.error);
      }
      return reply.values;
    } finally {
      if (command.command === "close") {
        worker.terminate();
        delete page.storageWorker;
      }
    }
  });
}

add_task(async function retained_worker_storage_across_cookie_grants() {
  const provider = (await openTab(IDP + "?frame", 1)).linkedBrowser;
  const browser = (await openTab(RP + "?frame", 1)).linkedBrowser;
  const top = browser.contentPrincipal;
  const type = "3rdPartyStorage^https://example.net";
  const storeName = "worker-" + Services.uuid.generateUUID();
  const approve = () =>
    Services.perms.addFromPrincipal(
      top,
      type,
      Services.perms.ALLOW_ACTION,
      Services.perms.EXPIRE_SESSION,
      Date.now() + 600_000
    );
  const opened = [];
  try {
    approve();
    const id = await SpecialPowers.spawn(
      browser,
      [IDP + "?frame"],
      async url => {
        const frame = content.document.createElement("iframe");
        const loaded = new Promise(resolve => (frame.onload = resolve));
        frame.src = url;
        content.document.body.appendChild(frame);
        await loaded;
        return frame.browsingContext.id;
      }
    );
    const frame = BrowsingContext.get(id);
    const hasAccess = () =>
      SpecialPowers.spawn(frame, [], () => content.document.hasStorageAccess());
    Assert.ok(
      await hasAccess(),
      "The embedded document starts with cookie access"
    );
    for (const [context, marker, nest] of [
      [provider, "first-party", false],
      [frame, "partitioned", true],
    ]) {
      opened.push(context);
      await probeWorker(context, { command: "open", storeName, marker, nest });
    }
    for (const phase of ["initial", "revoked", "renewed"]) {
      if (phase === "revoked") {
        Services.perms.removeFromPrincipal(top, type);
        await TestUtils.waitForCondition(
          async () => !(await hasAccess()),
          "Wait for the embedded document to observe revocation"
        );
      } else if (phase === "renewed") {
        approve();
        await SpecialPowers.spawn(frame, [], async () => {
          content.document.notifyUserGestureActivation();
          await content.document.requestStorageAccess();
        });
        Assert.ok(
          await hasAccess(),
          "The embedded document regained cookie access"
        );
      }
      if (phase !== "initial") {
        await TestUtils.waitForCondition(
          async () => {
            const updated = await probeWorker(frame, { command: "updated" });
            return updated.every(Boolean);
          },
          "Both workers observed the " + phase + " permission"
        );
      }
      const partitioned = Array(6).fill("partitioned");
      Assert.deepEqual(
        await probeWorker(frame, { command: "read" }),
        [partitioned, partitioned],
        phase + " direct and nested worker storage"
      );
      Assert.deepEqual(
        await probeWorker(provider, { command: "read" }),
        [Array(6).fill("first-party")],
        phase + " provider storage"
      );
    }
  } finally {
    Services.perms.removeFromPrincipal(top, type);
    await Promise.all(
      opened.map(async context => {
        try {
          await probeWorker(context, { command: "close" });
        } finally {
          await SpecialPowers.spawn(context, [storeName], async name => {
            await content.caches.delete(name);
            await new Promise((resolve, reject) => {
              const request = content.indexedDB.deleteDatabase(name);
              request.onsuccess = resolve;
              request.onerror = () => reject(request.error);
            });
          });
        }
      })
    );
  }
});

add_task(async function parallel_containers_and_unrelated_close() {
  const first = await openTab(RP, 1);
  const second = await openTab(RP, 2);
  const a = first.linkedBrowser;
  const b = second.linkedBrowser;
  const { ALLOW_ACTION, UNKNOWN_ACTION } = Ci.nsIPermissionManager;

  await BrowserTestUtils.switchTab(gBrowser, first);
  const one = await startAttempt(a);
  Assert.strictEqual(await requestGrant(a), true);
  Assert.equal(grant(a), ALLOW_ACTION);
  Assert.equal(grant(b), UNKNOWN_ACTION);

  await BrowserTestUtils.switchTab(gBrowser, second);
  const two = await startAttempt(b);
  Assert.strictEqual(await requestGrant(b), true);
  const nextPopup = nextProviderPopup(a);
  await SpecialPowers.spawn(a, [IDP + "?popup"], url => {
    content.document.notifyUserGestureActivation();
    content.open(url, "_blank", "popup");
  });
  const unrelated = await nextPopup;
  await BrowserTestUtils.removeTab(unrelated.popupTab);
  Assert.equal(grant(a), ALLOW_ACTION);
  Assert.equal(grant(b), ALLOW_ACTION);

  await deliver(one.popup);
  Assert.equal(await one.result, "delivered");
  Assert.equal(grant(a), UNKNOWN_ACTION);
  Assert.equal(grant(b), ALLOW_ACTION);
  await TestUtils.waitForCondition(
    () =>
      SpecialPowers.spawn(a.browsingContext.children[0], [], async () => {
        return !(await content.document.hasStorageAccess());
      }),
    "The embedded provider loses access after credential delivery"
  );

  await BrowserTestUtils.removeTab(two.popupTab);
  Assert.equal(await two.result, "NetworkError");
  Assert.equal(grant(b), UNKNOWN_ACTION);
});

add_task(async function late_approval_after_abort_and_retry() {
  const tab = await openTab(RP, 3);
  const browser = tab.linkedBrowser;
  const first = await startAttempt(browser);
  await SpecialPowers.pushPrefEnv({
    set: [["dom.storage_access.prompt.testing", false]],
  });
  try {
    if (gBrowser.selectedTab !== tab) {
      await BrowserTestUtils.switchTab(gBrowser, tab);
    }
    await SimpleTest.promiseFocus(window);
    const shown = BrowserTestUtils.waitForEvent(
      PopupNotifications.panel,
      "popupshown"
    );
    const approval = requestGrant(browser);
    await shown;
    const prompt = PopupNotifications.getNotification(
      "storage-access",
      browser
    );
    Assert.ok(prompt);
    await abortAttempt(browser);
    Assert.equal(await first.result, "AbortError");
    const second = await startAttempt(browser);
    prompt.mainAction.callback();
    PopupNotifications.remove(prompt);
    Assert.equal(await approval, "NotAllowedError");
    Assert.equal(grant(browser), Ci.nsIPermissionManager.UNKNOWN_ACTION);
    await abortAttempt(browser);
    Assert.equal(await second.result, "AbortError");
  } finally {
    await SpecialPowers.popPrefEnv();
  }
});

add_task(async function abort_removes_approved_grant() {
  const tab = await openTab(RP, 4);
  const browser = tab.linkedBrowser;
  const attempt = await startAttempt(browser);
  Assert.strictEqual(await requestGrant(browser), true);
  Assert.equal(grant(browser), Ci.nsIPermissionManager.ALLOW_ACTION);
  await abortAttempt(browser);
  Assert.equal(await attempt.result, "AbortError");
  await TestUtils.waitForCondition(
    () => grant(browser) === Ci.nsIPermissionManager.UNKNOWN_ACTION,
    "Parent processes the abort and removes the grant"
  );
});

add_task(async function redirect_callback_after_launching_tab_closes() {
  const launch = await openTab(RP, 1);
  const receiver = await openTab(RP, 1);
  const browser = receiver.linkedBrowser;
  const channel = window.crypto.randomUUID();
  const callback = SpecialPowers.spawn(browser, [channel], async name => {
    const endpoint = new content.BroadcastChannel(name);
    content.document.documentElement.dataset.listening = "yes";
    return new Promise(resolve => {
      endpoint.onmessage = event => {
        endpoint.close();
        resolve(event.data);
      };
    });
  });
  await TestUtils.waitForCondition(
    () =>
      SpecialPowers.spawn(
        browser,
        [],
        () => content.document.documentElement.dataset.listening
      ),
    "The surviving tab has subscribed to the relying party's callback"
  );
  const providerURL = IDP + "?first-party";
  const newTab = BrowserTestUtils.waitForNewTab(gBrowser, providerURL, true);
  await SpecialPowers.spawn(launch.linkedBrowser, [providerURL], url => {
    content.document.notifyUserGestureActivation();
    content.open(url, "_blank", "noopener");
  });
  const provider = await newTab;
  registerCleanupFunction(
    () => provider.parentNode && BrowserTestUtils.removeTab(provider)
  );
  await BrowserTestUtils.removeTab(launch);
  const returning = BrowserTestUtils.browserLoaded(
    provider.linkedBrowser,
    false,
    url => url.startsWith(RP + "?callback")
  );
  await SpecialPowers.spawn(
    provider.linkedBrowser,
    [IDP + "?redirect#" + channel],
    url => {
      content.location.assign(url);
    }
  );
  await returning;
  Assert.equal(await callback, "callback received");
  Assert.equal(grant(browser), Ci.nsIPermissionManager.UNKNOWN_ACTION);
  Assert.equal(
    Services.perms.testExactPermissionFromPrincipal(
      browser.contentPrincipal,
      "3rdPartyStorage^https://example.net"
    ),
    Ci.nsIPermissionManager.UNKNOWN_ACTION
  );
});

add_task(async function receiver_completes_fedcm_after_launcher_closes() {
  const launcher = await openTab(RP, 3);
  const receiverURL = RP + "?receive";
  const opened = BrowserTestUtils.waitForNewTab(gBrowser, receiverURL, true);
  await SpecialPowers.spawn(launcher.linkedBrowser, [receiverURL], url => {
    content.document.notifyUserGestureActivation();
    content.open(url, "_blank", "noopener");
  });
  const receiver = await opened;
  registerCleanupFunction(
    () => receiver.parentNode && BrowserTestUtils.removeTab(receiver)
  );
  const browser = receiver.linkedBrowser;
  const attempt = await startAttempt(browser);
  Assert.strictEqual(await requestGrant(browser), true);
  await BrowserTestUtils.removeTab(launcher);
  Assert.equal(grant(browser), Ci.nsIPermissionManager.ALLOW_ACTION);
  await deliver(attempt.popup);
  Assert.equal(await attempt.result, "delivered");
  Assert.equal(grant(browser), Ci.nsIPermissionManager.UNKNOWN_ACTION);
});

add_task(async function survivor_starts_a_fresh_fedcm_request() {
  const owner = await openTab(RP, 2);
  const survivor = await openTab(RP, 2);
  await BrowserTestUtils.switchTab(gBrowser, owner);
  const first = await startAttempt(owner.linkedBrowser);
  Assert.strictEqual(await requestGrant(owner.linkedBrowser), true);
  const browser = survivor.linkedBrowser;
  Assert.equal(grant(browser), Ci.nsIPermissionManager.ALLOW_ACTION);
  // Destroying the content window may also disconnect the pending spawn.
  first.result.catch(() => {});
  BrowserTestUtils.removeTab(owner);
  await TestUtils.waitForCondition(
    () => grant(browser) === Ci.nsIPermissionManager.UNKNOWN_ACTION,
    "Losing the receiving document releases its grant while a sibling tab stays open"
  );
  const retry = await startAttempt(browser);
  Assert.strictEqual(await requestGrant(browser), true);
  if (first.popupTab.parentNode) {
    BrowserTestUtils.removeTab(first.popupTab);
  }
  Assert.equal(grant(browser), Ci.nsIPermissionManager.ALLOW_ACTION);
  await deliver(retry.popup);
  Assert.equal(await retry.result, "delivered");
  Assert.equal(grant(browser), Ci.nsIPermissionManager.UNKNOWN_ACTION);
});

add_task(async function replacing_the_requesting_document_releases_grant() {
  const owner = await openTab(RP, 2);
  const browser = owner.linkedBrowser;
  const original = await startAttempt(browser);
  original.result.catch(() => {});
  Assert.strictEqual(await requestGrant(browser), true);

  const replacement = RP + "?replacement";
  const loaded = BrowserTestUtils.browserLoaded(browser, false, replacement);
  BrowserTestUtils.startLoadingURIString(browser, replacement);
  await loaded;
  await TestUtils.waitForCondition(
    () => grant(browser) === Ci.nsIPermissionManager.UNKNOWN_ACTION,
    "Replacing the document in the same tab releases its request's grant"
  );

  const next = await startAttempt(browser);
  Assert.strictEqual(await requestGrant(browser), true);
  if (original.popupTab.parentNode) {
    await BrowserTestUtils.removeTab(original.popupTab);
  }
  Assert.equal(grant(browser), Ci.nsIPermissionManager.ALLOW_ACTION);
  await deliver(next.popup);
  Assert.equal(await next.result, "delivered");
  Assert.equal(grant(browser), Ci.nsIPermissionManager.UNKNOWN_ACTION);
});
