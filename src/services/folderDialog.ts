import { open } from "@tauri-apps/plugin-dialog";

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
    return open({
      title: "Choose a music folder",
      directory: true,
      multiple: false,
      recursive: true,
      defaultPath: options.defaultPath?.trim() || undefined,
    });
  },
};
