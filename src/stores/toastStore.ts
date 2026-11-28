import { create } from "zustand";

let timer: ReturnType<typeof setTimeout> | undefined;

interface ToastState {
  message: string | null;
  push: (message: string) => void;
  dismiss: () => void;
}

/**
 * One transient confirmation at a time. Used for frontend actions that have no
 * visible result elsewhere (queue, playlist creation).
 */
export const useToastStore = create<ToastState>()((set) => ({
  message: null,
  push: (message) => {
    if (timer) clearTimeout(timer);
    set({ message });
    timer = setTimeout(() => set({ message: null }), 2600);
  },
  dismiss: () => {
    if (timer) clearTimeout(timer);
    set({ message: null });
  },
}));
