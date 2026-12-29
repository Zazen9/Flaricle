/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { actionCreators as ac, actionTypes as at } from "common/Actions.mjs";
import { cardContextTypes } from "./types";
import { connect } from "react-redux";
import { formatRelativeDate } from "content-src/lib/utils";
import { getLinkMenuOptions } from "content-src/lib/link-menu-options";
import { PanelListItems } from "content-src/components/LinkMenu/PanelListItems";
import { subscribePanelListToggle } from "content-src/lib/panel-list-utils";
import React from "react";
import {
  ScreenshotUtils,
  loadScreenshot,
} from "content-src/lib/screenshot-utils";

import type { LocalImage, RemoteImage } from "content-src/lib/screenshot-utils";

interface CardLink {
  image?: RemoteImage;
  url?: string;
  title?: string;
  hostname?: string;
  type?: string;
  guid?: string;
  hasImage?: boolean;
  lastVisitDate?: number;
  date_added?: number;
  contextMenuOptions?: string[];
}

interface CardProps {
  link: CardLink;
  index?: number;
  dispatch: (action: unknown) => void;
  className?: string;
  eventSource?: string;
  contextMenuOptions?: string[];
  placeholder?: boolean;
  isWebExtension?: boolean;
  shouldSendImpressionStats?: boolean;
  locale?: string;
  isPrivateBrowsingEnabled?: boolean;
  platform?: string;
  privacyInfoUrl?: string;
}

interface CardState {
  activeCard: number | null;
  imageLoaded: boolean;
  cardImage: LocalImage | null;
}

/**
 * Card component.
 * Cards are found within a Section component and contain information about a link such
 * as preview image, page title, page description, and some context about if the page
 * was visited, bookmarked, trending etc...
 * Each Section can make an unordered list of Cards which will create one instane of
 * this class. Each card will then get a context menu which reflects the actions that
 * can be done on this Card.
 */
export class _Card extends React.PureComponent {
  declare readonly props: CardProps;
  declare state: CardState;
  declare panelListRef: { current: HTMLElement | null };
  declare teardownMenuEvents?: () => void;

  constructor(props: CardProps) {
    super(props);
    this.state = {
      activeCard: null,
      imageLoaded: false,
      cardImage: null,
    };
    this.onMenuButtonUpdate = this.onMenuButtonUpdate.bind(this);
    this.onLinkClick = this.onLinkClick.bind(this);
    this.panelListRef = React.createRef();
  }

  /**
   * Helper to conditionally load an image and update state when it loads.
   */
  async maybeLoadImage() {
    const { cardImage, imageLoaded } = this.state;
    if (!cardImage || imageLoaded) {
      return;
    }

    try {
      await loadScreenshot(cardImage.url);
    } catch (ex) {
      // Ignore the failed image without changing state
      return;
    }

    // Only update state if we're still waiting to load the original image
    if (this.state.cardImage === cardImage && !this.state.imageLoaded) {
      this.setState({ imageLoaded: true });
    }
  }

  static getDerivedStateFromProps(nextProps: CardProps, prevState: CardState) {
    const { image } = nextProps.link;
    const imageInState = ScreenshotUtils.isRemoteImageLocal(
      prevState.cardImage,
      image
    );
    let nextState: Partial<CardState> | null = null;

    // Image is updating.
    if (!imageInState && nextProps.link) {
      nextState = { imageLoaded: false };
    }

    if (imageInState) {
      return nextState;
    }

    // Since image was updated, attempt to revoke old image blob URL, if it exists.
    ScreenshotUtils.maybeRevokeBlobObjectURL(prevState.cardImage);

    nextState = nextState || {};
    nextState.cardImage = ScreenshotUtils.createLocalImageObject(image);

    return nextState;
  }

  onMenuButtonUpdate(isOpen: boolean) {
    if (isOpen) {
      this.setState({ activeCard: this.props.index });
    } else {
      this.setState({ activeCard: null });
    }
  }

  /**
   * Report to telemetry additional information about the item.
   */
  _getTelemetryInfo() {
    // Filter out "history" type for being the default
    if (this.props.link.type !== "history") {
      return { value: { card_type: this.props.link.type } };
    }

    return null;
  }

  onLinkClick(event: MouseEvent) {
    event.preventDefault();
    const { altKey, button, ctrlKey, metaKey, shiftKey } = event;
    if (this.props.link.type === "download") {
      this.props.dispatch(
        ac.OnlyToMain({
          type: at.OPEN_DOWNLOAD_FILE,
          data: Object.assign(this.props.link, {
            event: { button, ctrlKey, metaKey, shiftKey },
          }),
        })
      );
    } else {
      this.props.dispatch(
        ac.OnlyToMain({
          type: at.OPEN_LINK,
          data: Object.assign(this.props.link, {
            event: { altKey, button, ctrlKey, metaKey, shiftKey },
          }),
        })
      );
    }
    if (this.props.isWebExtension) {
      this.props.dispatch(
        ac.WebExtEvent(at.WEBEXT_CLICK, {
          source: this.props.eventSource,
          url: this.props.link.url,
          action_position: this.props.index,
        })
      );
    } else {
      this.props.dispatch(
        ac.UserEvent(
          Object.assign(
            {
              event: "CLICK",
              source: this.props.eventSource,
              action_position: this.props.index,
            },
            this._getTelemetryInfo()
          )
        )
      );

      if (this.props.shouldSendImpressionStats) {
        this.props.dispatch(
          ac.ImpressionStats({
            source: this.props.eventSource,
            click: 0,
            tiles: [{ id: this.props.link.guid, pos: this.props.index }],
          })
        );
      }
    }
  }

  componentDidMount() {
    this.maybeLoadImage();
    // Mirror the panel-list's open state into the card's active state
    this.teardownMenuEvents = subscribePanelListToggle(
      this.panelListRef.current,
      {
        onShown: () => this.onMenuButtonUpdate(true),
        onHidden: () => this.onMenuButtonUpdate(false),
      }
    );
  }

  componentDidUpdate() {
    this.maybeLoadImage();
  }

  componentWillUnmount() {
    ScreenshotUtils.maybeRevokeBlobObjectURL(this.state.cardImage);
    this.teardownMenuEvents?.();
  }

  render() {
    const {
      index,
      className,
      link,
      dispatch,
      contextMenuOptions,
      eventSource,
    } = this.props;
    const { props } = this;
    const title = link.title || link.hostname;
    const isContextMenuOpen = this.state.activeCard === index;
    // Display "now" as "trending" until we have new strings #3402
    const { icon, fluentID } =
      cardContextTypes[link.type === "now" ? "trending" : link.type] || {};
    const hasImage = this.state.cardImage || link.hasImage;
    const imageStyle = {
      backgroundImage: this.state.cardImage
        ? `url(${this.state.cardImage.url})`
        : "none",
    };
    const outerClassName = [
      "card-outer",
      className,
      isContextMenuOpen && "active",
      props.placeholder && "placeholder",
    ]
      .filter(v => v)
      .join(" ");

    const visitDate = link.lastVisitDate ?? link.date_added;
    const menuId = `highlight-context-menu-${index}`;
    return (
      <li className={outerClassName}>
        <a
          href={link.url}
          onClick={!props.placeholder ? this.onLinkClick : undefined}
        >
          <div className="card">
            <div className="card-preview-image-outer">
              {hasImage && (
                <div
                  className={`card-preview-image${
                    this.state.imageLoaded ? " loaded" : ""
                  }`}
                  style={imageStyle}
                />
              )}
            </div>
            <div className="card-details">
              <div className="card-host-name">
                {link.hostname?.slice(0, 100)}
              </div>
              <h4 className="card-title clamp" dir="auto">
                {title}
              </h4>
              {!props.placeholder && (
                <div className="card-context">
                  {icon && (
                    <span className={`card-context-icon icon icon-${icon}`} />
                  )}
                  {fluentID && (
                    <span
                      className="card-context-type"
                      data-l10n-id={fluentID}
                    />
                  )}
                  {visitDate && (
                    <span className="card-context-label">
                      {formatRelativeDate(visitDate, props.locale)}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </a>
        {!props.placeholder && (
          <>
            <moz-button
              class="context-menu-button"
              type="icon ghost"
              size="small"
              iconsrc="chrome://global/skin/icons/more.svg"
              data-l10n-id="newtab-menu-content-tooltip"
              data-l10n-args={JSON.stringify({ title })}
              menuId={menuId}
            />
            <panel-list
              className="panel-list-no-icons"
              id={menuId}
              ref={this.panelListRef}
            >
              <PanelListItems
                options={getLinkMenuOptions({
                  dispatch,
                  index,
                  source: eventSource,
                  isPrivateBrowsingEnabled: props.isPrivateBrowsingEnabled,
                  platform: props.platform,
                  privacyInfoUrl: props.privacyInfoUrl,
                  options: link.contextMenuOptions || contextMenuOptions,
                  site: link,
                })}
              />
            </panel-list>
          </>
        )}
      </li>
    );
  }
}
_Card.defaultProps = { link: {} };
export const Card = connect(state => ({
  platform: state.Prefs.values.platform,
  locale: state.App.locale,
  isPrivateBrowsingEnabled: state.Prefs.values.isPrivateBrowsingEnabled,
  privacyInfoUrl: state.Prefs.values["privacyInfo.url"],
}))(_Card);
export const PlaceholderCard = (props: {
  key?: string | number;
  className?: string;
}) => <Card placeholder={true} className={props.className} />;
