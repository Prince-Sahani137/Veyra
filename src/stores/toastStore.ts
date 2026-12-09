import { create } from "zustand";

let timer: ReturnType<typeof setTimeout> | undefined;

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

interface ToastState {
  message: string | null;
  action: ToastAction | null;
  push: (message: string, action?: ToastAction) => void;
  dismiss: () => void;
}

/**
 * One transient confirmation at a time. Used for frontend actions that have no
 * visible result elsewhere (queue, playlist creation). A toast with an action
 * stays longer so there is time to tap it.
 */
export const useToastStore = create<ToastState>()((set) => ({
  message: null,
  action: null,
  push: (message, action) => {
    if (timer) clearTimeout(timer);
    set({ message, action: action ?? null });
    timer = setTimeout(() => set({ message: null, action: null }), action ? 10000 : 2600);
  },
  dismiss: () => {
    if (timer) clearTimeout(timer);
    set({ message: null, action: null });
  },
}));
