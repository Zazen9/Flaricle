/* Any copyright is dedicated to the Public Domain.
   http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(
  async function remember_login_honors_site_policy_and_earlier_expiration() {
    const name = "__Host-login";
    const url = "https://example.org";
    const expiry = Date.now() + 120000;
    await SpecialPowers.pushPrefEnv({
      set: [["browser.flaricle.loginCookies", JSON.stringify({ [url]: name })]],
    });
    Services.cookies.add(
      "example.org",
      "/",
      name,
      "fixture",
      true,
      true,
      true,
      expiry,
      {},
      Ci.nsICookie.SAMESITE_LAX,
      Ci.nsICookie.SCHEME_HTTPS
    );
    registerCleanupFunction(() =>
      Services.cookies.remove("example.org", name, "/", {})
    );
    await BrowserTestUtils.withNewTab(url, async browser => {
      const principal = browser.contentPrincipal;
      Services.perms.addFromPrincipal(
        principal,
        "cookie",
        Ci.nsICookiePermission.ACCESS_SESSION
      );
      try {
        await openIdentityPopup();
        Assert.ok(
          document.getElementById("identity-popup-remember-login").hidden
        );
        await closeIdentityPopup();
      } finally {
        Services.perms.removeFromPrincipal(principal, "cookie");
      }
      await openIdentityPopup();
      const button = document.getElementById("identity-popup-remember-login");
      Assert.ok(BrowserTestUtils.isVisible(button));
      const hidden = BrowserTestUtils.waitForPopupEvent(
        gIdentityHandler._identityPopup,
        "hidden"
      );
      EventUtils.synthesizeMouseAtCenter(button, {}, window);
      await hidden;
      const cookie = Services.cookies
        .getCookiesFromHost("example.org", {})
        .find(c => c.name === name);
      Assert.ok(!cookie.isSession);
      Assert.equal(cookie.expiry, expiry);
    });
  }
);
