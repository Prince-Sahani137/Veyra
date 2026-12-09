import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { usePlayerStore } from "@/stores/playerStore";
import { useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import { useUiStore } from "@/stores/uiStore";
import { isAndroid } from "@/utils/env";

export function KeyboardShortcuts() {
  const navigate = useNavigate();
  const location = useLocation();
  const setVolume = usePlayerStore((state) => state.setVolume);
  const toggleMuted = usePlayerStore((state) => state.toggleMuted);
  const toggleQueue = useUiStore((state) => state.toggleQueue);
  const setQueueOpen = useUiStore((state) => state.setQueueOpen);
  const setNowPlayingOpen = useUiStore((state) => state.setNowPlayingOpen);
  const pushToast = useToastStore((state) => state.push);

  useEffect(() => {
    // A phone has no physical keyboard to bind shortcuts to.
    if (isAndroid()) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing = target?.matches("input, textarea, select, [contenteditable='true']");
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === "k") {
        event.preventDefault(); navigate("/search");
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>("main input[type='search']")?.focus());
        return;
      }
      if (editing || event.metaKey || event.ctrlKey || event.altKey) return;
      const player = usePlayerStore.getState();
      if (key === "q") { event.preventDefault(); toggleQueue(); }
      else if (key === "m") { event.preventDefault(); void toggleMuted(); }
      else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        const next = Math.min(1, Math.max(0, player.snapshot.volume + (event.key === "ArrowUp" ? 0.05 : -0.05)));
        void setVolume(next); pushToast(`Volume: ${Math.round(next * 100)}%`);
      } else if (key === " ") { event.preventDefault(); void player.toggle(); }
      else if (event.key === "ArrowLeft" && event.shiftKey) { event.preventDefault(); void player.previous(); }
      else if (event.key === "ArrowRight" && event.shiftKey) { event.preventDefault(); void player.next(); }
      else if (key === "s") { event.preventDefault(); void player.toggleShuffle(); }
      else if (key === "r") { event.preventDefault(); void player.cycleRepeat(); }
      else if (key === "l") {
        event.preventDefault();
        const track = player.snapshot.track;
        if (track) void useLibraryStore.getState().toggleLike(track.id);
      } else if (event.key === "Escape") { setQueueOpen(false); setNowPlayingOpen(false); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, location.pathname, pushToast, setNowPlayingOpen, setQueueOpen, setVolume, toggleMuted, toggleQueue]);
  return null;
}
