/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  actionCreators as ac,
  actionTypes as at,
} from "../../common/Actions.mjs";

interface WindowLink {
  url?: string;
  referrer?: string;
  typedBonus?: boolean;
  sponsored_tile_id?: number | string;
}

export const openInPrivateWindow = (site: WindowLink) => ({
  id: "newtab-menu-open-new-private-window",
  icon: "new-window-private",
  action: ac.OnlyToMain({
    type: at.OPEN_PRIVATE_WINDOW,
    data: {
      url: site.url,
      referrer: site.referrer,
    },
  }),
});

export const openInNewWindow = (site: WindowLink) => ({
  id: "newtab-menu-open-new-window",
  icon: "new-window",
  action: ac.AlsoToMain({
    type: at.OPEN_NEW_WINDOW,
    data: {
      url: site.url,
      referrer: site.referrer,
      typedBonus: site.typedBonus,
      is_sponsored: !!site.sponsored_tile_id,
    },
  }),
});
