import { FolderOpen, FolderPlus, RefreshCw, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/common/Button";
import { EmptyState } from "@/components/common/EmptyState";
import { LoadingState } from "@/components/common/LoadingState";
import { Modal } from "@/components/common/Modal";
import { onLibraryScan } from "@/services/events";
import { folderDialog } from "@/services/folderDialog";
import { libraryService } from "@/services/library";
import { libraryKeys } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import { isAndroid, isDemoEnabled } from "@/utils/env";
import type { ScanProgress } from "@/types/library";

export function LibraryFolders({ compact = false }: { compact?: boolean }) {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((state) => state.push);
  const [path, setPath] = useState("");
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [pending, setPending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [picking, setPicking] = useState(false);
  const [folderToRemove, setFolderToRemove] = useState<string | null>(null);
  const folders = useQuery({ queryKey: libraryKeys.folders(), queryFn: libraryService.folders });
  useEffect(() => {
    let disposed = false; let unlisten: (() => void) | undefined;
    void onLibraryScan((next) => {
      setProgress(next);
      if (next.state !== "scanning") {
        setPending(false); setCancelling(false);
        void queryClient.invalidateQueries({ queryKey: libraryKeys.all });
      }
    }).then((fn) => { if (disposed) fn(); else unlisten = fn; });
    return () => { disposed = true; unlisten?.(); };
  }, [queryClient]);
  const start = async (folderPath = path) => {
    const trimmed = folderPath.trim(); if (!trimmed || pending) return;
    setPending(true); setProgress(null);
    try { await libraryService.addFolder(trimmed); await libraryService.scanStart(trimmed); setPath(""); await queryClient.invalidateQueries({ queryKey: libraryKeys.folders() }); }
    catch (error) { setPending(false); pushToast(error instanceof Error ? error.message : "Could not add that folder"); }
  };
  const pickFolder = async () => {
    if (picking || pending) return; setPicking(true);
    try { const selected = await folderDialog.pick({ defaultPath: path.startsWith("/") ? path : undefined }); if (selected !== null) setPath(selected); }
    catch (error) { pushToast(error instanceof Error ? error.message : "Could not open the folder picker. Enter an absolute path instead."); }
    finally { setPicking(false); }
  };
  const cancel = async () => {
    setCancelling(true);
    try { await libraryService.scanCancel(); } catch (error) { setCancelling(false); pushToast(error instanceof Error ? error.message : "Could not cancel scan."); }
  };
  const removeFolder = async (folderPath: string) => {
    setPending(true);
    try {
      await libraryService.removeFolder(folderPath);
      await queryClient.invalidateQueries({ queryKey: libraryKeys.all });
      pushToast("Folder removed");
      setFolderToRemove(null);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "Could not remove that folder");
    } finally {
      setPending(false);
    }
  };
  if (isDemoEnabled()) return <p className="text-[12px] text-ink-3">The browser preview uses the demo catalogue. Folder scanning is available in the desktop app.</p>;
  if (isAndroid()) return <p className="rounded-xl border border-line/60 bg-panel px-3 py-3 text-[12px] leading-relaxed text-ink-3">Local music folders are not available on Android yet. Search and play from YouTube Music, or import a playlist in the meantime.</p>;
  return <div>
    <div className="flex flex-wrap items-center gap-2"><Button size="sm" onClick={() => void pickFolder()} disabled={pending || picking} icon={<FolderOpen size={14} aria-hidden />}>{picking ? "Choosing folder…" : "Choose music folder"}</Button>{!compact && <span className="text-[11.5px] text-ink-3">Uses your system’s native folder picker.</span>}</div>
    <form className="mt-4 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void start(); }}><label className="min-w-0 flex-1"><span className="sr-only">Music folder absolute path</span><input type="text" required value={path} onChange={(event) => setPath(event.target.value)} placeholder="/home/you/Music" disabled={pending || picking} aria-describedby="folder-path-help" className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-[12px] text-ink placeholder:text-ink-3 focus:border-line-strong focus:outline-none" /></label><Button type="submit" variant="primary" size="sm" disabled={!path.trim() || pending || picking} icon={<FolderPlus size={14} aria-hidden />}>Add & scan</Button></form>
    <p id="folder-path-help" className="mt-2 text-[11.5px] text-ink-3">Or enter an absolute folder path. Nothing is uploaded; tags and artwork stay on this machine.</p>
    {progress && <div className="mt-4 border-y border-line/60 py-3 text-[12px] text-ink-2" role="status" aria-live="polite"><div className="flex items-center justify-between gap-3"><span>{progress.state === "scanning" ? `Scanning ${progress.scanned}${progress.total ? ` of ${progress.total}` : ""} tracks…` : progress.state === "ready" ? `Scan complete: ${progress.scanned} tracks${progress.errors ? `, ${progress.errors} errors` : ""}` : progress.state === "cancelled" ? `Scan cancelled after ${progress.scanned} tracks` : "Scan failed"}</span>{progress.state === "scanning" && <Button size="sm" variant="ghost" disabled={cancelling} onClick={() => void cancel()} icon={<X size={13} />}>{cancelling ? "Cancelling…" : "Cancel"}</Button>}</div>{progress.state === "scanning" && <div className="mt-2 h-1 overflow-hidden rounded-full bg-hover"><div className="h-full rounded-full bg-accent transition-[width]" style={{ width: progress.total ? `${Math.min(100, progress.scanned / progress.total * 100)}%` : "35%" }} /></div>}</div>}
    {progress?.state === "ready" && progress.scanned === 0 && <p className="mt-2 text-[11.5px] leading-relaxed text-ink-3">No playable audio files were found in that folder. Veyra reads FLAC, MP3, M4A, AAC, OGG, Opus and WAV, including subfolders. Check that the path is the folder that contains your music, then rescan.</p>}
    {folders.isPending ? <LoadingState rows={2} /> : folders.isError ? <EmptyState icon={FolderOpen} title="Could not load folders" description={folders.error instanceof Error ? folders.error.message : "Try again."} action={<Button size="sm" onClick={() => void folders.refetch()}>Try again</Button>} /> : (folders.data.length === 0 ? <p className="mt-4 text-[12px] text-ink-3">No music folders yet.</p> : <ul className="mt-4 divide-y divide-line/50">{folders.data.map((folder) => <li key={folder.path} className="flex items-center gap-3 py-3"><div className="min-w-0 flex-1"><p className="truncate text-[12.5px] text-ink" title={folder.path}>{folder.path}</p><p className="mt-1 text-[11px] text-ink-3">{folder.trackCount} tracks · {folder.status}</p></div><Button variant="ghost" size="sm" disabled={pending} onClick={() => void start(folder.path)} icon={<RefreshCw size={13} />}>Rescan</Button><Button variant="ghost" size="sm" disabled={pending} onClick={() => setFolderToRemove(folder.path)} icon={<Trash2 size={13} />}>Remove</Button></li>)}</ul>)}
    <Modal
      open={folderToRemove !== null}
      onClose={() => { if (!pending) setFolderToRemove(null); }}
      title="Remove this folder?"
      description={folderToRemove ?? undefined}
      footer={<><Button size="sm" variant="ghost" disabled={pending} onClick={() => setFolderToRemove(null)}>Cancel</Button><Button size="sm" variant="danger" disabled={pending} onClick={() => { if (folderToRemove) void removeFolder(folderToRemove); }}>{pending ? "Removing…" : "Remove folder"}</Button></>}
    >
      <p className="text-[12.5px] leading-relaxed text-ink-2">
        {(() => {
          const count = folders.data?.find((folder) => folder.path === folderToRemove)?.trackCount ?? 0;
          return `${count === 1 ? "1 track" : `${count} tracks`} from this folder will be removed from Veyra, including likes and playlist entries for ${count === 1 ? "that track" : "those tracks"}. Your audio files on disk are not deleted.`;
        })()}
      </p>
    </Modal>
  </div>;
}
