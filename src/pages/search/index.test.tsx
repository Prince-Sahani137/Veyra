import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { SearchPage } from "@/pages/search";

function renderSearch(route = "/search") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <SearchPage />
    </MemoryRouter>,
  );
}

describe("SearchPage", () => {
  it("filters the catalogue as the user types", async () => {
    const user = userEvent.setup();
    renderSearch();
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "Nocturne");
    expect(await screen.findByRole("heading", { name: "Albums" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View album Night Geometry" })).toBeInTheDocument();
    expect(screen.queryByText("Paper Sun")).not.toBeInTheDocument();
  });

  it("accepts a deep-linked query and clears the input", async () => {
    const user = userEvent.setup();
    renderSearch("/search?q=Nocturne");
    expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue("Nocturne");
    expect(
      await screen.findByRole("link", { name: "View album Night Geometry" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue("");
    expect(screen.getByRole("heading", { name: "Browse by genre" })).toBeInTheDocument();
  });
});
