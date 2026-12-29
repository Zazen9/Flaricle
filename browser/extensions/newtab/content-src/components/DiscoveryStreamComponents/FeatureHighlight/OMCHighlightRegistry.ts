/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { SLOTS, type HighlightSlot } from "./OMCHighlightSlots";

export const SHELLS = Object.freeze({
  POPOVER: "popover",
});

export const DISMISS_MODES = Object.freeze({
  BLOCK: "block",
});

export interface HighlightContent {
  messageType?: string;
  cardTitle?: string;
  cardMessage?: string;
  cardCta?: string;
  title?: string;
  subtitle?: string;
  cta?: string;
  feature?: string;
  imageURL?: string;
  darkModeImageURL?: string;
  darkModeDismiss?: boolean;
  hideImage?: boolean;
  surveyUrl?: string;
  wallpaperCategory?: string;
}

export function selectHighlightMessage(state: {
  Messages: { messageData: { content: HighlightContent } };
}) {
  return state.Messages.messageData;
}

export interface HighlightImageSource {
  src?: string;
  srcLight?: string;
  srcDark?: string;
}

export type HighlightCopy =
  | { raw: string; l10nId?: never }
  | { l10nId: string; raw?: never };

export interface HighlightBody {
  image?: HighlightImageSource;
  title?: { l10nId: string };
  subtitle?: { l10nId: string };
  cta?: { l10nId: string };
}

export interface HighlightEntry {
  slot: HighlightSlot;
  shell: typeof SHELLS.POPOVER;
  dismiss: typeof DISMISS_MODES.BLOCK;
  chrome: { position: string; arrowPosition?: string; modalClassName?: string };
  body: HighlightBody;
}

export const OMC_HIGHLIGHT_REGISTRY: Readonly<Record<string, HighlightEntry>> =
  Object.freeze({
    WidgetsCallout: {
      slot: SLOTS.WIDGETS_ROW,
      shell: SHELLS.POPOVER,
      chrome: {
        position: "inset-block-start inset-inline-center",
        modalClassName: "widgets-callout",
      },
      body: {
        image: {
          src: "chrome://newtab/content/data/content/assets/highlights/widget-non-worldcup.png",
        },
        title: { l10nId: "newtab-widget-message-focus-forecasts-title" },
        subtitle: { l10nId: "newtab-widget-message-focus-forecasts-body" },
      },
      dismiss: DISMISS_MODES.BLOCK,
    },
  });

export const getRegistryEntry = (
  messageType?: string | null
): HighlightEntry | null => {
  if (!messageType) {
    return null;
  }
  return Object.hasOwn(OMC_HIGHLIGHT_REGISTRY, messageType)
    ? OMC_HIGHLIGHT_REGISTRY[messageType]
    : null;
};

export const resolveText = ({
  content,
  rawKey,
  l10nKey,
  defaultL10nId,
}: {
  content?: HighlightContent;
  rawKey: "cardTitle" | "cardMessage" | "cardCta";
  l10nKey: "title" | "subtitle" | "cta";
  defaultL10nId?: string;
}): HighlightCopy | null => {
  const raw = content?.[rawKey];
  if (raw) {
    return { raw };
  }
  const customL10nId = content?.[l10nKey];
  if (customL10nId) {
    return { l10nId: customL10nId };
  }
  if (defaultL10nId) {
    return { l10nId: defaultL10nId };
  }
  return null;
};

export const resolveImage = ({
  content,
  defaults,
}: {
  content?: HighlightContent;
  defaults?: HighlightImageSource;
}): HighlightImageSource | null => {
  if (content?.hideImage) {
    return null;
  }
  const override = content?.imageURL;
  if (override) {
    return { src: override };
  }
  return defaults || null;
};
