/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { CUSTOMIZE_SUBPANELS } from "./constants";

interface PanelState {
  showing: boolean;
  activeSubpanel?: string | null;
}

interface ThemePicker extends HTMLElement {
  layout?: string;
  shown(): void;
}

const THEME_PICKER_ELEMENTS = [
  "chrome://global/content/elements/moz-visual-picker.mjs",
  "chrome://global/content/elements/moz-segmented-control.mjs",
  "chrome://global/content/elements/theme-picker.mjs",
];

const THEME_PICKER_FTL = "toolkit/global/theme-picker.ftl";
let themePickerElementsLoaded = false;

const THEME_PICKER_TAG = "theme-picker";

// Stands in for the previous props when CustomizeMenu mounts.
export const PANEL_HIDDEN = Object.freeze({ showing: false });

// Only the most recent request for an element counts once the element is
// defined; an earlier request that resolves later is dropped.
const latestRequest = new WeakMap<ThemePicker, object>();

export function isRootPanelVisible(props: PanelState) {
  return Boolean(props.showing && !props.activeSubpanel);
}

export function isThemesPanelVisible(props: PanelState) {
  return Boolean(
    props.showing && props.activeSubpanel === CUSTOMIZE_SUBPANELS.THEMES
  );
}

const PICKERS = [
  [isRootPanelVisible, "compact"],
  [isThemesPanelVisible, "full"],
] as const;

// React writes `layout` as an attribute while the element is still undefined
// and as a property once it is defined, and lit does not reflect it back, so
// check both.
function findPicker(dialog: ParentNode, layout: string) {
  for (const el of dialog.querySelectorAll<ThemePicker>(THEME_PICKER_TAG)) {
    if ((el.layout ?? el.getAttribute("layout")) === layout) {
      return el;
    }
  }
  return null;
}

/**
 * Tells a toolkit theme picker it is visible, which makes it record shown
 * telemetry. The element module loads lazily on the first open. By the time
 * the element is defined the panel may have closed or moved to a subpanel,
 * which is why the caller confirms the picker is still on screen.
 */
export async function notifyThemePickerShown(
  el: ThemePicker | null,
  isStillVisible = () => true
) {
  if (!el) {
    return;
  }
  const request = {};
  latestRequest.set(el, request);
  await customElements.whenDefined(THEME_PICKER_TAG);
  if (latestRequest.get(el) !== request) {
    return;
  }
  if (!el.isConnected || !isStillVisible()) {
    return;
  }
  el.shown();
}

export function notifyThemePickersOnTransition(
  dialog: ParentNode | null,
  prevProps: PanelState,
  getCurrentProps: () => PanelState
) {
  if (!dialog) {
    return;
  }
  const props = getCurrentProps();
  for (const [isVisible, layout] of PICKERS) {
    if (!isVisible(prevProps) && isVisible(props)) {
      notifyThemePickerShown(findPicker(dialog, layout), () =>
        isVisible(getCurrentProps())
      );
    }
  }
}

/**
 * Pulls in the THEME_PICKER_ELEMENTS dependencies the first time the customize
 * panel is opened with the theme picker enabled.
 *
 * The element's own `insertFTLIfNeeded` does not run in the newtab content
 * context (no `MozXULElement`), so its ftl is registered here. Rejections are
 * swallowed so a load failure leaves the panel without a theme picker rather
 * than raising an unhandled rejection.
 */
export function loadThemePickerElements() {
  if (themePickerElementsLoaded) {
    return;
  }
  themePickerElementsLoaded = true;
  document.l10n?.addResourceIds([THEME_PICKER_FTL]);
  for (const url of THEME_PICKER_ELEMENTS) {
    // eslint-disable-next-line no-unsanitized/method
    import(/* webpackIgnore: true */ url).catch(() => {});
  }
}
