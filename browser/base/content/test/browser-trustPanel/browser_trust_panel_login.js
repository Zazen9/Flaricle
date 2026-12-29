/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const ROOT = "https://example.com";
const RULES = "browser.flaricle.loginCookies";
const NAME = "__Host-session";
const CART = "__Host-cart";

function setCookie(name, value, attrs = {}, httpOnly = true) {
  const validation = Services.cookies.add(
    "example.com",
    "/",
    name,
    value,
    true,
    httpOnly,
    true,
    Date.now() + 10 * 24 * 60 * 60 * 1000,
    attrs,
    Ci.nsICookie.SAMESITE_STRICT,
    Ci.nsICookie.SCHEME_HTTPS
  );
  Assert.equal(validation.result, Ci.nsICookieValidation.eOK);
}

function getCookie(name, attrs = {}) {
  return Services.cookies
    .getCookiesFromHost("example.com", attrs)
    .find(cookie => cookie.name === name);
}

function clearCookies(attrs = {}) {
  for (const name of [NAME, CART]) {
    Services.cookies.remove("example.com", name, "/", attrs);
  }
}

add_setup(async function () {
  registerCleanupFunction(() => {
    clearCookies();
    clearCookies({ userContextId: 1 });
  });
});

add_task(async function ambiguous_and_script_cookies_are_ignored() {
  setCookie(NAME, "login");
  setCookie(CART, "cart");
  await BrowserTestUtils.withNewTab(ROOT, async () => {
    for (const rules of [
      "",
      "invalid",
      JSON.stringify({ "https://other.example.com": NAME }),
    ]) {
      await SpecialPowers.pushPrefEnv({ set: [[RULES, rules]] });
      await UrlbarTestUtils.openTrustPanel(window);
      for (const suffix of ["", "-redesign"]) {
        Assert.ok(
          document.getElementById("trustpanel-remember-login" + suffix).hidden
        );
      }
      await UrlbarTestUtils.closeTrustPanel(window);
      await SpecialPowers.popPrefEnv();
    }
    Assert.ok(getCookie(NAME).isSession);
    Assert.ok(getCookie(CART).isSession);
    setCookie(NAME, "script", {}, false);
    const { loginOffer } = ChromeUtils.importESModule(
      "resource:///modules/FlaricleLogin.sys.mjs"
    );
    await SpecialPowers.pushPrefEnv({
      set: [[RULES, JSON.stringify({ [ROOT]: NAME })]],
    });
    Assert.equal(loginOffer(gBrowser.selectedBrowser), null);
    await SpecialPowers.popPrefEnv();
  });
  clearCookies();
});

for (const redesign of [false, true]) {
  add_task(async function remember_only_the_selected_session() {
    await SpecialPowers.pushPrefEnv({
      set: [
        [RULES, JSON.stringify({ [ROOT]: NAME })],
        ["browser.protectionsPanelRedesign.enabled", redesign],
      ],
    });
    const attrs = { userContextId: 1 };
    setCookie(NAME, "ordinary");
    setCookie(NAME, "work", attrs);
    setCookie(CART, "cart", attrs);
    const tab = await BrowserTestUtils.openNewForegroundTab({
      gBrowser,
      opening() {
        gBrowser.selectedTab = BrowserTestUtils.addTab(gBrowser, ROOT, attrs);
      },
    });
    try {
      await UrlbarTestUtils.openTrustPanel(window);
      const button = document.getElementById(
        redesign
          ? "trustpanel-remember-login-redesign"
          : "trustpanel-remember-login"
      );
      Assert.ok(BrowserTestUtils.isVisible(button));
      const hidden = BrowserTestUtils.waitForPopupEvent(
        document.getElementById("trustpanel-popup"),
        "hidden"
      );
      EventUtils.synthesizeMouseAtCenter(button, {}, window);
      await hidden;

      const remembered = getCookie(NAME, attrs);
      Assert.ok(!remembered.isSession);
      Assert.equal(remembered.value, "work");
      Assert.ok(remembered.isHttpOnly && remembered.isSecure);
      Assert.equal(remembered.sameSite, Ci.nsICookie.SAMESITE_STRICT);
      Assert.lessOrEqual(
        remembered.expiry,
        Date.now() + 7 * 24 * 60 * 60 * 1000
      );
      Assert.ok(getCookie(CART, attrs).isSession);
      Assert.ok(getCookie(NAME).isSession);
    } finally {
      BrowserTestUtils.removeTab(tab);
      clearCookies();
      clearCookies(attrs);
      await SpecialPowers.popPrefEnv();
    }
  });
}

add_task(async function stale_offers_and_private_windows() {
  const { loginOffer } = ChromeUtils.importESModule(
    "resource:///modules/FlaricleLogin.sys.mjs"
  );
  await SpecialPowers.pushPrefEnv({
    set: [[RULES, JSON.stringify({ [ROOT]: NAME })]],
  });
  await BrowserTestUtils.withNewTab(ROOT, async browser => {
    setCookie(NAME, "initial");
    const beforeRotation = loginOffer(browser);
    setCookie(NAME, "replacement");
    Assert.ok(!beforeRotation(browser));
    Assert.ok(getCookie(NAME).isSession);
    const beforeLogout = loginOffer(browser);
    clearCookies();
    Assert.ok(!beforeLogout(browser));
    Assert.equal(getCookie(NAME), undefined);
  });

  const win = await BrowserTestUtils.openNewBrowserWindow({ private: true });
  try {
    await BrowserTestUtils.withNewTab(
      { gBrowser: win.gBrowser, url: ROOT },
      async browser => {
        const attrs = { privateBrowsingId: 1 };
        setCookie(NAME, "private", attrs);
        Assert.equal(loginOffer(browser), null);
        Assert.ok(getCookie(NAME, attrs).isSession);
        clearCookies(attrs);
      }
    );
  } finally {
    await BrowserTestUtils.closeWindow(win);
  }
});
