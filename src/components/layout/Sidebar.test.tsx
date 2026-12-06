import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";

import { Sidebar } from "@/components/layout/Sidebar";
import { useUiStore } from "@/stores/uiStore";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar />
    </MemoryRouter>,
  );
}

describe("Sidebar", () => {
  beforeEach(() => {
    useUiStore.setState({ sidebarCollapsed: false });
  });

  it("renders every primary destination", () => {
    renderAt("/");
    const nav = screen.getByRole("complementary", { name: "Primary navigation" });

    for (const label of ["Home", "Discover", "Search", "Library", "Liked Songs", "Settings"]) {
      expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
    }
    expect(nav).toBeInTheDocument();
  });

  it("marks the current route as active", () => {
    renderAt("/library");
    expect(screen.getByRole("link", { name: "Library" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
  });

  it("navigates without a page reload", async () => {
    const user = userEvent.setup();
    renderAt("/");

    await user.click(screen.getByRole("link", { name: "Search" }));

    expect(screen.getByRole("link", { name: "Search" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("hides labels when collapsed and keeps accessible names", () => {
    useUiStore.setState({ sidebarCollapsed: true });
    renderAt("/");

    const home = screen.getByRole("link", { name: "Home" });
    expect(home).toHaveAttribute("aria-label", "Home");
    expect(screen.queryByText("Your Library")).not.toBeInTheDocument();
  });
});
