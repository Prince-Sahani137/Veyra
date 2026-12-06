import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { SearchPage } from "@/pages/search";

function renderSearch(route = "/search") {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[route]}>
        <SearchPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("SearchPage", () => {
  it("never shows local library results", async () => {
    const user = userEvent.setup();
    renderSearch();
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "Nocturne");
    expect(screen.queryByRole("heading", { name: "Albums" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View album Night Geometry" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Searching YouTube Music/)).not.toBeInTheDocument();
  });

  it("accepts a deep-linked query and clears the input", async () => {
    const user = userEvent.setup();
    renderSearch("/search?q=Nocturne");
    expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue("Nocturne");
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue("");
  });
});
