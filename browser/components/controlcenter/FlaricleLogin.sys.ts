/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const RULES_PREF = "browser.flaricle.loginCookies";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

interface LoginBrowser {
  contentPrincipal: nsIPrincipal;
  browsingContext: CanonicalBrowsingContext;
  securityUI: { state: number };
}

function loginCookie(browser: LoginBrowser) {
  const rules = Services.prefs.getStringPref(RULES_PREF, "");
  if (!rules) {
    return null;
  }

  const principal = browser.contentPrincipal;
  const { STATE_IS_SECURE, STATE_IS_BROKEN, STATE_CERT_USER_OVERRIDDEN } =
    Ci.nsIWebProgressListener;
  const state = browser.securityUI.state;
  if (
    !principal?.isContentPrincipal ||
    !principal.URI.schemeIs("https") ||
    principal.URI.port !== -1 ||
    !(state & STATE_IS_SECURE) ||
    state & (STATE_IS_BROKEN | STATE_CERT_USER_OVERRIDDEN)
  ) {
    return null;
  }

  const attrs = principal.originAttributes;
  if (attrs.privateBrowsingId || attrs.partitionKey) {
    return null;
  }

  let name: unknown;
  try {
    name = JSON.parse(rules)?.[principal.originNoSuffix];
  } catch {
    return null;
  }
  if (typeof name !== "string" || !/^__Host-[A-Za-z0-9_-]+$/.test(name)) {
    return null;
  }

  const policy = Services.perms.testPermissionFromPrincipal(
    principal,
    "cookie"
  );
  if (
    policy === Ci.nsICookiePermission.ACCESS_SESSION ||
    policy === Ci.nsIPermissionManager.DENY_ACTION ||
    Services.cookies.getCookieBehavior(false) ===
      Ci.nsICookieService.BEHAVIOR_REJECT ||
    (Services.prefs.getBoolPref("privacy.sanitize.sanitizeOnShutdown", false) &&
      Services.prefs.getBoolPref(
        "privacy.clearOnShutdown_v2.cookiesAndStorage",
        true
      ))
  ) {
    return null;
  }

  const host = principal.URI.asciiHost;
  return Services.cookies
    .getCookiesFromHost(host, attrs)
    .find(
      cookie =>
        cookie.name === name &&
        cookie.host === host &&
        !cookie.isDomain &&
        cookie.path === "/" &&
        cookie.isHttpOnly &&
        cookie.isSecure &&
        cookie.schemeMap === Ci.nsICookie.SCHEME_HTTPS &&
        !cookie.isPartitioned &&
        cookie.isSession &&
        cookie.expiry > Date.now() &&
        cookie.value.length > 0
    );
}

export function loginOffer(browser: LoginBrowser) {
  const windowGlobal = browser.browsingContext?.currentWindowGlobal;
  const cookie = windowGlobal && loginCookie(browser);
  if (!cookie) {
    return null;
  }

  return (selected: LoginBrowser) => {
    if (
      selected !== browser ||
      selected.browsingContext?.currentWindowGlobal !== windowGlobal
    ) {
      return false;
    }
    const current = loginCookie(selected);
    if (
      !current ||
      current.name !== cookie.name ||
      current.creationTime !== cookie.creationTime ||
      current.updateTime !== cookie.updateTime ||
      current.value !== cookie.value
    ) {
      return false;
    }

    const validation = Services.cookies.add(
      current.host,
      current.path,
      current.name,
      current.value,
      current.isSecure,
      current.isHttpOnly,
      false,
      Math.min(current.expiry, Date.now() + WEEK_MS),
      current.originAttributes,
      current.sameSite,
      current.schemeMap,
      false
    );
    return validation.result === Ci.nsICookieValidation.eOK;
  };
}

export function bindLoginButton(
  button: Element,
  selectedBrowser: () => LoginBrowser,
  dismiss: () => void
) {
  const view = button.closest("panelview")!;
  let accept: ReturnType<typeof loginOffer> = null;
  view.addEventListener("ViewShowing", () => {
    accept = loginOffer(selectedBrowser());
    if (accept) {
      button.removeAttribute("hidden");
    } else {
      button.setAttribute("hidden", "true");
    }
  });
  view.addEventListener("ViewHiding", () => {
    accept = null;
    button.setAttribute("hidden", "true");
  });
  button.addEventListener("command", (event: Event) => {
    if (event.isTrusted && accept) {
      accept(selectedBrowser());
      accept = null;
      dismiss();
    }
  });
}
