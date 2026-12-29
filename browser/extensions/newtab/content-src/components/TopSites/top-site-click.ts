/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { actionCreators as ac, actionTypes as at } from "common/Actions.mjs";

interface TileLink {
  url?: string;
  where?: string;
  referrer?: string;
  typedBonus?: boolean;
  original_url?: string;
  type?: string;
  open_url?: string;
  sponsored_tile_id?: string | number;
  searchTopSite?: boolean;
  label?: string;
}

type ClickModifiers = Pick<
  MouseEvent,
  "altKey" | "ctrlKey" | "metaKey" | "shiftKey"
> & { button?: number };

export function topSiteClickAction(link: TileLink, event: ClickModifiers) {
  if (link.searchTopSite) {
    return ac.OnlyToMain({
      type: at.FILL_SEARCH_TERM,
      data: { label: link.label },
    });
  }
  const { altKey, button, ctrlKey, metaKey, shiftKey } = event;
  return ac.OnlyToMain({
    type: at.OPEN_LINK,
    data: {
      url: link.url,
      where: link.where,
      referrer: link.referrer,
      typedBonus: link.typedBonus,
      original_url: link.original_url,
      type: link.type,
      open_url: link.open_url,
      event: { altKey, button, ctrlKey, metaKey, shiftKey },
      is_sponsored: !!link.sponsored_tile_id,
    },
  });
}
