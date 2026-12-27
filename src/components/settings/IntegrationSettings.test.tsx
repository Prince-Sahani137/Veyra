import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IntegrationSettings } from "@/components/settings/IntegrationSettings";
import { call } from "@/services/ipc";
import { useToastStore } from "@/stores/toastStore";
import type { IntegrationsStatus } from "@/types/providers";

vi.mock("@/services/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/ipc")>()),
  call: vi.fn(),
}));

const STATUS: IntegrationsStatus = {
  discord: { supported: true, configured: true, enabled: false, status: "disabled" },
  trayAvailable: true,
  closeToTray: false,
  mediaControlsActive: true,
  credentialBackend: "secret-service",
};

function renderSettings() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <IntegrationSettings />
    </QueryClientProvider>,
  );
}

describe("IntegrationSettings", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    useToastStore.setState({ message: null });
    vi.mocked(call).mockImplementation(async (command) => {
      if (command === "integrations_status") return STATUS;
      throw new Error(`Unexpected ${command}`);
    });
  });

  it("reports the real backend status instead of guessing", async () => {
    vi.mocked(call).mockImplementation(async (command) => {
      if (command === "integrations_status") {
        return {
          ...STATUS,
          discord: { supported: true, configured: true, enabled: true, status: "connected" },
          closeToTray: true,
        };
      }
      throw new Error(`Unexpected ${command}`);
    });

    renderSettings();

    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("Media controls")).toBeInTheDocument();
    expect(screen.getByText(/Now Playing \/ Control Center on macOS/)).toBeInTheDocument();
    expect(screen.getByText("secret-service")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Discord Rich Presence" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch", { name: "Close to tray" })).toHaveAttribute("aria-checked", "true");
  });

  it("enables Discord presence through the typed command", async () => {
    const user = userEvent.setup();
    let enabled = false;
    vi.mocked(call).mockImplementation(async (command, args) => {
      if (command === "integrations_status") {
        return { ...STATUS, discord: { ...STATUS.discord, enabled } };
      }
      if (command === "integrations_set") {
        enabled = Boolean((args as { discordEnabled?: boolean }).discordEnabled);
        return null;
      }
      throw new Error(`Unexpected ${command}`);
    });

    renderSettings();
    const toggle = await screen.findByRole("switch", { name: "Discord Rich Presence" });
    expect(toggle).toHaveAttribute("aria-checked", "false");

    await user.click(toggle);

    expect(call).toHaveBeenCalledWith("integrations_set", { discordEnabled: true });
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    expect(useToastStore.getState().message).toBe("Discord Rich Presence enabled");
  });


  it("explains when the local Android Social SDK AAR is missing", async () => {
    vi.stubGlobal("navigator", { userAgent: "Android" });
    vi.mocked(call).mockImplementation(async (command) => {
      if (command === "integrations_status") {
        return {
          ...STATUS,
          discord: { supported: false, configured: true, enabled: false, status: "disabled" },
          trayAvailable: false,
          mediaControlsActive: false,
        };
      }
      throw new Error(`Unexpected ${command}`);
    });

    renderSettings();

    expect(await screen.findByText(/local Discord Social SDK AAR/)).toBeInTheDocument();
    expect(screen.getByText("SDK missing")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Discord Rich Presence" })).toBeDisabled();
  });

  it("describes the macOS menu bar for close to tray", async () => {
    vi.stubGlobal("navigator", {
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
    });
    vi.mocked(call).mockImplementation(async (command) => {
      if (command === "integrations_status") {
        return {
          ...STATUS,
          trayAvailable: true,
          closeToTray: false,
          credentialBackend: "Apple Keychain",
        };
      }
      throw new Error(`Unexpected ${command}`);
    });

    renderSettings();

    expect(await screen.findByText(/keeps playback running in the menu bar/)).toBeInTheDocument();
    expect(screen.getByText("Apple Keychain")).toBeInTheDocument();
  });

  it("disables controls the desktop cannot provide and explains why", async () => {
    vi.mocked(call).mockImplementation(async (command) => {
      if (command === "integrations_status") {
        return {
          ...STATUS,
          discord: { supported: false, configured: false, enabled: false, status: "disabled" },
          trayAvailable: false,
          mediaControlsActive: false,
          credentialBackend: "unavailable",
        };
      }
      throw new Error(`Unexpected ${command}`);
    });

    renderSettings();

    expect(await screen.findByText(/Available in the desktop app only/)).toBeInTheDocument();
    expect(screen.getByText(/install the AppIndicator extension/)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Discord Rich Presence" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Close to tray" })).toBeDisabled();
  });
});
