/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import { actionTypes as at } from "common/Actions.mjs";
import { renderCache, renderWithoutState } from "content-src/activity-stream";
import { initStore } from "content-src/lib/init-store.mjs";

jest.mock("content-src/components/Base/Base", () => ({ Base: () => null }));
jest.mock("content-src/lib/init-store.mjs", () => ({ initStore: jest.fn() }));
jest.mock("react-dom", () => ({
  createRoot: () => ({ render: jest.fn() }),
}));

describe("New Tab initialization", () => {
  it.each([
    [renderCache, [at.NEW_TAB_STATE_REQUEST_STARTUPCACHE]],
    [
      renderWithoutState,
      [at.NEW_TAB_STATE_REQUEST, at.NEW_TAB_STATE_REQUEST_WITHOUT_STARTUPCACHE],
    ],
  ])(
    "requests page state without reporting the visible session",
    async (render, expected) => {
      const dispatch = jest.fn();
      initStore.mockReturnValue({ dispatch });
      render();
      await Promise.resolve();
      document.dispatchEvent(new Event("visibilitychange"));
      expect(dispatch.mock.calls.map(([action]) => action.type)).toEqual(
        expected
      );
    }
  );
});
