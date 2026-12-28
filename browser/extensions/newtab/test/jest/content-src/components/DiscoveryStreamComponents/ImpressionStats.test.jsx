/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { render } from "@testing-library/react";
import { actionCreators as ac, actionTypes as at } from "common/Actions.mjs";
import { ImpressionStats } from "content-src/components/DiscoveryStreamImpressionStats/ImpressionStats";
import { SpaceActiveContext } from "content-src/lib/SpaceActiveContext";

describe("local story rotation and sponsored frequency caps", () => {
  function setup(props = {}) {
    const dispatch = jest.fn();
    const doc = Object.assign(new EventTarget(), {
      visibilityState: "visible",
    });
    const callbacks = [];
    const unobserve = jest.fn();
    const Observer = jest.fn(callback => {
      callbacks.push(callback);
      return { observe: jest.fn(), unobserve };
    });
    function element(overrides) {
      const { spaceActive = true, ...card } = {
        storyId: "story",
        ...props,
        ...overrides,
      };
      return (
        <SpaceActiveContext.Provider value={spaceActive}>
          <ImpressionStats
            {...card}
            dispatch={dispatch}
            IntersectionObserver={Observer}
            document={doc}
          />
        </SpaceActiveContext.Provider>
      );
    }
    const { rerender, unmount } = render(element());
    function intersect(ratio = 1, callback = callbacks.at(-1)) {
      callback([{ isIntersecting: ratio > 0, intersectionRatio: ratio }]);
    }
    function visibility(value) {
      doc.visibilityState = value;
      doc.dispatchEvent(new Event("visibilitychange"));
    }
    return {
      dispatch,
      callbacks,
      intersect,
      visibility,
      unmount,
      unobserve,
      update: overrides => rerender(element(overrides)),
    };
  }

  it("sends only the story ID once after half the card is visible", () => {
    const t = setup();
    t.intersect(0.49);
    expect(t.dispatch).not.toHaveBeenCalled();
    t.intersect(0.5);
    t.intersect();
    t.update({ isActive: false });
    t.update({ isActive: true });
    expect(t.dispatch.mock.calls).toEqual([
      [
        ac.OnlyToMain({
          type: at.DISCOVERY_STREAM_STORY_SEEN,
          data: { storyId: "story" },
        }),
      ],
    ]);
  });

  it("uses only the flight ID for a sponsored cap", () => {
    const t = setup({ flightId: 42 });
    t.intersect();
    expect(t.dispatch.mock.calls).toEqual([
      [
        ac.OnlyToMain({
          type: at.DISCOVERY_STREAM_SPOC_IMPRESSION,
          data: { flightId: 42 },
        }),
      ],
    ]);
  });

  it("ignores queued intersections from hidden tabs and unmounted cards", () => {
    const t = setup();
    t.visibility("hidden");
    t.intersect();
    t.visibility("visible");
    t.intersect(1, t.callbacks[0]);
    expect(t.dispatch).not.toHaveBeenCalled();
    t.unmount();
    t.intersect();
    expect(t.dispatch).not.toHaveBeenCalled();
    expect(t.unobserve).toHaveBeenCalledTimes(2);
  });

  it("observes a replacement story only while its slide and space are active", () => {
    const t = setup({ isActive: false });
    t.update({ isActive: true, spaceActive: false });
    expect(t.callbacks).toHaveLength(0);
    t.update({ isActive: true });
    t.intersect();
    t.update({ isActive: true, storyId: "replacement" });
    t.intersect();
    expect(t.dispatch.mock.calls.map(([action]) => action.data)).toEqual([
      { storyId: "story" },
      { storyId: "replacement" },
    ]);
  });
});
