/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { actionCreators as ac, actionTypes as at } from "common/Actions.mjs";
import React from "react";
import { safeAnchorURL } from "./safe-anchor-url";

export type AnchorClick = Pick<
  MouseEvent,
  "altKey" | "button" | "ctrlKey" | "metaKey" | "shiftKey" | "preventDefault"
> & { currentTarget: HTMLAnchorElement; target: EventTarget | null };

export interface SafeAnchorProps {
  url?: string;
  className?: string;
  title?: string;
  isSponsored?: boolean;
  referrer?: string;
  children?: unknown;
  dispatch?: (action: ReturnType<typeof ac.OnlyToMain>) => void;
  onLinkClick?: (event: AnchorClick) => void;
  onFocus?: (event: { currentTarget: HTMLAnchorElement }) => void;
  setRef?: ((element: HTMLAnchorElement | null) => void) | {
    current: HTMLAnchorElement | null;
  };
  tabIndex?: number;
}

export class SafeAnchor extends React.PureComponent {
  declare readonly props: Readonly<SafeAnchorProps>;

  constructor(props: SafeAnchorProps) {
    super(props);
    this.onClick = this.onClick.bind(this);
  }

  onClick(event: AnchorClick) {
    // Use dispatch instead of normal link click behavior to include referrer
    if (this.props.dispatch) {
      event.preventDefault();
      const { altKey, button, ctrlKey, metaKey, shiftKey } = event;
      this.props.dispatch(
        ac.OnlyToMain({
          type: at.OPEN_LINK,
          data: {
            event: { altKey, button, ctrlKey, metaKey, shiftKey },
            referrer:
              this.props.referrer || "https://getpocket.com/recommendations",
            // Use the anchor's url, which could have been cleaned up
            url: event.currentTarget.href,
            is_sponsored: this.props.isSponsored,
          },
        })
      );
    }

    // Propagate event if there's a handler
    if (this.props.onLinkClick) {
      this.props.onLinkClick(event);
    }
  }

  render() {
    const { url, className, title, isSponsored, onFocus } = this.props;

    let anchor = (
      <a
        href={safeAnchorURL(url)}
        title={title}
        className={className}
        onClick={this.onClick}
        data-is-sponsored-link={!!isSponsored}
        {...(this.props.tabIndex === 0 || this.props.tabIndex
          ? {
              ref: this.props.setRef,
              tabIndex: this.props.tabIndex,
            }
          : {})}
        {...(onFocus ? { onFocus } : {})}
      >
        {this.props.children}
      </a>
    );

    return anchor;
  }
}
