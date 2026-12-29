/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const fixture =
  getRootDirectory(gTestPath).replace(
    "chrome://mochitests/content",
    "https://example.org"
  ) + "page_prompts.html";

add_task(async function reject_optional_and_close_subscription() {
  await BrowserTestUtils.withNewTab(fixture, async browser => {
    await SpecialPowers.spawn(browser, [], async () => {
      const doc = content.document;
      await ContentTaskUtils.waitForCondition(
        () => doc.querySelector("#essential").dataset.clicked,
        "Selected essential cookies"
      );
      const dialog = doc.createElement("dialog");
      const heading = doc.createElement("h2");
      heading.textContent = "Subscribe to continue";
      const close = doc.createElement("button");
      close.textContent = "Not now";
      close.addEventListener("click", () => dialog.close(), { once: true });
      dialog.append(heading, close);
      doc.body.append(dialog);
      dialog.showModal();
      await ContentTaskUtils.waitForCondition(
        () => !dialog.open,
        "Dismissed the subscription prompt"
      );
      for (const selector of ["#accept", "#ambiguous", "#unrelated button"]) {
        Assert.ok(!doc.querySelector(selector).dataset.clicked, selector);
      }
    });
  });
});

add_task(async function remove_subscription_walls_without_close_controls() {
  await BrowserTestUtils.withNewTab(fixture, async browser => {
    await SpecialPowers.spawn(browser, [], async () => {
      const doc = content.document;
      const article = doc.body.appendChild(doc.createElement("article"));
      article.textContent = "Article supplied by the publisher";
      const settings = doc.body.appendChild(doc.createElement("dialog"));
      settings.textContent = "Manage your subscription";
      settings.show();
      const wall = doc.body.appendChild(doc.createElement("dialog"));
      wall.textContent = "Subscription required";
      wall.showModal();
      await ContentTaskUtils.waitForCondition(
        () => !wall.open,
        "Released the modal dialog"
      );
      const overlay = doc.body.appendChild(doc.createElement("aside"));
      overlay.id = "paywall-overlay";
      await ContentTaskUtils.waitForCondition(
        () => !overlay.isConnected,
        "Removed the custom overlay"
      );
      Assert.ok(article.isConnected, "Kept the delivered article");
      Assert.ok(settings.open, "Kept the subscription management dialog");
    });
  });
});

add_task(async function reject_after_managing_preferences() {
  await BrowserTestUtils.withNewTab(fixture, async browser => {
    await SpecialPowers.spawn(browser, [], async () => {
      const doc = content.document;
      const prompt = doc.createElement("div");
      prompt.id = "onetrust-banner-sdk";
      const accept = doc.createElement("button");
      accept.id = "onetrust-reject-all-handler";
      accept.textContent = "Accept all cookies";
      const manage = doc.createElement("button");
      manage.textContent = "Manage preferences";
      const reject = doc.createElement("button");
      reject.textContent = "Reject non-essential cookies";
      manage.addEventListener("click", () => prompt.append(reject));
      prompt.append(accept, manage);
      doc.body.append(prompt);
      await ContentTaskUtils.waitForCondition(
        () => reject.dataset.clicked,
        "Rejected non-essential cookies on the second screen"
      );
      Assert.ok(
        !accept.dataset.clicked,
        "Never accepted the misleading control"
      );
    });
  });
});

add_task(async function independent_preferences() {
  await SpecialPowers.pushPrefEnv({
    set: [["browser.flaricle.pagePrompts.rejectOptionalCookies", false]],
  });
  await BrowserTestUtils.withNewTab(fixture, async browser => {
    await SpecialPowers.spawn(browser, [], async () => {
      const doc = content.document;
      const overlay = doc.createElement("aside");
      overlay.className = "subscription-overlay";
      doc.body.append(overlay);
      await ContentTaskUtils.waitForCondition(() => !overlay.isConnected);
      Assert.ok(!doc.querySelector("#essential").dataset.clicked);
    });
  });
  await SpecialPowers.popPrefEnv();
  await SpecialPowers.pushPrefEnv({
    set: [["browser.flaricle.pagePrompts.dismissSubscriptions", false]],
  });
  await BrowserTestUtils.withNewTab(fixture, async browser => {
    await SpecialPowers.spawn(browser, [], async () => {
      const doc = content.document;
      const overlay = doc.body.appendChild(doc.createElement("aside"));
      overlay.className = "subscription-overlay";
      const prompt = doc.body.appendChild(doc.createElement("div"));
      prompt.className = "cookie-banner";
      const button = prompt.appendChild(doc.createElement("button"));
      button.textContent = "Decline all";
      await ContentTaskUtils.waitForCondition(() => button.dataset.clicked);
      Assert.ok(overlay.isConnected);
    });
  });
  await SpecialPowers.popPrefEnv();
});
