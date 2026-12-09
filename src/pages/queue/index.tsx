import { ListMusic, Save, Shuffle, Trash2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/common/Button";
import { PageHeader } from "@/components/common/PageHeader";
import { MobileQueueScreen } from "@/components/mobile/MobileQueue";
import { QueueList } from "@/components/player/QueueList";
import { queueService } from "@/services/queue";
import { useLibraryStore } from "@/stores/libraryStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { formatTotalDuration } from "@/utils/format";

function queuePlaylistName() {
  return `Queue · ${new Date().toLocaleDateString()}`;
}

export function QueuePage() {
  const queue = useQuery({ queryKey: ["library", "queue"], queryFn: queueService.list });
  const clearQueue = useLibraryStore((state) => state.clearQueue);
  const shuffleQueue = useLibraryStore((state) => state.shuffleQueue);
  const hydrateSocial = useLibraryStore((state) => state.hydrateSocial);
  const shuffleEnabled = usePlayerStore((state) => state.snapshot.shuffle);
  const setShuffle = usePlayerStore((state) => state.setShuffle);
  const playerPending = usePlayerStore((state) => state.pending);
  const pushToast = useToastStore((state) => state.push);
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [shufflePending, setShufflePending] = useState(false);
  const mobile = useMediaQuery("(max-width: 767px)");
  const entries = queue.data?.entries ?? [];
  const total = entries.reduce((sum, entry) => sum + entry.durationMs, 0);
  const saveQueue = async () => {
    if (saving || entries.length === 0) return;
    setSaving(true);
    try {
      const playlist = await queueService.saveAsPlaylist(queuePlaylistName());
      await hydrateSocial();
      pushToast("Queue saved as a playlist");
      navigate(`/playlist/${playlist.id}`);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "Could not save the queue.");
    } finally {
      setSaving(false);
    }
  };
  const handleShuffle = async () => {
    if (shufflePending || playerPending || entries.length < 2) return;
    setShufflePending(true);
    try {
      if (shuffleEnabled) {
        if (await setShuffle(false)) pushToast("Shuffle turned off");
      } else if (await shuffleQueue()) {
        if (await setShuffle(true)) pushToast("Upcoming tracks shuffled");
      }
    } finally {
      setShufflePending(false);
    }
  };
  if (mobile) return <MobileQueueScreen />;
  return <div className="max-w-[900px]"><PageHeader eyebrow="Up next" title="Queue" description="Your upcoming songs, including local music and streaming providers." actions={entries.length > 0 && <div className="flex flex-wrap gap-2">{entries.length > 1 && <Button variant={shuffleEnabled ? "primary" : "secondary"} size="sm" icon={<Shuffle size={14} strokeWidth={1.9} />} aria-pressed={shuffleEnabled} disabled={shufflePending || playerPending} onClick={() => void handleShuffle()}>{shufflePending ? "Updating…" : shuffleEnabled ? "Shuffle on" : "Shuffle"}</Button>}<Button variant="secondary" size="sm" icon={<Save size={14} strokeWidth={1.9} />} disabled={saving} onClick={() => void saveQueue()}>{saving ? "Saving…" : "Save as playlist"}</Button><Button variant="secondary" size="sm" icon={<Trash2 size={14} strokeWidth={1.9} />} onClick={() => void clearQueue().then(() => pushToast("Queue cleared"))}>Clear queue</Button></div>} />
    {entries.length > 0 && <p className="mb-4 flex flex-wrap items-center gap-x-2 text-[11.5px] text-ink-3"><ListMusic size={13} strokeWidth={1.8} aria-hidden />{entries.length} {entries.length === 1 ? "track" : "tracks"}{total > 0 && <><span aria-hidden>·</span>{formatTotalDuration(total)}</>}</p>}
    <QueueList />
  </div>;
}
