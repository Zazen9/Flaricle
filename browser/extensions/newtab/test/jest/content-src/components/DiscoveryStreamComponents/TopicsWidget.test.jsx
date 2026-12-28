import { fireEvent, render } from "@testing-library/react";
import { actionTypes as at } from "common/Actions.mjs";
import { TopicsWidget } from "content-src/components/DiscoveryStreamComponents/TopicsWidget/TopicsWidget";

describe("TopicsWidget", () => {
  it.each([
    ["Technology", "https://getpocket.com/explore/technology"],
    ["Must-Reads", "https://getpocket.com/collections"],
    ["More Topics", "https://getpocket.com/"],
  ])(
    "opens %s without reporting views, clicks or campaign identifiers",
    (name, url) => {
      const dispatch = jest.fn();
      const { getByRole } = render(<TopicsWidget dispatch={dispatch} />);
      expect(dispatch).not.toHaveBeenCalled();
      const link = getByRole("link", { name });
      expect(link).toHaveAttribute("href", url);
      fireEvent.click(link);
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch.mock.calls[0][0]).toMatchObject({
        type: at.OPEN_LINK,
        data: { url },
      });
    }
  );
});
