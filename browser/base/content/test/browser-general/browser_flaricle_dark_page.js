/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_dark_page_paint() {
  await SpecialPowers.pushPrefEnv({
    set: [["layout.css.prefers-color-scheme.content-override", 0]],
  });
  const url =
    getRootDirectory(gTestPath).replace(
      "chrome://mochitests/content",
      "https://example.com"
    ) + "file_flaricle_dark_page.html";

  for (const [mode, ink, paper] of [
    ["light", 255, 0],
    ["native", 238, 22],
    ["custom", 221, 32],
  ]) {
    await BrowserTestUtils.withNewTab(url + "?" + mode, async browser => {
      const global = browser.browsingContext.currentWindowGlobal;
      const rect = new DOMRect(0, 0, 80, 40);
      const pixels = await TestUtils.waitForCondition(async () => {
        const image = await global.drawSnapshot(rect, 1, "white");
        const ctx = new OffscreenCanvas(80, 40).getContext("2d");
        ctx.drawImage(image, 0, 0);
        image.close();

        // Sampling the glyph area tolerates platform differences in font rasterization.
        const glyph = ctx.getImageData(0, 0, 40, 40).data;
        let foreground = 0;
        for (let i = 0; i < glyph.length; i += 4) {
          foreground = Math.max(foreground, glyph[i]);
        }
        const background = ctx.getImageData(70, 10, 1, 1).data[0];
        return Math.abs(foreground - ink) <= 3 &&
          Math.abs(background - paper) <= 3
          ? { foreground, background }
          : null;
      }, "Paints readable ink and background for " + mode);
      Assert.greater(
        pixels.foreground,
        pixels.background,
        mode + " paints light text on a dark background"
      );
      if (mode == "light") {
        await SpecialPowers.pushPrefEnv({
          set: [["layout.css.prefers-color-scheme.content-override", 1]],
        });
        await SpecialPowers.spawn(browser, [], async () => {
          await ContentTaskUtils.waitForCondition(
            () =>
              content.getComputedStyle(content.document.documentElement)
                .filter == "none",
            "Light appearance restores the original page"
          );
        });
        await SpecialPowers.popPrefEnv();
      }
    });
  }
});
