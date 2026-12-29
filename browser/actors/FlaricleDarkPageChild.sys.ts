/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

export class FlaricleDarkPageChild extends JSWindowActorChild {
  #query?: MediaQueryList | null;
  #sheet?: string | null;
  #paletteObserver?: MutationObserver;
  #utils?: nsIDOMWindowUtils | null;

  handleEvent({ type, target }: Event) {
    const doc = this.document;
    const win = this.contentWindow;
    if (!doc || !win || target != doc || doc.contentType != "text/html") {
      return;
    }
    if (type != "pagehide") {
      if (this.#query) {
        this.#update();
        return;
      }
      this.#utils = win.windowUtils;
      this.#query = win.matchMedia(
        "screen and (prefers-color-scheme: dark) and (forced-colors: none)"
      );
      if (!this.#query) {
        return;
      }
      this.#query.addEventListener("change", this.#update);
      this.#paletteObserver = new (
        win as Window & {
          MutationObserver: typeof MutationObserver;
        }
      ).MutationObserver(this.#update);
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
      const utils = this.#utils!;
      utils.removeSheetUsingURIString(
        this.#sheet,
        Ci.nsIDOMWindowUtils.USER_SHEET
      );
      this.#sheet = null;
    }
  }

  #update = () => {
    this.#removeSheet();
    const doc = this.document;
    const win = this.contentWindow;
    const root = doc?.documentElement;
    if (
      !win ||
      !root ||
      !this.#query?.matches ||
      doc.contentType != "text/html" ||
      !doc.body ||
      InspectorUtils.isUsedColorSchemeDark(root)
    ) {
      return;
    }
    const background = (element: Element) =>
      InspectorUtils.colorToRGBA(
        win.getComputedStyle(element)?.backgroundColor ?? ""
      ) as Required<InspectorRGBATuple> | null;
    const canvas = background(root);
    const body = background(doc.body);
    if (!canvas || !body) {
      return;
    }

    // Transparent layers expose the light canvas of a light-scheme document.
    const brightness = ({ r, g, b }: Required<InspectorRGBATuple>) =>
      0.2126 * r + 0.7152 * g + 0.0722 * b;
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
      Ci.nsIDOMWindowUtils.USER_SHEET
    );
  };
}
