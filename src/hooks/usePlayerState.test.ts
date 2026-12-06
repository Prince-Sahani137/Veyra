import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { onPlayerError, onPlayerPosition, onPlayerState } from "@/services/events";
import { IDLE_SNAPSHOT, usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import { usePlayerState } from "@/hooks/usePlayerState";

vi.mock("@/services/events", () => ({
  onPlayerError: vi.fn(),
  onPlayerPosition: vi.fn(),
  onPlayerState: vi.fn(),
}));

describe("usePlayerState player errors", () => {
  beforeEach(() => {
    usePlayerStore.setState({
      snapshot: IDLE_SNAPSHOT,
      status: "ready",
      connected: true,
      error: null,
      pending: false,
      refresh: vi.fn().mockResolvedValue(undefined),
    });
    useToastStore.setState({ message: null });
    vi.mocked(onPlayerState).mockResolvedValue(vi.fn());
    vi.mocked(onPlayerPosition).mockResolvedValue(vi.fn());
    vi.mocked(onPlayerError).mockResolvedValue(vi.fn());
  });

  it("subscribes once and routes the payload through the typed store error", async () => {
    const { result } = renderHook(() => usePlayerState());
    await waitFor(() => expect(onPlayerError).toHaveBeenCalledTimes(1));

    const handler = vi.mocked(onPlayerError).mock.calls[0]?.[0];
    if (!handler) throw new Error("Expected a player error handler");
    act(() => {
      handler({ code: "AUDIO_DEVICE_LOST", message: " USB headphones removed", retryable: true });
      handler({ code: "AUDIO_DEVICE_LOST", message: " USB headphones removed", retryable: true });
    });

    expect(result.current.error).toMatchObject({
      name: "IpcError",
      code: "AUDIO_DEVICE_LOST",
      message: " USB headphones removed",
      retryable: true,
    });
    expect(result.current.snapshot).toBe(IDLE_SNAPSHOT);
    expect(useToastStore.getState().message).toBe(
      "The audio device disconnected. Veyra will try another output. USB headphones removed",
    );
  });

  it("unlistens on teardown and cleans up a subscription that resolves late", async () => {
    const immediateUnlisten = vi.fn();
    vi.mocked(onPlayerError).mockResolvedValue(immediateUnlisten);
    const mounted = renderHook(() => usePlayerState());
    await waitFor(() => expect(onPlayerError).toHaveBeenCalledTimes(1));
    mounted.unmount();
    expect(immediateUnlisten).toHaveBeenCalledTimes(1);

    const lateUnlisten = vi.fn();
    let resolveSubscription: ((unlisten: () => void) => void) | undefined;
    vi.mocked(onPlayerError).mockReturnValue(new Promise((resolve) => {
      resolveSubscription = resolve;
    }));
    const lateMounted = renderHook(() => usePlayerState());
    lateMounted.unmount();

    await act(async () => {
      resolveSubscription?.(lateUnlisten);
      await Promise.resolve();
    });
    expect(lateUnlisten).toHaveBeenCalledTimes(1);
  });
});
