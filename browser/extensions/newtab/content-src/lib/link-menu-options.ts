/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  actionCreators as ac,
  actionTypes as at,
} from "../../common/Actions.mjs";
import { openInNewWindow, openInPrivateWindow } from "./window-menu-options";

import type { Site } from "../components/TopSites/top-site-types";

export interface MenuSite extends Site {
  isDefault?: boolean;
  original_url?: string;
  open_url?: string;
  referrer?: string;
  bookmarkGuid?: string;
  type?: string;
  card_type?: string;
  pocket_id?: string | number;
  tile_id?: string | number;
  corpus_item_id?: string;
  scheduled_corpus_item_id?: string;
  received_rank?: number;
  recommended_at?: number;
  flight_id?: string | number;
  block_key?: string;
  shim?: { url?: string; report?: string; delete?: string };
  format?: string;
  section?: string;
  section_position?: number;
  is_section_followed?: boolean;
  topic?: string;
  position?: number;
}

interface MenuRequest<S extends MenuSite> {
  site: S;
  options: readonly string[];
  dispatch: (action: object) => void;
  index?: number;
  source?: string;
  isPrivateBrowsingEnabled?: boolean;
  platform?: string;
  privacyInfoUrl?: string;
}

type ClickModifiers = Partial<Pick<MouseEvent, "ctrlKey" | "metaKey" | "shiftKey" | "button">>;

interface MenuOption {
  id?: string;
  type?: string;
  first?: boolean;
  last?: boolean;
  action?: object & { data?: unknown };
  toast?: object;
  onClick?: (event?: ClickModifiers) => void;
}

export interface SectionMenuSite {
  sectionPersonalization: Record<string, object>;
  sectionKey: string;
  title?: string;
  learnMoreUrl?: string;
}

/**
 * List of functions that return items that can be included as menu options in a
 * LinkMenu. All functions take the site as the first parameter, and optionally
 * the index of the site.
 */
export const LinkMenuOptions = {
  Separator: () => ({ type: "separator" }),
  EmptyItem: () => ({ type: "empty" }),
  ShowPrivacyInfo: () => ({
    id: "newtab-menu-show-privacy-info",
    icon: "info",
    action: {
      type: at.SHOW_PRIVACY_INFO,
    },
  }),
  AboutSponsored: (site: MenuSite) => ({
    id: "newtab-menu-show-privacy-info",
    icon: "info",
    action: ac.AlsoToMain({
      type: at.ABOUT_SPONSORED_TOP_SITES,
      data: {
        advertiser_name: (site.label || site.hostname).toLocaleLowerCase(),
        position: site.sponsored_position,
        tile_id: site.sponsored_tile_id,
        block_key: site.block_key,
      },
    }),
  }),
  RemoveBookmark: (site: MenuSite) => ({
    id: "newtab-menu-remove-bookmark",
    icon: "bookmark-added",
    action: ac.AlsoToMain({
      type: at.DELETE_BOOKMARK_BY_ID,
      data: site.bookmarkGuid,
    }),
  }),
  AddBookmark: (site: MenuSite) => ({
    id: "newtab-menu-bookmark",
    icon: "bookmark-hollow",
    action: ac.AlsoToMain({
      type: at.BOOKMARK_URL,
      data: { url: site.url, title: site.title, type: site.type },
    }),
  }),
  OpenInNewWindow: openInNewWindow,

  // This blocks the url for regular stories,
  // but also sends a message to DiscoveryStream with flight_id.
  // If DiscoveryStream sees this message for a flight_id
  // it also blocks it on the flight_id.
  BlockUrl: (site: MenuSite, index: number, eventSource: string) => {
    return LinkMenuOptions.BlockUrls([site], index, eventSource);
  },
  // Same as BlockUrl, except can work on an array of sites.
  BlockUrls: (tiles: MenuSite[], pos: number, eventSource: string) => ({
    id: "newtab-menu-dismiss",
    icon: "dismiss",
    action: ac.AlsoToMain({
      type: at.BLOCK_URL,
      source: eventSource,
      data: tiles.map(site => ({
        url: site.original_url || site.open_url || site.url,
        // pocket_id is only for pocket stories being in highlights, and then dismissed.
        pocket_id: site.pocket_id,
        tile_id: site.tile_id,
        ...(site.block_key ? { block_key: site.block_key } : {}),
        scheduled_corpus_item_id: site.scheduled_corpus_item_id,
        corpus_item_id: site.corpus_item_id,
        received_rank: site.received_rank,
        recommended_at: site.recommended_at,
        // used by PlacesFeed and TopSitesFeed for sponsored top sites blocking.
        isSponsoredTopSite: site.sponsored_position,
        type: site.type,
        card_type: site.card_type,
        ...(site.shim && site.shim.delete ? { shim: site.shim.delete } : {}),
        ...(site.flight_id ? { flight_id: site.flight_id } : {}),
        // If not sponsored, hostname could be anything (Cat3 Data!).
        // So only put in advertiser_name for sponsored topsites.
        ...(site.sponsored_position
          ? {
              advertiser_name: (
                site.label || site.hostname
              )?.toLocaleLowerCase(),
            }
          : {}),
        position: pos,
        ...(site.sponsored_tile_id ? { tile_id: site.sponsored_tile_id } : {}),
        is_pocket_card: site.type === "CardGrid",
        ...(site.format ? { format: site.format } : {}),
        ...(site.section
          ? {
              section: site.section,
              section_position: site.section_position,
              is_section_followed: site.is_section_followed,
            }
          : {}),
      })),
    }),
  }),

  // This is the "Dismiss" action for leaderboard/billboard ads.
  BlockAdUrl: (site: MenuSite) => ({
    id: "newtab-menu-dismiss",
    icon: "dismiss",
    action: ac.AlsoToMain({
      type: at.BLOCK_URL,
      data: [site],
    }),
  }),

  // This is an option for web extentions which will result in remove items from
  // memory and notify the web extenion, rather than using the built-in block list.
  WebExtDismiss: (site: MenuSite, index: number, eventSource: string) => ({
    id: "menu_action_webext_dismiss",
    string_id: "newtab-menu-dismiss",
    icon: "dismiss",
    action: ac.WebExtEvent(at.WEBEXT_DISMISS, {
      source: eventSource,
      url: site.url,
      action_position: index,
    }),
  }),
  DeleteUrl: (site: MenuSite, index: number, eventSource: string) => ({
    id: "newtab-menu-delete-history",
    icon: "delete",
    ariaHasPopup: "dialog",
    action: {
      type: at.DIALOG_OPEN,
      data: {
        onConfirm: [
          ac.AlsoToMain({
            type: at.DELETE_HISTORY_URL,
            data: {
              url: site.url,
              pocket_id: site.pocket_id,
              forceBlock: site.bookmarkGuid,
              original_url: site.original_url,
            },
          }),
          // Also broadcast that this url has been deleted so that
          // the confirmation dialog knows it needs to disappear now.
          ac.AlsoToMain({
            type: at.DIALOG_CLOSE,
          }),
        ],
        eventSource,
        body_string_id: [
          "newtab-confirm-delete-history-p1",
          "newtab-confirm-delete-history-p2",
        ],
        confirm_button_string_id: "newtab-topsites-delete-history-button",
        cancel_button_string_id: "newtab-topsites-cancel-button",
        icon: "modal-delete",
      },
    },
  }),
  ShowFile: (site: MenuSite) => ({
    id: "newtab-menu-show-file",
    icon: "search",
    action: ac.OnlyToMain({
      type: at.SHOW_DOWNLOAD_FILE,
      data: { url: site.url },
    }),
  }),
  OpenFile: (site: MenuSite) => ({
    id: "newtab-menu-open-file",
    icon: "open-file",
    action: ac.OnlyToMain({
      type: at.OPEN_DOWNLOAD_FILE,
      data: { url: site.url },
    }),
  }),
  CopyDownloadLink: (site: MenuSite) => ({
    id: "newtab-menu-copy-download-link",
    icon: "copy",
    action: ac.OnlyToMain({
      type: at.COPY_DOWNLOAD_LINK,
      data: { url: site.url },
    }),
  }),
  GoToDownloadPage: (site: MenuSite) => ({
    id: "newtab-menu-go-to-download-page",
    icon: "download",
    action: ac.OnlyToMain({
      type: at.OPEN_LINK,
      data: { url: site.referrer },
    }),
    disabled: !site.referrer,
  }),
  RemoveDownload: (site: MenuSite) => ({
    id: "newtab-menu-remove-download",
    icon: "delete",
    action: ac.OnlyToMain({
      type: at.REMOVE_DOWNLOAD_FILE,
      data: { url: site.url },
    }),
  }),
  PinTopSite: (site: MenuSite, index: number) => ({
    id: "newtab-menu-pin",
    icon: "pin",
    action: ac.AlsoToMain({
      type: at.TOP_SITES_PIN,
      data: {
        site,
        index,
      },
    }),
  }),
  UnpinTopSite: (site: MenuSite) => ({
    id: "newtab-menu-unpin",
    icon: "unpin",
    action: ac.AlsoToMain({
      type: at.TOP_SITES_UNPIN,
      data: { site: { url: site.url } },
    }),
  }),
  EditTopSite: (site: MenuSite, index: number) => ({
    id: "newtab-menu-edit-topsites",
    icon: "edit",
    ariaHasPopup: "dialog",
    action: {
      type: at.TOP_SITES_EDIT,
      data: { index },
    },
  }),
  // Opens the "New Shortcut" dialog. index -1 routes through the feed's insert
  // path (append to the pinned group / first free slot), like the add button.
  AddTopSite: () => ({
    id: "newtab-menu-add-topsite",
    ariaHasPopup: "dialog",
    action: {
      type: at.TOP_SITES_EDIT,
      data: { index: -1 },
    },
  }),
  CheckBookmark: (site: MenuSite) =>
    site.bookmarkGuid
      ? LinkMenuOptions.RemoveBookmark(site)
      : LinkMenuOptions.AddBookmark(site),
  CheckPinTopSite: (site: MenuSite, index: number) =>
    site.isPinned
      ? LinkMenuOptions.UnpinTopSite(site)
      : LinkMenuOptions.PinTopSite(site, index),
  OpenInPrivateWindow: (site: MenuSite, index: number, eventSource: string, isEnabled: boolean) =>
    isEnabled ? openInPrivateWindow(site) : LinkMenuOptions.EmptyItem(),
  SectionBlock: ({ sectionPersonalization, sectionKey, title }: SectionMenuSite) => ({
    id: "newtab-menu-section-block",
    icon: "delete",
    ariaHasPopup: "dialog",
    action: {
      // Open the confirmation dialog to block a section.
      type: at.DIALOG_OPEN,
      data: {
        onConfirm: [
          // Once the user confirmed their intention to block this section,
          // update their preferences.
          ac.AlsoToMain({
            type: at.SECTION_PERSONALIZATION_SET,
            data: {
              ...sectionPersonalization,
              [sectionKey]: {
                isBlocked: true,
                isFollowed: false,
                title,
              },
            },
          }),
          // Also broadcast that this section has been blocked so that
          // the confirmation dialog knows it needs to disappear now.
          ac.AlsoToMain({
            type: at.DIALOG_CLOSE,
          }),
          ac.OnlyToOneContent(
            {
              type: at.SHOW_TOAST_MESSAGE,
              data: {
                toastId: "blockSectionToast",
                showNotifications: true,
                toastData: {
                  l10nId: "newtab-section-toast-block",
                  topic: title,
                },
              },
            },
            "ActivityStream:Content"
          ),
        ],
        // Pass Fluent strings to ConfirmDialog component for the copy
        // of the prompt to block sections.
        body_string_id: [
          "newtab-section-confirm-block-topic-p1",
          "newtab-section-confirm-block-topic-p2",
        ],
        confirm_button_string_id: "newtab-section-block-topic-button",
        confirm_button_string_args: { topic: title },
        cancel_button_string_id: "newtab-section-block-cancel-button",
      },
    },
  }),
  SectionUnfollow: ({ sectionPersonalization, sectionKey, title }: SectionMenuSite) => ({
    id: "newtab-menu-section-unfollow-topic",
    action: ac.AlsoToMain({
      type: at.SECTION_PERSONALIZATION_SET,
      data: (({ [sectionKey]: _sectionKey, ...remaining }) => remaining)(
        sectionPersonalization
      ),
    }),
    toast: ac.OnlyToOneContent(
      {
        type: at.SHOW_TOAST_MESSAGE,
        data: {
          toastId: "unfollowSectionToast",
          showNotifications: true,
          toastData: { l10nId: "newtab-section-toast-unfollow", topic: title },
        },
      },
      "ActivityStream:Content"
    ),
  }),
  ManageSponsoredContent: () => ({
    id: "newtab-menu-manage-sponsored-content",
    action: ac.OnlyToMain({ type: at.SETTINGS_OPEN }),
  }),
  SectionLearnMore: ({ learnMoreUrl }: Pick<SectionMenuSite, "learnMoreUrl">) => ({
    id: "newtab-menu-section-learn-more",
    action: ac.OnlyToMain({
      type: at.OPEN_LINK,
      data: { url: learnMoreUrl },
    }),
  }),
  // eslint-disable-next-line max-params
  OurSponsorsAndYourPrivacy: (
    site: MenuSite,
    index: number,
    source: string,
    isPrivateBrowsingEnabled: boolean,
    siteInfo: unknown,
    platform: string,
    privacyInfoUrl: string
  ) => ({
    id: "newtab-menu-our-sponsors-and-your-privacy",
    action: ac.OnlyToMain({
      type: at.OPEN_LINK,
      data: {
        url: privacyInfoUrl,
      },
    }),
  }),
  ReportAd: (site: MenuSite) => {
    return {
      id: "newtab-menu-report-this-ad",
      ariaHasPopup: "dialog",
      action: ac.AlsoToMain({
        type: at.REPORT_AD_OPEN,
        data: {
          card_type: site.card_type,
          position: site.position,
          reporting_url: site.shim?.report,
          url: site.url,
        },
      }),
    };
  },
  ReportTileAd: (site: MenuSite, index: number) => ({
    id: "newtab-menu-report-this-ad",
    action: ac.AlsoToMain({
      type: at.REPORT_AD_OPEN,
      data: {
        block_key: site.block_key,
        card_type: "spoc",
        isSponsoredTopSite: site.sponsored_position,
        position: index,
        reporting_url: site.sponsored_report_url ?? site.shim?.report,
        url: site.url,
      },
    }),
  }),

  ReportContent: (site: MenuSite) => {
    return {
      id: "newtab-menu-report",
      action: ac.AlsoToMain({
        type: at.REPORT_CONTENT_OPEN,
        data: {
          card_type: site.card_type,
          corpus_item_id: site.corpus_item_id,
          scheduled_corpus_item_id: site.scheduled_corpus_item_id,
          section_position: site.section_position,
          section: site.section,
          title: site.title,
          topic: site.topic,
          url: site.url,
        },
      }),
    };
  },
};

const DEFAULT_SITE_MENU_OPTIONS = [
  "CheckPinTopSite",
  "EditTopSite",
  "AddTopSite",
  "Separator",
  "OpenInNewWindow",
  "OpenInPrivateWindow",
  "Separator",
  "BlockUrl",
];

/**
 * Turns a list of option keys (e.g. "CheckPinTopSite") into concrete
 * LinkMenuOptions entries with onClick handlers that dispatch the selected
 * action. Both ContextMenu and panel-list renderers use these entries.
 */
export function getLinkMenuOptions<S extends MenuSite>(props: MenuRequest<S>) {
  const {
    site,
    index,
    source,
    isPrivateBrowsingEnabled,
    platform,
    privacyInfoUrl,
    dispatch,
    options,
  } = props;

  // Handle special case of default site
  const propOptions =
    site.isDefault && !site.searchTopSite && !site.sponsored_position
      ? DEFAULT_SITE_MENU_OPTIONS
      : options;

  const linkMenuOptions = propOptions
    .map(key => {
      const factory = LinkMenuOptions[key as keyof typeof LinkMenuOptions] as (
        site: S,
        index?: number,
        source?: string,
        privateBrowsing?: boolean,
        siteInfo?: unknown,
        platform?: string,
        privacyInfoUrl?: string
      ) => MenuOption;
      return factory.call(
        LinkMenuOptions,
        site,
        index,
        source,
        isPrivateBrowsingEnabled,
        undefined,
        platform,
        privacyInfoUrl
      );
    })
    .map((option: MenuOption) => {
      const { action, toast, id, type } = option;
      if (!type && id) {
        option.onClick = (event = {}) => {
          const { ctrlKey, metaKey, shiftKey, button } = event;
          // Only send along event info if there's something non-default to send
          if (ctrlKey || metaKey || shiftKey || button === 1) {
            action.data = Object.assign(
              {
                event: { ctrlKey, metaKey, shiftKey, button },
              },
              action.data
            );
          }
          dispatch(action);
          if (toast) {
            dispatch(toast);
          }
        };
      }
      return option;
    });

  // This is for accessibility to support making each item tabbable.
  // We want to know which item is the first and which item
  // is the last, so we can close the context menu accordingly.
  linkMenuOptions[0].first = true;
  linkMenuOptions[linkMenuOptions.length - 1].last = true;
  return linkMenuOptions;
}
