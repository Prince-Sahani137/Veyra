import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { YtdlpUpdater } from "@/components/settings/YtdlpUpdater";
import { useToastStore } from "@/stores/toastStore";
import { providers } from "@/services/providers";

vi.mock("@/services/providers", () => ({
  providers: { ytdlpOptions: vi.fn(), updateYtdlp: vi.fn() },
}));

function renderIt() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <YtdlpUpdater />
    </QueryClientProvider>,
  );
}

describe("YtdlpUpdater", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useToastStore.setState({ message: null, action: null });
  });

  it("hides when the updater is unavailable on this platform", async () => {
    vi.mocked(providers.ytdlpOptions).mockResolvedValue({ cookiesPath: null, supported: true, updatable: false });
    const { container } = renderIt();
    await waitFor(() => expect(providers.ytdlpOptions).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("updates yt-dlp and reports the installed version", async () => {
    vi.mocked(providers.ytdlpOptions).mockResolvedValue({ cookiesPath: null, supported: true, updatable: true });
    vi.mocked(providers.updateYtdlp).mockResolvedValue("2026.12.01");
    renderIt();
    const button = await screen.findByRole("button", { name: /Update yt-dlp/i });
    await userEvent.click(button);
    expect(providers.updateYtdlp).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(useToastStore.getState().message).toContain("2026.12.01"));
  });

  it("shows a failed checksum or network error", async () => {
    vi.mocked(providers.ytdlpOptions).mockResolvedValue({ cookiesPath: null, supported: true, updatable: true });
    vi.mocked(providers.updateYtdlp).mockRejectedValue({
      code: "NETWORK",
      message: "yt-dlp download failed its SHA-256 checksum.",
      retryable: true,
    });
    renderIt();
    await userEvent.click(await screen.findByRole("button", { name: /Update yt-dlp/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("SHA-256 checksum");
  });
});
