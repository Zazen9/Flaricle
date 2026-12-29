/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import type { SearchShortcut, Site, Slots } from "./top-site-types";
import { actionTypes as at } from "common/Actions.mjs";
import { MIN_RICH_FAVICON_SIZE } from "./TopSitesConstants";
import { ComponentPerfTimer } from "content-src/components/ComponentPerfTimer/ComponentPerfTimer";
import { connect } from "react-redux";
import { ModalOverlayWrapper } from "content-src/components/ModalOverlay/ModalOverlay";
import React from "react";
import { SearchShortcutsForm } from "./SearchShortcutsForm";
import { TOP_SITES_MAX_SITES_PER_ROW } from "common/Reducers.sys.mjs";
import { TopSiteForm } from "./TopSiteForm";
import { TopSiteListContainer } from "./TopSiteListContainer";
import { GroupedTopSiteListContainer } from "./GroupedTopSiteListContainer";

interface TopSitesProps {
  TopSites: {
    rows: Slots;
    searchShortcuts: SearchShortcut[];
    initialized: boolean;
    editForm?: { index: number };
    showSearchShortcutsForm?: boolean;
  };
  Prefs: {
    values: {
      "newNewtabExperience.colors"?: string;
      topSitesGroupedPins?: boolean;
    };
  };
  TopSitesRows: number;
  TopSitesMaxSitesPerRow: number;
  dispatch: (action: unknown) => void;
}

function topSiteIconType(link: Site) {
  if (link.customScreenshotURL) {
    return "custom_screenshot";
  }
  if (link.tippyTopIcon || link.faviconRef === "tippytop") {
    return "tippytop";
  }
  if (link.faviconSize >= MIN_RICH_FAVICON_SIZE) {
    return "rich_icon";
  }
  if (link.screenshot) {
    return "screenshot";
  }
  return "no_image";
}

export class _TopSites extends React.PureComponent {
  declare readonly props: TopSitesProps;

  constructor(props: TopSitesProps) {
    super(props);
    this.onEditFormClose = this.onEditFormClose.bind(this);
    this.onSearchShortcutsFormClose =
      this.onSearchShortcutsFormClose.bind(this);
  }

  onEditFormClose() {
    this.props.dispatch({ type: at.TOP_SITES_CANCEL_EDIT });
  }

  onSearchShortcutsFormClose() {
    this.props.dispatch({ type: at.TOP_SITES_CLOSE_SEARCH_SHORTCUTS_MODAL });
  }

  render() {
    const { props } = this;
    const { editForm, showSearchShortcutsForm } = props.TopSites;
    const colors = props.Prefs.values["newNewtabExperience.colors"];
    const ListContainer = props.Prefs.values.topSitesGroupedPins
      ? GroupedTopSiteListContainer
      : TopSiteListContainer;

    return (
      <ComponentPerfTimer
        id="topsites"
        initialized={props.TopSites.initialized}
        dispatch={props.dispatch}
      >
        <section className="top-sites" data-section-id="topsites">
          <ListContainer
            TopSites={props.TopSites}
            TopSitesRows={props.TopSitesRows}
            topSitesMaxSitesPerRow={props.TopSitesMaxSitesPerRow}
            dispatch={props.dispatch}
            topSiteIconType={topSiteIconType}
            colors={colors}
          />
          <div className="edit-topsites-wrapper">
            {editForm && (
              <div className="edit-topsites">
                <ModalOverlayWrapper
                  unstyled={true}
                  onClose={this.onEditFormClose}
                  innerClassName="modal"
                  headerId="top-site-form-title"
                >
                  <TopSiteForm
                    site={props.TopSites.rows[editForm.index]}
                    onClose={this.onEditFormClose}
                    dispatch={this.props.dispatch}
                    {...editForm}
                  />
                </ModalOverlayWrapper>
              </div>
            )}
            {showSearchShortcutsForm && (
              <div className="edit-search-shortcuts">
                <ModalOverlayWrapper
                  unstyled={true}
                  onClose={this.onSearchShortcutsFormClose}
                  innerClassName="modal"
                >
                  <SearchShortcutsForm
                    TopSites={props.TopSites}
                    onClose={this.onSearchShortcutsFormClose}
                    dispatch={this.props.dispatch}
                  />
                </ModalOverlayWrapper>
              </div>
            )}
          </div>
        </section>
      </ComponentPerfTimer>
    );
  }
}

export const TopSites = connect(state => {
  const prefs = state.Prefs.values;
  return {
    TopSites: state.TopSites,
    Prefs: state.Prefs,
    TopSitesRows: prefs.topSitesRows,
    TopSitesMaxSitesPerRow:
      prefs.trainhopConfig?.topSites?.maxSitesPerRow ??
      prefs.topSitesMaxSitesPerRow ??
      TOP_SITES_MAX_SITES_PER_ROW,
  };
})(_TopSites);
