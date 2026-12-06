import { ListMusic, Save, Shuffle, Trash2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/common/Button";
import { PageHeader } from "@/components/common/PageHeader";
import { QueueList } from "@/components/player/QueueList";
import { queueService } from "@/services/queue";
import { useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import { formatTotalDuration } from "@/utils/format";

function queuePlaylistName() {
  return `Queue · ${new Date().toLocaleDateString()}`;
}

export function QueuePage() {
  const queue = useQuery({ queryKey: ["library", "queue"], queryFn: queueService.list });
  const clearQueue = useLibraryStore((state) => state.clearQueue);
  const shuffleQueue = useLibraryStore((state) => state.shuffleQueue);
  const createPlaylist = useLibraryStore((state) => state.createPlaylist);
  const addTrackToPlaylist = useLibraryStore((state) => state.addTrackToPlaylist);
  const pushToast = useToastStore((state) => state.push);
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const entries = queue.data?.entries ?? [];
  const total = entries.reduce((sum, entry) => sum + entry.durationMs, 0);
  const saveQueue = async () => {
    if (saving || entries.length === 0) return;
    const local = entries.filter((entry) => entry.isLocal);
    if (local.length === 0) {
      pushToast("Only local tracks can be saved to a playlist");
      return;
    }
    setSaving(true);
    try {
      const id = await createPlaylist(queuePlaylistName(), "Saved from the queue");
      for (const entry of local) await addTrackToPlaylist(id, entry.trackId);
      pushToast(
        local.length === entries.length
          ? "Queue saved as a playlist"
          : `Queue saved with ${local.length} local tracks; remote tracks were skipped`,
      );
      navigate(`/playlist/${id}`);
    } catch {
      // The library store already reported the failure as a toast.
    } finally {
      setSaving(false);
    }
  };
  return <div className="max-w-[900px]"><PageHeader eyebrow="Up next" title="Queue" description="Tracks you have lined up, ordered and saved by the native library." actions={entries.length > 0 && <div className="flex gap-2">{entries.length > 1 && <Button variant="secondary" size="sm" icon={<Shuffle size={14} strokeWidth={1.9} />} onClick={() => void shuffleQueue()}>Shuffle</Button>}<Button variant="secondary" size="sm" icon={<Save size={14} strokeWidth={1.9} />} disabled={saving} onClick={() => void saveQueue()}>{saving ? "Saving…" : "Save as playlist"}</Button><Button variant="secondary" size="sm" icon={<Trash2 size={14} strokeWidth={1.9} />} onClick={() => void clearQueue().then(() => pushToast("Queue cleared"))}>Clear queue</Button></div>} />
    {entries.length > 0 && <p className="mb-4 flex flex-wrap items-center gap-x-2 text-[11.5px] text-ink-3"><ListMusic size={13} strokeWidth={1.8} aria-hidden />{entries.length} {entries.length === 1 ? "track" : "tracks"}{total > 0 && <><span aria-hidden>·</span>{formatTotalDuration(total)}</>}</p>}
    <QueueList />
  </div>;
}
