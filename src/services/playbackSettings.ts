import { call } from "@/services/ipc";

export type ShuffleStyle = "random" | "balanced" | "fresh";

export interface PlaybackSettings {
  autoplay: boolean;
  shuffleStyle: ShuffleStyle;
}

/** Whether a finished queue may append local recommendations, plus shuffle style. */
export const playbackSettingsService = {
  get: () => call("playback_settings"),
  setAutoplay: (enabled: boolean) => call("set_playback_autoplay", { enabled }),
  setShuffleStyle: (style: ShuffleStyle) => call("set_playback_shuffle_style", { style }),
};
