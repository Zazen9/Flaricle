# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

from urllib.parse import urlsplit

from marionette_harness import MarionetteTestCase


class TestSiteCookieRestart(MarionetteTestCase):
    def test_remember_only_relying_site_in_selected_container(self):
        def chrome(script):
            with self.marionette.using_context(self.marionette.CONTEXT_CHROME):
                return self.marionette.execute_script(
                    """
                    const name = "__Host-sid";
                    const sites = [
                      ["relying.example", 1], ["provider.example", 1],
                      ["relying.example", 2], ["relying.example", 0],
                    ];
                    """ + script
                )

        def remaining():
            return chrome(
                """
                return sites.map(([host, userContextId]) => {
                  const cookies = Services.cookies.getCookiesFromHost(host, { userContextId });
                  return cookies.filter(c => c.name === name || c.name === "__Host-cart")
                    .map(c => [c.name, c.value, c.isSession]);
                });
                """
            )

        cleanup = """
            for (const [host, userContextId] of sites) {
              for (const key of [name, "__Host-cart"]) {
                Services.cookies.remove(host, key, "/", { userContextId });
              }
            }
        """
        prefs = {
            "browser.flaricle.loginCookies": (
                '{"https://relying.example":"__Host-sid",'
                '"https://provider.example":"__Host-sid"}'
            ),
            "browser.sessionstore.privacy_level": 2,
        }
        with self.marionette.using_prefs(prefs):
            try:
                self.marionette.navigate("about:blank")
                self.assertTrue(
                    chrome(
                        """
                        const { loginOffer } = ChromeUtils.importESModule(
                          "resource:///modules/FlaricleLogin.sys.mjs"
                        );
                        for (const [host, userContextId] of sites) {
                          for (const key of [name, "__Host-cart"]) {
                            Services.cookies.add(host, "/", key, host + userContextId,
                              true, true, true, Date.now() + 3600000, { userContextId },
                              Ci.nsICookie.SAMESITE_LAX, Ci.nsICookie.SCHEME_HTTPS);
                          }
                        }
                        const browser = {
                          contentPrincipal: Services.scriptSecurityManager.createContentPrincipal(
                            Services.io.newURI("https://relying.example/"), { userContextId: 1 }
                          ),
                          securityUI: { state: Ci.nsIWebProgressListener.STATE_IS_SECURE },
                          browsingContext: { currentWindowGlobal: {} },
                        };
                        return loginOffer(browser)?.(browser) ?? false;
                        """
                    )
                )
                self.assertEqual([len(group) for group in remaining()], [2] * 4)
                self.marionette.restart()
                self.assertEqual(
                    remaining(),
                    [[["__Host-sid", "relying.example1", False]], [], [], []],
                )
                chrome(cleanup)
                self.marionette.restart()
                self.assertEqual(remaining(), [[], [], [], []])
            finally:
                chrome(cleanup)

    def test_persistent_sessions_and_site_specific_logout(self):
        fixture = urlsplit(self.marionette.absolute_url("test.html"))
        if fixture.hostname not in {"localhost", "127.0.0.1"}:
            self.skipTest("Requires the desktop loopback fixture server")
        sites = [
            fixture._replace(netloc=f"{host}:{fixture.port}").geturl()
            for host in ("localhost", "127.0.0.1")
        ]
        cookie = "flaricleSessionMarker"

        def read_sessions():
            values = []
            for site in sites:
                self.marionette.navigate(site)
                entry = self.marionette.get_cookie(cookie)
                values.append(entry["value"] if entry else None)
            return values

        try:
            for site, marker in zip(sites, ("provider", "relyingParty")):
                self.marionette.navigate(site)
                self.marionette.execute_script(
                    "document.cookie = arguments[0] + '; Max-Age=3600; Path=/'",
                    [f"{cookie}={marker}"],
                )
            self.marionette.navigate("about:blank")
            self.marionette.restart()
            self.assertEqual(read_sessions(), ["provider", "relyingParty"])

            self.marionette.delete_cookie(cookie)
            self.marionette.navigate("about:blank")
            self.marionette.restart()
            self.assertEqual(read_sessions(), ["provider", None])
        finally:
            for site in sites:
                self.marionette.navigate(site)
                self.marionette.delete_cookie(cookie)
