import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PlaybackSettings } from "@/components/settings/PlaybackSettings";
import { call } from "@/services/ipc";
import { IDLE_SNAPSHOT, usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import type { AudioDeviceInfo, PlayerSnapshot } from "@/types/models";

vi.mock("@/services/ipc", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/services/ipc")>(),
  call: vi.fn(),
}));
vi.mock("@/components/player/VolumeControl", () => ({
  VolumeControl: () => <div>Volume</div>,
}));

const devices: [AudioDeviceInfo, AudioDeviceInfo] = [
  { id: "default", name: "Speakers", isDefault: true },
  { id: "headphones", name: "USB headphones", isDefault: false },
];
function snapshot(outputDevice: PlayerSnapshot["outputDevice"]): PlayerSnapshot {
  return { ...IDLE_SNAPSHOT, outputDevice };
}
function renderSettings() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PlaybackSettings />
    </QueryClientProvider>,
  );
}

describe("PlaybackSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    usePlayerStore.setState({
      snapshot: snapshot(devices[0]),
      pending: false,
      status: "ready",
      connected: true,
      error: null,
    });
    useToastStore.setState({ message: null });
    vi.mocked(call).mockImplementation(async (command) => {
      if (command === "player_devices") return devices;
      throw new Error(`Unexpected ${command}`);
    });
  });

  it("lists outputs, identifies the default and uses the native active selection", async () => {
    renderSettings();
    const select = await screen.findByRole("combobox", { name: "Output device" });
    expect(select).toHaveValue("default");
    expect(screen.getByRole("option", { name: "Speakers (system default) (active)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "USB headphones" })).toBeInTheDocument();
    expect(screen.getByText("Active: Speakers")).toBeInTheDocument();
  });

  it("applies a successful switch from the returned native snapshot", async () => {
    const user = userEvent.setup();
    vi.mocked(call).mockImplementation(async (command) => {
      if (command === "player_devices") return devices;
      if (command === "player_set_device") return snapshot(devices[1]);
      throw new Error(`Unexpected ${command}`);
    });
    renderSettings();
    const select = await screen.findByRole("combobox", { name: "Output device" });
    await user.selectOptions(select, "headphones");
    expect(call).toHaveBeenCalledWith("player_set_device", { deviceId: "headphones" });
    await waitFor(() => expect(select).toHaveValue("headphones"));
    expect(screen.getByText("Active: USB headphones")).toBeInTheDocument();
  });

  it("keeps the old active selection and reports an unknown-device error", async () => {
    const user = userEvent.setup();
    vi.mocked(call).mockImplementation(async (command) => {
      if (command === "player_devices") return devices;
      if (command === "player_set_device") throw { code: "NOT_FOUND", message: "The selected audio output is unavailable", retryable: false, detail: null };
      throw new Error(`Unexpected ${command}`);
    });
    renderSettings();
    const select = await screen.findByRole("combobox", { name: "Output device" });
    await user.selectOptions(select, "headphones");
    await waitFor(() => expect(select).toHaveValue("default"));
    expect(usePlayerStore.getState().snapshot.outputDevice?.id).toBe("default");
    expect(useToastStore.getState().message).toContain("The selected audio output is unavailable");
  });

  it("shows an honest unsupported browser-demo state without faking selection", async () => {
    vi.stubEnv("VITE_DEMO_MODE", "true");
    renderSettings();
    expect(await screen.findByText(/Output device selection is unavailable in the browser demo/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Output device" })).not.toBeInTheDocument();
    expect(call).not.toHaveBeenCalledWith("player_set_device", expect.anything());
  });

  it("toggles gapless playback through the native snapshot", async () => {
    const user = userEvent.setup();
    vi.mocked(call).mockImplementation(async (command) => {
      if (command === "player_devices") return devices;
      if (command === "player_set_gapless") return { ...snapshot(devices[0]), gapless: false };
      if (command === "playback_settings") return { autoplay: true, shuffleStyle: "random" as const };
      if (command === "set_playback_autoplay") return { autoplay: false, shuffleStyle: "random" as const };
      throw new Error(`Unexpected ${command}`);
    });
    renderSettings();
    const toggle = await screen.findByRole("switch", { name: "Gapless playback" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await user.click(toggle);
    expect(call).toHaveBeenCalledWith("player_set_gapless", { gapless: false });
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));
  });

  it("toggles autoplay through the persisted playback setting", async () => {
    const user = userEvent.setup();
    vi.mocked(call).mockImplementation(async (command) => {
      if (command === "player_devices") return devices;
      if (command === "playback_settings") return { autoplay: true, shuffleStyle: "random" as const };
      if (command === "set_playback_autoplay") return { autoplay: false, shuffleStyle: "random" as const };
      throw new Error(`Unexpected ${command}`);
    });
    renderSettings();
    const toggle = await screen.findByRole("switch", { name: "Autoplay" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await user.click(toggle);
    expect(call).toHaveBeenCalledWith("set_playback_autoplay", { enabled: false });
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));
  });

  it("changes the persisted shuffle style", async () => {
    const user = userEvent.setup();
    vi.mocked(call).mockImplementation(async (command) => {
      if (command === "player_devices") return devices;
      if (command === "playback_settings") return { autoplay: true, shuffleStyle: "random" as const };
      if (command === "set_playback_shuffle_style") return { autoplay: true, shuffleStyle: "balanced" as const };
      throw new Error(`Unexpected ${command}`);
    });
    renderSettings();
    const select = await screen.findByRole("combobox", { name: "Shuffle style" });
    await waitFor(() => expect(select).toBeEnabled());
    expect(select).toHaveValue("random");
    await user.selectOptions(select, "balanced");
    expect(call).toHaveBeenCalledWith("set_playback_shuffle_style", { style: "balanced" });
    await waitFor(() => expect(select).toHaveValue("balanced"));
  });
});
