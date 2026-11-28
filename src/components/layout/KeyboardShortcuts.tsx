import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { usePlayerStore } from "@/stores/playerStore";
import { useToastStore } from "@/stores/toastStore";
import { useUiStore } from "@/stores/uiStore";

const PLAYBACK_LATER = "Playback controls arrive in Milestone 4";

/** Global commands that only invoke real M2 actions; audio commands stay honest. */
export function KeyboardShortcuts() {
  const navigate = useNavigate();
  const location = useLocation();
  const setVolume = useUiStore((state) => state.setVolume);
  const toggleMuted = useUiStore((state) => state.toggleMuted);
  const toggleQueue = useUiStore((state) => state.toggleQueue);
  const setQueueOpen = useUiStore((state) => state.setQueueOpen);
  const setNowPlayingOpen = useUiStore((state) => state.setNowPlayingOpen);
  const pushToast = useToastStore((state) => state.push);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing = target?.matches("input, textarea, select, [contenteditable='true']");
      const key = event.key.toLowerCase();

      if ((event.metaKey || event.ctrlKey) && key === "k") {
        event.preventDefault();
        navigate("/search");
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>("main input[type='search']")?.focus());
        return;
      }
      if (editing || event.metaKey || event.ctrlKey || event.altKey) return;

      if (key === "q") {
        event.preventDefault();
        toggleQueue();
      } else if (key === "m") {
        event.preventDefault();
        toggleMuted();
        pushToast("Mute preference updated");
      } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        setVolume(useUiStore.getState().volume + (event.key === "ArrowUp" ? 0.05 : -0.05));
        pushToast(`Volume preference: ${Math.round(useUiStore.getState().volume * 100)}%`);
      } else if ([" ", "arrowleft", "arrowright", "s", "r"].includes(key)) {
        if (key.startsWith("arrow") && !event.shiftKey) return;
        event.preventDefault();
        pushToast(PLAYBACK_LATER);
      } else if (key === "l") {
        event.preventDefault();
        const track = usePlayerStore.getState().snapshot.track;
        pushToast(track ? "Like control arrives with the engine library connection" : "Select a track to like it");
      } else if (event.key === "Escape") {
        setQueueOpen(false);
        setNowPlayingOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, location.pathname, pushToast, setNowPlayingOpen, setQueueOpen, setVolume, toggleMuted, toggleQueue]);

  return null;
}
