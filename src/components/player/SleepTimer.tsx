import { Moon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { DropdownMenu, type MenuItem } from "@/components/common/DropdownMenu";
import { IconButton } from "@/components/common/IconButton";
import { usePlayerStore } from "@/stores/playerStore";

const MINUTES = [15, 30, 45, 60];

// Kept outside the component so the purity lint does not treat the event
// handler's clock read as a render-time computation.
function deadlineIn(minutes: number) {
  return Date.now() + minutes * 60_000;
}

/**
 * In-memory sleep timer. It pauses the authoritative engine through the same
 * store command the transport uses, so the UI and OS media controls agree.
 */
export function SleepTimer() {
  const track = usePlayerStore((state) => state.snapshot.track);
  const status = usePlayerStore((state) => state.snapshot.status);
  const toggle = usePlayerStore((state) => state.toggle);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [endOfTrack, setEndOfTrack] = useState(false);
  const armedTrack = useRef<string | null>(null);

  useEffect(() => {
    if (deadline === null) return;
    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      setRemaining(left);
      if (left === 0) {
        setDeadline(null);
        if (usePlayerStore.getState().snapshot.status === "playing") void toggle();
      }
    };
    tick();
    const timer = window.setInterval(tick, 1_000);
    return () => window.clearInterval(timer);
  }, [deadline, toggle]);

  useEffect(() => {
    if (!endOfTrack) return;
    const id = track?.id ?? null;
    if (armedTrack.current === null) {
      armedTrack.current = id;
      return;
    }
    if (id !== armedTrack.current) {
      armedTrack.current = null;
      setEndOfTrack(false);
      if (usePlayerStore.getState().snapshot.status === "playing") void toggle();
    }
  }, [endOfTrack, track?.id, toggle]);

  const arm = (minutes: number) => {
    setEndOfTrack(false);
    armedTrack.current = null;
    setDeadline(deadlineIn(minutes));
  };

  const armEndOfTrack = () => {
    setDeadline(null);
    setRemaining(0);
    armedTrack.current = null;
    setEndOfTrack(true);
  };

  const clear = () => {
    setDeadline(null);
    setRemaining(0);
    setEndOfTrack(false);
    armedTrack.current = null;
  };

  const active = deadline !== null || endOfTrack;
  const minutes = Math.ceil(remaining / 60_000);
  const label = endOfTrack
    ? "Sleep timer: end of track"
    : deadline !== null
      ? `Sleep timer: ${minutes} min left`
      : "Sleep timer";

  const items: MenuItem[] = [
    ...(active
      ? [{ id: "off", label: "Turn off timer", onSelect: clear, hint: "Keeps playing" }]
      : []),
    ...MINUTES.map((value) => ({
      id: `min-${value}`,
      label: `${value} minutes`,
      onSelect: () => arm(value),
      hint: deadline !== null && Math.ceil(remaining / 60_000) === value ? "Armed" : undefined,
    })),
    {
      id: "end-of-track",
      label: "End of current track",
      onSelect: armEndOfTrack,
      hint: endOfTrack ? "Armed" : undefined,
    },
  ];

  return (
    <DropdownMenu
      align="end"
      items={items}
      trigger={({ onClick, ...props }) => (
        <IconButton
          {...props}
          label={label}
          title={status === "idle" ? "Start playback to use a sleep timer" : label}
          icon={<Moon size={16} strokeWidth={1.6} />}
          size="sm"
          active={active}
          onClick={onClick}
        />
      )}
    />
  );
}
