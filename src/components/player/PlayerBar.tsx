import {
  ChevronUp,
  ListMusic,
  Music2,
  Play,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
} from "lucide-react";
import type { ReactNode } from "react";

import { usePlayerStore } from "@/stores/playerStore";

const DISABLED_REASON = "Playback arrives in Milestone 4";

function TransportButton({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled
      aria-label={label}
      title={DISABLED_REASON}
      className="grid h-8 w-8 cursor-not-allowed place-items-center rounded-full text-ink-2 opacity-45"
    >
      {children}
    </button>
  );
}

export function PlayerBar() {
  const snapshot = usePlayerStore((state) => state.snapshot);
  const idle = snapshot.track === null;

  return (
    <div className="absolute inset-x-0 bottom-0 z-20 h-[88px] border-t border-line glass-2 glass-edge">
      <div className="grid h-full grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)] items-center gap-4 px-4">
        {/* Track */}
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-14 w-14 shrink-0 place-items-center rounded-xl border border-line bg-white/[0.03]">
            <Music2 size={19} strokeWidth={1.5} className="text-ink-3" aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-ink-2">
              {idle ? "Nothing playing" : snapshot.track?.title}
            </p>
            <p className="truncate text-[11.5px] text-ink-3">
              {idle ? "Your queue is empty" : snapshot.track?.artist}
            </p>
          </div>
        </div>

        {/* Transport + progress */}
        <div className="flex min-w-0 flex-col items-center gap-1.5">
          <div className="flex items-center gap-1">
            <TransportButton label="Shuffle">
              <Shuffle size={15} strokeWidth={1.9} aria-hidden />
            </TransportButton>
            <TransportButton label="Previous track">
              <SkipBack size={16} strokeWidth={1.9} aria-hidden />
            </TransportButton>
            <button
              type="button"
              disabled
              aria-label="Play"
              title={DISABLED_REASON}
              className="mx-1 grid h-10 w-10 cursor-not-allowed place-items-center rounded-full bg-white/[0.1] text-ink opacity-45"
            >
              <Play size={16} strokeWidth={2} className="translate-x-[1px]" aria-hidden />
            </button>
            <TransportButton label="Next track">
              <SkipForward size={16} strokeWidth={1.9} aria-hidden />
            </TransportButton>
            <TransportButton label="Repeat">
              <Repeat size={15} strokeWidth={1.9} aria-hidden />
            </TransportButton>
          </div>

          <div className="flex w-full max-w-[520px] items-center gap-2.5 text-[10.5px] tabular-nums text-ink-3">
            <span className="w-9 text-right">0:00</span>
            <div className="h-[3px] flex-1 rounded-full bg-white/[0.08]" aria-hidden />
            <span className="w-9">0:00</span>
          </div>
        </div>

        {/* Output controls */}
        <div className="hidden items-center justify-end gap-1.5 md:flex">
          <Volume2 size={16} strokeWidth={1.75} className="text-ink-3 opacity-50" aria-hidden />
          <div className="h-1 w-[72px] rounded-full bg-white/[0.08]" aria-hidden>
            <div className="h-full w-[80%] rounded-full bg-ink-3/40" />
          </div>
          <TransportButton label="Queue">
            <ListMusic size={16} strokeWidth={1.75} aria-hidden />
          </TransportButton>
          <TransportButton label="Expand player">
            <ChevronUp size={16} strokeWidth={1.75} aria-hidden />
          </TransportButton>
        </div>
      </div>
    </div>
  );
}
