import type { ProviderStatus, ProviderTrack } from "@/types/providers";

/** A provider row is playable only when the engine can actually stream it. */
export function playable(provider: ProviderStatus, track: ProviderTrack): boolean {
  if (!provider.capabilities.streamAudio) return false;
  // Jamendo search results carry a direct stream URL and a Creative Commons
  // licence; tracks without a licence are never played by Veyra.
  if (provider.id === "jamendo") return Boolean(track.streamUrl && track.license);
  // YouTube Music resolves the stream on play through yt-dlp, so its search
  // results arrive without a direct URL. The backend reports a real error if
  // resolution fails.
  return true;
}
