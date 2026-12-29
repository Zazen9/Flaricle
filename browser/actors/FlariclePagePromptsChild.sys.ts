/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const cookieRoots = [
  "#onetrust-banner-sdk",
  "#CybotCookiebotDialog",
  "#didomi-host",
  ".cky-consent-container",
  ".fc-consent-root",
  "#cookie-banner",
  "#cookie-consent",
  "#onetrust-pc-sdk",
  "#cookie-settings",
  ".cookie-consent",
  ".cookie-notice",
  ".cookie-banner",
  ".cookie-consent-banner",
].join(",");
const dialogs =
  'dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]';
const subscriptionRoots = [
  ".subscription-modal",
  ".subscription-overlay",
  "#subscription-overlay",
  ".paywall-modal",
  "#paywall-modal",
  ".paywall-overlay",
  "#paywall-overlay",
  ".paywall-dialog",
  "#paywall-dialog",
].join(",");
const roots = [cookieRoots, subscriptionRoots, dialogs].join(",");
const controls = 'button,[role="button"],input[type="button"]';
const knownReject = [
  "#onetrust-banner-sdk #onetrust-reject-all-handler",
  "#CybotCookiebotDialog #CybotCookiebotDialogBodyButtonDecline",
  "#didomi-host #didomi-notice-disagree-button",
  ".cky-consent-container .cky-btn-reject",
  ".fc-consent-root .fc-cta-do-not-consent",
].join(",");
const reject =
  /^(?:(?:reject|decline|deny)(?: all(?: cookies)?| (?:all )?(?:optional|non[- ]essential)(?: cookies)?)?|(?:accept |allow |use |continue with )?(?:only (?:essential|necessary)(?: cookies)?|(?:essential|necessary)(?: cookies)? only)|do not consent|i do not consent|continue without accepting|tout refuser|alle ablehnen|rechazar (?:todo|todas las cookies)|rifiuta tutto|rejeitar (?:tudo|todos)|alles weigeren)$/i;
const manage =
  /^(?:(?:manage|customi[sz]e|change) (?:cookie |consent |privacy )?(?:preferences|settings|choices)|cookie settings|manage cookies|more options)$/i;
const dismiss =
  /^(?:close(?: (?:dialog|overlay))?|dismiss|no thanks|not now|continue without subscribing|[×✕])$/i;

const subscriptionGate =
  /\b(?:subscribe|sign up for a subscription)(?: now)? to (?:continue|(?:keep )?read(?:ing)?|unlock)\b|\b(?:subscribers? only|subscription required|subscriber.exclusive)\b/i;

function label(el: Element) {
  return (
    el.getAttribute("aria-label") ||
    el.getAttribute("title") ||
    (el.localName === "input" ? el.getAttribute("value") : el.textContent) ||
    ""
  )
    .trim()
    .replace(/\s+/g, " ");
}

export class FlariclePagePromptsChild extends JSWindowActorChild {
  #observer?: MutationObserver;
  #pending = new Set<Element>();
  #clicked = new WeakSet<Element>();
  #managed = new WeakSet<Element>();
  #timer?: number;

  handleEvent({ type, target }: Event) {
    const doc = this.document;
    if (!doc || target !== doc || doc.contentType !== "text/html") {
      return;
    }
    if (type === "pagehide") {
      this.#stop();
      return;
    }
    if (this.#observer || !doc.documentElement) {
      return;
    }
    const win = this.contentWindow as Window & {
      MutationObserver: typeof MutationObserver;
    };
    this.#observer = new win.MutationObserver(records => {
      for (const record of records) {
        const el =
          record.target?.nodeType === 1
            ? (record.target as Element)
            : record.target?.parentElement;
        const prompt = el?.closest(roots);
        if (prompt) {
          this.#pending.add(prompt);
        }
        for (const node of record.addedNodes) {
          if (node?.nodeType === 1) {
            this.#collect(node as Element);
          }
        }
      }
      this.#schedule();
    });
    this.#observer.observe(doc.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        "id",
        "role",
        "open",
        "aria-modal",
        "aria-label",
        "hidden",
        "disabled",
        "aria-hidden",
        "aria-disabled",
        "class",
        "style",
      ],
    });
    this.#collect(doc.documentElement);
    this.#schedule();
  }

  #collect(el: Element) {
    if (el.matches(roots)) {
      this.#pending.add(el);
    }
    for (const prompt of el.querySelectorAll(roots)) {
      this.#pending.add(prompt);
    }
  }

  #schedule() {
    if (!this.#pending.size || this.#timer !== undefined) {
      return;
    }
    this.#timer = this.contentWindow!.setTimeout(() => {
      this.#timer = undefined;
      const cookies = Services.prefs.getBoolPref(
        "browser.flaricle.pagePrompts.rejectOptionalCookies"
      );
      const subscriptions = Services.prefs.getBoolPref(
        "browser.flaricle.pagePrompts.dismissSubscriptions"
      );
      for (const prompt of this.#pending) {
        if (
          !prompt.isConnected ||
          prompt.closest('[hidden],[inert],[aria-hidden="true"]')
        ) {
          continue;
        }
        const description = prompt.getAttribute("aria-label") || "";
        const heading =
          prompt.querySelector('h1,h2,h3,[role="heading"]')?.textContent || "";
        const text =
          description +
          " " +
          heading +
          " " +
          (prompt.textContent || "").slice(0, 1000);
        const cookiePrompt =
          !!prompt.closest(cookieRoots) || /\bcookies?\b/i.test(text);
        const subscriptionPrompt =
          !!prompt.closest(subscriptionRoots) ||
          (prompt.matches(dialogs) &&
            (subscriptionGate.test(text) ||
              /\b(?:subscribe|subscription|subscriber.only)\b/i.test(
                description + " " + heading
              ) ||
              /\b(?:subscribe to (?:read|continue)|continue without subscribing)\b/i.test(
                text
              )));
        if (!(cookiePrompt ? cookies : subscriptions && subscriptionPrompt)) {
          continue;
        }
        let dismissed = false;
        let preferences: HTMLElement | undefined;
        for (const button of prompt.querySelectorAll<HTMLElement>(controls)) {
          if (
            button.closest(roots) !== prompt ||
            this.#clicked.has(button) ||
            button.namespaceURI !== "http://www.w3.org/1999/xhtml" ||
            button.closest(
              '[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"],a[href]'
            ) ||
            button.matches(
              ':disabled,button[type="reset"],button[type="submit"],button[form]:not([type="button"]),form button:not([type="button"])'
            ) ||
            !button.checkVisibility({
              visibilityProperty: true,
              opacityProperty: true,
            })
          ) {
            continue;
          }
          const action = label(button);
          if (cookiePrompt && manage.test(action)) {
            preferences ??= button;
          }
          if (
            cookiePrompt
              ? reject.test(action) ||
                (button.matches(knownReject) &&
                  !/\b(?:accept|agree|allow|enable)\b/i.test(action))
              : dismiss.test(action)
          ) {
            this.#clicked.add(button);
            button.click();
            dismissed = true;
            break;
          }
        }

        if (!dismissed && preferences && !this.#managed.has(prompt)) {
          this.#managed.add(prompt);
          preferences.click();
        }

        if (
          !cookiePrompt &&
          !dismissed &&
          (prompt.matches(subscriptionRoots) || subscriptionGate.test(text)) &&
          !prompt.matches("html,body,main,article") &&
          !prompt.querySelector("main,article,[role=main]")
        ) {
          if (
            prompt.localName === "dialog" &&
            prompt.namespaceURI === "http://www.w3.org/1999/xhtml"
          ) {
            (prompt as HTMLDialogElement).close();
          } else {
            prompt.remove();
          }
        }
      }
      this.#pending.clear();
    }, 0);
  }

  didDestroy() {
    this.#stop();
  }

  #stop() {
    this.#observer?.disconnect();
    this.#observer = undefined;
    if (this.#timer !== undefined) {
      this.contentWindow?.clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    this.#pending.clear();
  }
}
