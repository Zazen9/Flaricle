/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { actionCreators as ac, actionTypes as at } from "common/Actions.mjs";
import { SpaceActiveContext } from "../../lib/SpaceActiveContext";
import { observeVisibleCard } from "./observe-visible-card";
import React, { useContext, useEffect, useRef } from "react";

type ImpressionId = string | number;

interface ImpressionProps {
  children?: unknown;
  dispatch?: (action: ReturnType<typeof ac.OnlyToMain>) => void;
  flightId?: ImpressionId;
  storyId?: ImpressionId;
  isActive?: boolean;
  document?: Document;
  IntersectionObserver?: typeof globalThis.IntersectionObserver;
}

export function ImpressionStats({
  children,
  dispatch,
  flightId,
  storyId,
  isActive = true,
  document = globalThis.document,
  IntersectionObserver = globalThis.IntersectionObserver,
}: ImpressionProps) {
  const ref = useRef(null as HTMLDivElement | null);
  const lastSeen = useRef(null as { id: ImpressionId; type: string } | null);
  const spaceActive = useContext(SpaceActiveContext);
  useEffect(() => {
    const id = flightId || storyId;
    const type = flightId
      ? at.DISCOVERY_STREAM_SPOC_IMPRESSION
      : at.DISCOVERY_STREAM_STORY_SEEN;
    if (
      !id ||
      !dispatch ||
      !isActive ||
      !spaceActive ||
      (lastSeen.current?.id === id && lastSeen.current.type === type)
    ) {
      return undefined;
    }
    return observeVisibleCard(
      ref.current,
      document,
      IntersectionObserver,
      () => {
        lastSeen.current = { id, type };
        dispatch(
          ac.OnlyToMain({ type, data: flightId ? { flightId } : { storyId } })
        );
      }
    );
  }, [
    dispatch,
    flightId,
    storyId,
    isActive,
    spaceActive,
    document,
    IntersectionObserver,
  ]);

  return (
    <div ref={ref} className="impression-observer">
      {children}
    </div>
  );
}
