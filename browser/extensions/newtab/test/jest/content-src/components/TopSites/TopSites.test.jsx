import { render } from "@testing-library/react";
import { WrapWithProvider } from "test/jest/test-utils";
import { actionTypes as at } from "common/Actions.mjs";
import {
  TOP_SITES_DEFAULT_ROWS,
  TOP_SITES_MAX_SITES_PER_ROW,
} from "common/Reducers.sys.mjs";
import { _TopSites as TopSites } from "content-src/components/TopSites/TopSites";
import React from "react";

function getDefaultProps() {
  return {
    Prefs: { values: { featureConfig: {} } },
    TopSites: { initialized: true, rows: [] },
    App: {
      isForStartupCache: false,
    },
    TopSitesRows: TOP_SITES_DEFAULT_ROWS,
    TopSitesMaxSitesPerRow: TOP_SITES_MAX_SITES_PER_ROW,
    topSiteIconType: () => "no_image",
    dispatch: jest.fn(),
  };
}

function renderTopSites(props, ref) {
  return render(
    <WrapWithProvider>
      <TopSites {...props} ref={ref} />
    </WrapWithProvider>
  );
}

describe("<TopSites>", () => {
  beforeEach(() => {
    // ComponentPerfTimer marks perf timestamps once it is actually mounted.
    Object.defineProperty(window.performance, "mark", {
      configurable: true,
      writable: true,
      value: () => {},
    });
  });

  it("should render a TopSites element", () => {
    const { container } = renderTopSites(getDefaultProps());
    expect(container.querySelector(".top-sites")).toBeInTheDocument();
  });
  it("keeps tile statistics local on mount and update", () => {
    const props = getDefaultProps();
    const { rerender } = renderTopSites(props);
    rerender(
      <WrapWithProvider>
        <TopSites {...props} TopSites={{ ...props.TopSites, rows: [null] }} />
      </WrapWithProvider>
    );
    expect(props.dispatch).not.toHaveBeenCalledWith(
      expect.objectContaining({
        type: at.SAVE_SESSION_PERF_DATA,
        data: expect.objectContaining({
          topsites_icon_stats: expect.anything(),
        }),
      })
    );
  });

  it("closes each editor with only its local state action", () => {
    const props = getDefaultProps();
    const ref = React.createRef();
    renderTopSites(props, ref);
    props.dispatch.mockClear();
    ref.current.onEditFormClose();
    ref.current.onSearchShortcutsFormClose();
    expect(props.dispatch.mock.calls).toEqual([
      [{ type: at.TOP_SITES_CANCEL_EDIT }],
      [{ type: at.TOP_SITES_CLOSE_SEARCH_SHORTCUTS_MODAL }],
    ]);
  });
});
