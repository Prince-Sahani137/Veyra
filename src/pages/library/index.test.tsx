import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { LibraryPage } from "@/pages/library";

function renderLibrary(route = "/library") {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[route]}>
        <LibraryPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("LibraryPage", () => {
  it("filters the catalogue by a genre link", async () => {
    renderLibrary("/library?genre=Electronic");

    expect(await screen.findByRole("button", { name: "Clear Electronic filter" })).toBeInTheDocument();
    expect(await screen.findByText("First Light")).toBeInTheDocument();
    expect(screen.queryByText("Paper Sun")).not.toBeInTheDocument();
  });

  it("clears the genre filter", async () => {
    const user = userEvent.setup();
    renderLibrary("/library?genre=Electronic");

    await user.click(await screen.findByRole("button", { name: "Clear Electronic filter" }));

    expect(screen.queryByRole("button", { name: "Clear Electronic filter" })).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Play Paper Sun" })).toBeInTheDocument();
  });
});
