import { open } from "@tauri-apps/plugin-dialog";

/**
 * Native single-file selection behind a typed boundary, like `folderDialog`,
 * so tests and the browser preview never need Tauri's dialog IPC.
 */
export const fileDialog = {
  async pickCookies(defaultPath?: string): Promise<string | null> {
    const picked = await open({
      title: "Choose your cookies.txt",
      directory: false,
      multiple: false,
      defaultPath: defaultPath?.trim() || undefined,
      filters: [{ name: "Cookies", extensions: ["txt"] }],
    });
    return typeof picked === "string" ? picked : null;
  },
};
