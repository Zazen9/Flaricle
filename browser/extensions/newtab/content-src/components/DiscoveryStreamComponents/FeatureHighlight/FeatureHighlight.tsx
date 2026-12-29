/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import React, { useState, useCallback, useRef, useEffect } from "react";
import { actionCreators as ac } from "common/Actions.mjs";

import type { MessageHandlers } from "../../MessageWrapper/MessageWrapper";

export interface MessageHighlightProps extends Partial<MessageHandlers> {
  dispatch: (action: object) => void;
  position?: string;
  isIntersecting?: boolean;
}

interface FeatureHighlightProps {
  message: ReturnType<typeof React.createElement> | string;
  icon?: ReturnType<typeof React.createElement>;
  toggle?: ReturnType<typeof React.createElement>;
  arrowPosition?: string;
  modalClassName?: string;
  position?: string;
  verticalPosition?: string;
  title?: string;
  ariaLabel?: string;
  feature?: string;
  dispatch?: MessageHighlightProps["dispatch"];
  windowObj?: { document: Document };
  openedOverride?: boolean;
  showButtonIcon?: boolean;
  dismissCallback?: () => void;
  outsideClickCallback?: () => void;
}

export function FeatureHighlight({
  message,
  icon,
  toggle,
  arrowPosition = "",
  position = "top-left",
  verticalPosition = "",
  title,
  ariaLabel,
  feature = "FEATURE_HIGHLIGHT_DEFAULT",
  dispatch = () => {},
  windowObj = globalThis,
  openedOverride = false,
  showButtonIcon = true,
  dismissCallback = () => {},
  outsideClickCallback = () => {},
  modalClassName = "",
}: FeatureHighlightProps) {
  const [opened, setOpened] = useState(openedOverride);
  const ref: { current: HTMLDivElement | null } = useRef(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (!ref?.current?.contains(e.target as Node | null)) {
        setOpened(false);
        outsideClickCallback();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        outsideClickCallback();
      }
    };

    windowObj.document.addEventListener("click", handleOutsideClick);
    windowObj.document.addEventListener("keydown", handleKeyDown);
    return () => {
      windowObj.document.removeEventListener("click", handleOutsideClick);
      windowObj.document.removeEventListener("keydown", handleKeyDown);
    };
  }, [windowObj, outsideClickCallback]);

  const onToggleClick = useCallback(() => {
    if (!opened) {
      dispatch(
        ac.DiscoveryStreamUserEvent({
          event: "CLICK",
          source: "FEATURE_HIGHLIGHT",
          value: {
            feature,
          },
        })
      );
    }
    setOpened(!opened);
  }, [dispatch, feature, opened]);

  const onDismissClick = useCallback(() => {
    setOpened(false);
    dismissCallback();
  }, [dismissCallback]);

  const hideButtonClass = showButtonIcon ? `` : `isHidden`;
  const openedClassname = opened ? `opened` : `closed`;
  return (
    <div ref={ref} className={`feature-highlight ${verticalPosition}`}>
      <button
        title={title}
        aria-haspopup="true"
        aria-label={ariaLabel}
        className={`toggle-button ${hideButtonClass}`}
        onClick={onToggleClick}
      >
        {toggle}
      </button>
      <div
        className={`feature-highlight-modal ${position} ${arrowPosition} ${modalClassName} ${openedClassname}`}
      >
        <div className="message-icon">{icon}</div>
        <div className="content-wrapper">{message}</div>
        <moz-button
          type="icon ghost"
          size="small"
          data-l10n-id="feature-highlight-dismiss-button"
          iconsrc="chrome://global/skin/icons/close.svg"
          onClick={onDismissClick}
          onKeyDown={onDismissClick}
        />
      </div>
    </div>
  );
}
