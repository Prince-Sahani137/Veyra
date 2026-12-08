import { providers } from "@/services/providers";
import { useToastStore } from "@/stores/toastStore";
import type { TrackSummary } from "@/types/models";
import type { ProviderId, ProviderTrack } from "@/types/providers";
import { isAndroid } from "@/utils/env";

/**
 * When the engine cannot decode a YouTube Music stream (even after its Opus
 * retry), offer to save the song to the library instead. The download goes
 * through yt-dlp and ffmpeg, which write a file the decoder can play; it then
 * behaves like any local track (queue, playlists, likes).
 *
 * Returns true when the offer was shown. It is not offered on Android: yt-dlp
 * is not bundled there, so the button would do nothing.
 */
export function offerLocalCopy(track: TrackSummary | null): boolean {
  if (!track || track.isLocal || track.provider !== "ytmusic" || isAndroid()) return false;
  const videoId = track.id.slice(track.provider.length + 1);
  if (!videoId) return false;
  const toast = useToastStore.getState();
  const remote: ProviderTrack = {
    provider: track.provider as ProviderId,
    id: videoId,
    title: track.title,
    artist: track.artist,
    album: track.album,
    durationMs: track.durationMs,
    artworkUrl: track.artworkUrl,
    streamUrl: null,
    externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    license: null,
  };
  toast.push(
    "Veyra can't play this song's audio format. Fix: download it and play the local copy.",
    {
      label: "Download song",
      onClick: async () => {
        const push = useToastStore.getState().push;
        push(`Downloading “${track.title}”…`);
        try {
          await providers.downloadTrack(remote);
          push(`“${track.title}” is in your library.`);
        } catch (error) {
          push(error instanceof Error ? error.message : "Download failed.");
        }
      },
    },
  );
  return true;
}
