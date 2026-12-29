/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import type { RemoteImage } from "content-src/lib/screenshot-utils";

export interface Site {
  url?: string;
  label?: string;
  title?: string;
  hostname?: string;
  isAddButton?: boolean;
  isPinned?: boolean;
  isDragged?: boolean;
  isCollapsed?: boolean;
  searchTopSite?: boolean;
  sponsored_position?: number;
  sponsored_tile_id?: number | string;
  sponsored_report_url?: string;
  show_sponsored_label?: boolean;
  shim?: { report?: string };
  backgroundColor?: string;
  favicon?: string;
  faviconSize?: number;
  faviconRef?: string;
  tippyTopIcon?: string;
  screenshot?: RemoteImage;
  customScreenshotURL?: string;
}

export interface SearchShortcut {
  keyword: string;
  url: string;
  shortURL: string;
  tippyTopIcon?: string;
}

export type Slots = (Site | null | undefined)[];

export interface Reorder {
  site: Site;
  title: string;
  fromIndex: number;
  toIndex: number;
}

export interface ReorderCallbacks {
  onDragStart?(index: number): void;
  onReorder?(change: Reorder): void;
}

export type ListDragEvent = Pick<
  DragEvent, "type" | "clientX" | "clientY" | "preventDefault"
> & { currentTarget: HTMLElement; relatedTarget: Node | null };

export type DragHandler = (
  event: { type: string },
  index?: number,
  link?: Site,
  title?: string
) => void;

export interface ListContainerProps {
  TopSites: { rows: Slots };
  TopSitesRows: number;
  topSitesMaxSitesPerRow?: number;
  dispatch: (action: unknown) => void;
  topSiteIconType: (site: Site) => string;
  colors?: string;
}
