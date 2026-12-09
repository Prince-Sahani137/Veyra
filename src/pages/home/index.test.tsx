import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { HomePage } from "@/pages/home";

function renderHome() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("HomePage", () => {
  it("greets the listener and lays out the new home sections", async () => {
    renderHome();

    expect(
      await screen.findByRole("heading", { level: 1, name: /Up late|Good (morning|afternoon|evening)/ }),
    ).toBeInTheDocument();

    expect(await screen.findByRole("heading", { name: "Continue Listening" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Made For You" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Albums For You" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Artists For You" })).toBeInTheDocument();
  });

  it("fronts the page with a hero that has Play and Radio", async () => {
    renderHome();

    expect(await screen.findByRole("button", { name: /Play Track/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to Queue" })).toBeInTheDocument();
    expect(screen.getByText("More for you")).toBeInTheDocument();
  });

  it("links the Made For You action to the Discover page", async () => {
    renderHome();

    const link = await screen.findByRole("link", { name: /Open Mix Lab/ });
    expect(link).toHaveAttribute("href", "/discover");
  });
});
