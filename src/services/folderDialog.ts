import { open } from "@tauri-apps/plugin-dialog";

import { isAndroid } from "@/utils/env";

export interface FolderDialogOptions {
  /** Existing path used as the native dialog's initial directory. */
  defaultPath?: string;
}

/**
 * Native folder selection stays behind this typed boundary so browser rendering
 * and tests never need to emulate Tauri's dialog IPC themselves.
 */
export const folderDialog = {
  async pick(options: FolderDialogOptions = {}): Promise<string | null> {
    // Tauri's dialog plugin has no folder picker on Android, and the scanner
    // needs a real filesystem path. Callers already surface thrown errors as a
    // toast; a later milestone replaces this with a MediaStore / SAF flow.
    if (isAndroid()) {
      throw new Error("Choosing a music folder isn't available on Android yet.");
    }
    return open({
      title: "Choose a music folder",
      directory: true,
      multiple: false,
      recursive: true,
      defaultPath: options.defaultPath?.trim() || undefined,
    });
  },
};
