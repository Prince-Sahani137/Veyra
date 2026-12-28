import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LoadMore } from "@/components/common/LoadMore";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LoadMore", () => {
  it("loads the next page from the button and from the scroll sentinel", () => {
    let trigger: ((entries: Array<{ isIntersecting: boolean }>) => void) | undefined;
    class MockObserver {
      constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
        trigger = callback;
      }
      observe = vi.fn();
      disconnect = vi.fn();
    }
    vi.stubGlobal("IntersectionObserver", MockObserver);
    const onLoadMore = vi.fn();

    render(<LoadMore hasMore loading={false} onLoadMore={onLoadMore} />);

    act(() => trigger?.([{ isIntersecting: true }]));
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    return userEvent.setup().click(screen.getByRole("button", { name: "Load more" })).then(() => {
      expect(onLoadMore).toHaveBeenCalledTimes(2);
    });
  });

  it("renders nothing when there are no more pages", () => {
    const { container } = render(<LoadMore hasMore={false} onLoadMore={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
