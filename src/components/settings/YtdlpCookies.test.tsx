import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { YtdlpCookies } from "@/components/settings/YtdlpCookies";
import { providers } from "@/services/providers";

vi.mock("@/services/providers", () => ({
  providers: { ytdlpOptions: vi.fn(), setYtdlpOptions: vi.fn() },
}));
vi.mock("@/services/fileDialog", () => ({ fileDialog: { pickCookies: vi.fn() } }));

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <YtdlpCookies />
    </QueryClientProvider>,
  );
}

describe("YtdlpCookies", () => {
  beforeEach(() => vi.clearAllMocks());

  it("renders nothing when the build has no YouTube Music support", async () => {
    vi.mocked(providers.ytdlpOptions).mockResolvedValue({ cookiesPath: null, supported: false });
    const { container } = renderIt();
    await waitFor(() => expect(providers.ytdlpOptions).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("saves a typed path and then offers to remove it", async () => {
    vi.mocked(providers.ytdlpOptions).mockResolvedValue({ cookiesPath: null, supported: true });
    vi.mocked(providers.setYtdlpOptions).mockResolvedValueOnce({ cookiesPath: "/home/me/cookies.txt", supported: true });
    renderIt();
    await userEvent.type(await screen.findByLabelText("Path to cookies.txt"), "/home/me/cookies.txt");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(providers.setYtdlpOptions).toHaveBeenCalledWith("/home/me/cookies.txt");
    expect(await screen.findByText("/home/me/cookies.txt")).toBeInTheDocument();

    vi.mocked(providers.setYtdlpOptions).mockResolvedValueOnce({ cookiesPath: null, supported: true });
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(providers.setYtdlpOptions).toHaveBeenLastCalledWith(null);
  });

  it("shows the backend's validation message", async () => {
    vi.mocked(providers.ytdlpOptions).mockResolvedValue({ cookiesPath: null, supported: true });
    vi.mocked(providers.setYtdlpOptions).mockRejectedValueOnce({ code: "INVALID_INPUT", message: "That file does not exist.", retryable: false });
    renderIt();
    await userEvent.type(await screen.findByLabelText("Path to cookies.txt"), "/nope");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That file does not exist.");
  });
});
