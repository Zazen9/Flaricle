/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import type { MenuSite } from "content-src/lib/link-menu-options";

export interface Recommendation extends MenuSite {
  id?: string | number;
  widgetId?: string;
  variant_id?: string;
  source_section_id?: string;
  is_editors_pick?: boolean;
  placeholder?: boolean;
  pos?: number;
  image_src?: string;
  raw_image_src?: string;
  icon_src?: string;
  word_count?: number;
  time_to_read?: number;
  features?: object;
  excerpt?: string;
  context?: string;
  sponsor?: string;
  sponsored_by_override?: string | false;
  domain?: string;
  publisher?: string;
  context_type?: string;
  is_ad_eligible_position?: boolean;
  alt_text?: string;
  isTimeSensitive?: boolean;
  attribution?: object;
}

export type TileSize = "small" | "medium" | "large";

export interface SectionTile {
  size: TileSize;
  position: number;
  carousel?: boolean;
  hasExcerpt?: boolean;
}

export interface ResponsiveLayout {
  columnCount: number;
  tiles: SectionTile[];
}

export interface StorySection {
  sectionKey: string;
  title: string;
  subtitle?: string;
  followable?: boolean;
  data: Recommendation[];
  layout: { name: string; responsiveLayouts: ResponsiveLayout[] };
}
