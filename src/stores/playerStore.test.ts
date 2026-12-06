import { beforeEach, describe, expect, it, vi } from "vitest";

import { IpcError } from "@/services/ipc";
import { IDLE_SNAPSHOT, usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";

const playbackError = {
  code: "AUDIO_DECODE",
  message: " damaged.flac: invalid frame",
  retryable: false,
  detail: "decoder returned EINVAL",
};

describe("playerStore error reporting", () => {
  beforeEach(() => {
    usePlayerStore.setState({
      snapshot: IDLE_SNAPSHOT,
      status: "ready",
      connected: true,
      error: null,
      pending: false,
    });
    useToastStore.setState({ message: null });
  });

  it("stores a typed IPC error and shows a useful toast without replacing playback state", () => {
    const snapshot = { ...IDLE_SNAPSHOT, status: "paused" as const };
    usePlayerStore.setState({ snapshot, status: "loading", connected: false });

    usePlayerStore.getState().reportError(playbackError);

    const state = usePlayerStore.getState();
    expect(state.error).toBeInstanceOf(IpcError);
    expect(state.error).toMatchObject(playbackError);
    expect(state.snapshot).toBe(snapshot);
    expect(state.status).toBe("loading");
    expect(state.connected).toBe(false);
    expect(useToastStore.getState().message).toBe(
      "Veyra could not decode this audio file. damaged.flac: invalid frame",
    );
  });

  it("deduplicates identical errors but reports a changed error", () => {
    const push = vi.spyOn(useToastStore.getState(), "push");

    usePlayerStore.getState().reportError(playbackError);
    usePlayerStore.getState().reportError({ ...playbackError });
    expect(push).toHaveBeenCalledTimes(1);

    usePlayerStore.getState().reportError({ ...playbackError, message: " another.flac" });
    expect(push).toHaveBeenCalledTimes(2);
  });

  it("allows a recovered error to be reported again", () => {
    const push = vi.spyOn(useToastStore.getState(), "push");
    usePlayerStore.getState().reportError(playbackError);
    usePlayerStore.getState().apply(IDLE_SNAPSHOT);
    usePlayerStore.getState().reportError(playbackError);

    expect(push).toHaveBeenCalledTimes(2);
    expect(usePlayerStore.getState().error?.code).toBe("AUDIO_DECODE");
  });
});
