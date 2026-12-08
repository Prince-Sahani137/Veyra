import { useRef, useState, type ChangeEvent } from "react";

/**
 * Seek-bar helper: while the thumb is dragged only the on-screen position
 * moves; the engine is asked to seek once, when the finger or key is released.
 * Seeking on every step re-opened the stream for each tick and flooded the
 * decoder queue.
 */
export function useScrub(positionMs: number, seek: (positionMs: number) => Promise<void>) {
  const [draft, setDraft] = useState<number | null>(null);
  const draftRef = useRef<number | null>(null);

  const commit = () => {
    const value = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    if (value !== null) void seek(value);
  };

  return {
    /** What the slider and clock should show right now. */
    value: draft ?? positionMs,
    inputProps: {
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        const value = Number(event.target.value);
        draftRef.current = value;
        setDraft(value);
      },
      onPointerUp: commit,
      onPointerCancel: commit,
      onTouchEnd: commit,
      onKeyUp: commit,
      onBlur: commit,
    },
  };
}
