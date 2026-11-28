import { ListMusic, Trash2 } from "lucide-react";

import { Button } from "@/components/common/Button";
import { PageHeader } from "@/components/common/PageHeader";
import { QueueList } from "@/components/player/QueueList";
import { useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import { formatTotalDuration } from "@/utils/format";
import { getTracks, tracksDuration } from "@/data/mock";

export function QueuePage() {
  const queue = useLibraryStore((state) => state.queue);
  const clearQueue = useLibraryStore((state) => state.clearQueue);
  const pushToast = useToastStore((state) => state.push);

  const total = tracksDuration(queue);
  const missing = queue.length - getTracks(queue).length;

  return (
    <div className="max-w-[900px]">
      <PageHeader
        eyebrow="Up next"
        title="Queue"
        description="Tracks you have lined up. The queue is stored locally and will hand over to the audio engine in Milestone 4."
        actions={
          queue.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              icon={<Trash2 size={14} strokeWidth={1.9} />}
              onClick={() => {
                clearQueue();
                pushToast("Queue cleared");
              }}
            >
              Clear queue
            </Button>
          )
        }
      />

      {queue.length > 0 && (
        <p className="mb-4 flex flex-wrap items-center gap-x-2 text-[11.5px] text-ink-3">
          <ListMusic size={13} strokeWidth={1.8} aria-hidden />
          {queue.length} {queue.length === 1 ? "track" : "tracks"}
          {total > 0 && (
            <>
              <span aria-hidden>·</span>
              {formatTotalDuration(total)}
            </>
          )}
          {missing > 0 && (
            <>
              <span aria-hidden>·</span>
              {missing} unavailable
            </>
          )}
        </p>
      )}

      <QueueList />
    </div>
  );
}
