import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { DiscoverPage } from "@/pages/discover";

function renderDiscover() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <DiscoverPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("DiscoverPage", () => {
  it("explains how to get online discovery and still brings back library music", async () => {
    renderDiscover();

    expect(await screen.findByRole("heading", { level: 1, name: "Discover" })).toBeInTheDocument();
    expect(await screen.findByText(/Turn on YouTube Music in/)).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Explore Your Genres" })).toBeInTheDocument();
  });
});
