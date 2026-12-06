import { useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Loader2, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Link } from "react-router-dom";

import { Button } from "@/components/common/Button";
import { PageHeader } from "@/components/common/PageHeader";
import { onImportDone, onImportProgress } from "@/services/events";
import { toIpcError, type IpcError } from "@/services/ipc";
import { importService } from "@/services/import";
import { libraryKeys, useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import type { ImportProgress, ImportReport } from "@/types/import";
import { isTauri } from "@/utils/env";

export function ImportPage() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [spotifyUrl, setSpotifyUrl] = useState("");
  const [error, setError] = useState<IpcError | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const playlists = useLibraryStore((state) => state.userPlaylists);
  const pushToast = useToastStore((state) => state.push);

  /** The playlists list lives in a store hydrated once at startup, so a new import must refresh it. */
  async function refreshLibrary() {
    await useLibraryStore.getState().hydrateSocial();
    await queryClient.invalidateQueries({ queryKey: libraryKeys.all });
  }

  async function finishImport(result: ImportReport) {
    setReport(result);
    if (result.playlists > 0) {
      await refreshLibrary();
      if (!result.cancelled) {
        pushToast(`Added ${result.playlists} ${result.playlists === 1 ? "playlist" : "playlists"} to Veyra`);
      }
    }
  }

  useEffect(() => {
    if (!isTauri()) return undefined;
    let unlistenProgress: (() => void) | undefined;
    let unlistenDone: (() => void) | undefined;
    void onImportProgress((p) => setProgress(p)).then((stop) => (unlistenProgress = stop));
    void onImportDone((r) => {
      setReport(r);
      setProgress(null);
      void queryClient.invalidateQueries({ queryKey: libraryKeys.all });
    }).then((stop) => (unlistenDone = stop));
    return () => {
      unlistenProgress?.();
      unlistenDone?.();
    };
  }, [queryClient]);

  async function runSpotifyPublic() {
    if (busy) return;
    const url = spotifyUrl.trim();
    if (!url) return;
    setBusy(true);
    setError(null);
    setReport(null);
    setProgress({ stage: "reading", done: 0, total: 0, message: "Fetching public Spotify playlist…" });
    try {
      const result = await importService.runSpotifyPublic(url, { liked: false, skipDuplicates: true, playlistRefs: [] });
      await finishImport(result);
    } catch (caught) {
      setError(toIpcError(caught));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function runFile() {
    if (busy) return;
    const path = await open({
      title: "Choose Spotify export (JSON or CSV)",
      filters: [
        { name: "Spotify export", extensions: ["json", "csv"] },
      ],
      multiple: false,
      directory: false,
    });
    if (!path || typeof path !== "string") return;
    setBusy(true);
    setError(null);
    setReport(null);
    setProgress({ stage: "reading", done: 0, total: 0, message: "Reading file…" });
    try {
      const result = await importService.runFile(path, { liked: false, skipDuplicates: true, playlistRefs: [] });
      await finishImport(result);
    } catch (caught) {
      setError(toIpcError(caught));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function cancel() {
    try {
      await importService.cancel();
    } catch {
      // ignore
    }
  }

  return (
    <div className="mx-auto max-w-[860px] pb-12">
      <PageHeader
        eyebrow="Import"
        title="Import Spotify Playlist"
        description="Paste a public Spotify playlist URL or upload an exported file. No account or API key needed — tracks are matched against your library and other providers."
      />

      {!isTauri() && (
        <p className="mt-6 text-[13px] text-ink-3">Playlist import is available in the desktop app.</p>
      )}

      {isTauri() && (
        <div className="mt-8 space-y-6">
          <div className="rounded-[12px] border border-line bg-surface p-4">
            <h2 className="text-[13px] font-medium text-ink">From Spotify URL (public playlists only)</h2>
            <p className="mt-1 text-[12px] text-ink-3">
              Works with: <code className="font-mono text-[11px] bg-background px-1.5 rounded">https://open.spotify.com/playlist/…</code> or <code className="font-mono text-[11px] bg-background px-1.5 rounded">spotify:playlist:…</code>
              <br />
              The playlist must be public. Private playlists cannot be read without a Spotify API key.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="https://open.spotify.com/playlist/... or spotify:playlist:..."
                value={spotifyUrl}
                onChange={(e) => setSpotifyUrl(e.target.value)}
                className="flex-1 min-w-[200px] rounded-[8px] border border-line bg-background px-3 py-2 text-[13px] text-ink placeholder-ink-3 focus:outline-none focus:ring-2 focus:ring-primary"
                disabled={busy}
              />
              <Button
                onClick={() => void runSpotifyPublic()}
                disabled={busy || !spotifyUrl.trim()}
                icon={busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : undefined}
              >
                Import from URL
              </Button>
            </div>
          </div>

          <div className="rounded-[12px] border border-line bg-surface p-4">
            <h2 className="text-[13px] font-medium text-ink">From exported file (private playlists)</h2>
            <p className="mt-1 text-[12px] text-ink-3">
              For private playlists, export from Spotify (<a href="https://exportify.playlistmachinery.com/" target="_blank" rel="noopener noreferrer" className="underline text-primary hover:no-underline">Exportify</a> → CSV) or use Spotify&apos;s data export (account → Privacy → Download data → Playlist1.json).
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void runFile()} disabled={busy}>
                Import from file (JSON/CSV)
              </Button>
            </div>
          </div>

          {busy && (
            <div className="flex justify-end">
              <Button variant="ghost" onClick={() => void cancel()}>
                Cancel
              </Button>
            </div>
          )}

          {progress && (
            <div className="rounded-[12px] border border-line bg-surface p-4">
              <p className="text-[12px] text-ink-2">{progress.message || "Working…"}</p>
              {progress.total > 0 && (
                <p className="mt-1 text-[11px] tabular-nums text-ink-3">
                  {progress.done} / {progress.total}
                </p>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="flex items-start gap-1.5 text-[12px] text-danger">
              <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
              <span>{error.message}</span>
            </p>
          )}

          {report && (
            <div className="rounded-[12px] border border-line bg-surface p-4">
              {report.playlists > 0 && (
                <div className="mb-4 rounded-[10px] border border-line bg-background p-3">
                  <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                    <CircleCheck size={15} className="text-accent" aria-hidden />
                    {report.cancelled ? "Partly added to Veyra" : "Added to Veyra"}
                  </p>
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {report.playlistIds.map((id) => (
                      <li key={id}>
                        <Link
                          to={`/playlist/${id}`}
                          className="inline-flex h-8 items-center rounded-full border border-line bg-surface px-3.5 text-[12px] text-ink transition-colors hover:bg-hover"
                        >
                          Open {playlists.find((playlist) => playlist.id === id)?.name ?? "playlist"}
                        </Link>
                      </li>
                    ))}
                    <li>
                      <Link
                        to="/playlists"
                        className="inline-flex h-8 items-center rounded-full px-3.5 text-[12px] text-ink-2 transition-colors hover:bg-hover hover:text-ink"
                      >
                        All playlists
                      </Link>
                    </li>
                  </ul>
                </div>
              )}
              <h3 className="text-[13px] font-medium text-ink">Import report</h3>
              <ul className="mt-2 space-y-1 text-[12px] text-ink-2">
                <li>Playlists added: {report.playlists}</li>
                <li>Items: {report.items} (matched local {report.matchedLocal}, Jamendo {report.matchedJamendo}, YouTube Music {report.matchedYtmusic})</li>
                <li>Unmatched: {report.unmatched}</li>
                <li>Skipped duplicates: {report.skippedDuplicates}</li>
                {report.skippedEpisodes > 0 && <li>Skipped episodes: {report.skippedEpisodes}</li>}
                {report.skippedLocalFiles > 0 && <li>Skipped local files: {report.skippedLocalFiles}</li>}
                {report.cancelled && <li className="text-warning">Cancelled</li>}
              </ul>
              {report.playlists === 1 && report.items + report.skippedDuplicates === 100 && (
                <p className="mt-3 text-[12px] text-warning">
                  Spotify&apos;s public page lists at most 100 songs, so a longer playlist may be cut off. To import
                  every song, export it with Exportify and use the file import.
                </p>
              )}
              {report.unmatchedItems.length > 0 && (
                <div className="mt-4">
                  <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-ink-3">Unmatched (first 50)</p>
                  <ul className="mt-2 max-h-64 space-y-1 overflow-auto text-[12px] text-ink-2">
                    {report.unmatchedItems.slice(0, 50).map((item, i) => (
                      <li key={`${item.sourceRef}-${i}`}>
                        {item.title} — {item.artist}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}