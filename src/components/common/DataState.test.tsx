import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { DataState } from "@/components/common/DataState";

describe("DataState", () => {
  it("provides loading, error, retry and provider-disconnected states", async () => {
    const retry = vi.fn();
    const { rerender } = render(<DataState status="loading">Content</DataState>);
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
    rerender(<DataState status="error" onRetry={retry}>Content</DataState>);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
    rerender(<DataState status="disconnected">Content</DataState>);
    expect(screen.getByText("No provider connected")).toBeInTheDocument();
    rerender(<DataState>Content</DataState>);
    expect(screen.getByText("Content")).toBeInTheDocument();
  });

  it("shows an offline state without pretending the provider is unavailable", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    render(<DataState status="disconnected">Content</DataState>);
    expect(screen.getByText("You are offline")).toBeInTheDocument();
    expect(screen.queryByText("Content")).not.toBeInTheDocument();
  });
});
