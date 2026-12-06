import { call } from "@/services/ipc";

export interface PlaybackSettings {
  autoplay: boolean;
}

/** Whether a finished queue may append local recommendations. */
export const playbackSettingsService = {
  get: () => call("playback_settings"),
  setAutoplay: (enabled: boolean) => call("set_playback_autoplay", { enabled }),
};
