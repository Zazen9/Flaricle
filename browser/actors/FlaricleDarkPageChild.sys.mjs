/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

export class FlaricleDarkPageChild extends JSWindowActorChild {
  #query;
  #sheet;
  #paletteObserver;
  #utils;

  handleEvent({ type, target }) {
    if (target != this.document || this.document.contentType != "text/html") {
      return;
    }
    if (type != "pagehide") {
      if (this.#query) {
        this.#update();
        return;
      }
      this.#utils = this.contentWindow.windowUtils;
      this.#query = this.contentWindow.matchMedia(
        "screen and (prefers-color-scheme: dark) and (forced-colors: none)"
      );
      this.#query.addEventListener("change", this.#update);
      const doc = this.document;
      this.#paletteObserver = new this.contentWindow.MutationObserver(
        this.#update
      );
      for (const element of [doc.documentElement, doc.body]) {
        if (element) {
          this.#paletteObserver.observe(element, {
            attributes: true,
            attributeFilter: ["style", "class", "data-theme", "bgcolor"],
          });
        }
      }
      this.#update();
    } else {
      this.#stop();
    }
  }

  didDestroy() {
    this.#stop();
  }

  #stop() {
    this.#paletteObserver?.disconnect();
    this.#query?.removeEventListener("change", this.#update);
    this.#query = null;
    this.#removeSheet();
    this.#utils = null;
  }

  #removeSheet() {
    if (this.#sheet) {
      const utils = this.#utils;
      utils.removeSheetUsingURIString(this.#sheet, utils.USER_SHEET);
      this.#sheet = null;
    }
  }

  #update = () => {
    this.#removeSheet();
    const doc = this.document;
    const root = doc.documentElement;
    if (!this.#query.matches || doc.contentType != "text/html" || !doc.body) {
      return;
    }
    const win = this.contentWindow;
    if (InspectorUtils.isUsedColorSchemeDark(root)) {
      return;
    }
    const background = element =>
      InspectorUtils.colorToRGBA(win.getComputedStyle(element).backgroundColor);
    const canvas = background(root);
    const body = background(doc.body);
    if (!canvas || !body) {
      return;
    }

    // Transparent layers expose the light canvas of a light-scheme document.
    const brightness = ({ r, g, b }) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const canvasLight = brightness(canvas) * canvas.a + 255 * (1 - canvas.a);
    if (brightness(body) * body.a + canvasLight * (1 - body.a) < 128) {
      return;
    }

    const css = `@media screen and (prefers-color-scheme: dark) and (forced-colors: none) {
      :root {
        ${canvas.a == 0 ? "background-color: white !important;" : ""}
        filter: invert(1) hue-rotate(180deg) !important;
      }
      :is(img, video, canvas, iframe, object, embed):not(:fullscreen, :fullscreen *) {
        filter: hue-rotate(-180deg) invert(1) !important;
      }
    }`;
    this.#sheet = "data:text/css," + encodeURIComponent(css);
    win.windowUtils.loadSheetUsingURIString(
      this.#sheet,
      win.windowUtils.USER_SHEET
    );
  };
}
