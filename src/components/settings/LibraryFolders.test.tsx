import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LibraryFolders } from "@/components/settings/LibraryFolders";
import { onLibraryScan } from "@/services/events";
import { folderDialog } from "@/services/folderDialog";
import { libraryService } from "@/services/library";
import { useToastStore } from "@/stores/toastStore";
import type { ScanProgress } from "@/types/library";

vi.mock("@/services/folderDialog", () => ({
  folderDialog: { pick: vi.fn() },
}));
vi.mock("@/services/library", () => ({
  libraryService: {
    folders: vi.fn(),
    addFolder: vi.fn(),
    scanStart: vi.fn(),
    removeFolder: vi.fn(),
  },
}));
vi.mock("@/services/events", () => ({
  onLibraryScan: vi.fn().mockResolvedValue(() => undefined),
}));

function renderFolders() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <LibraryFolders />
    </QueryClientProvider>,
  );
}

describe("LibraryFolders folder picker", () => {
  beforeEach(() => {
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    vi.mocked(folderDialog.pick).mockReset();
    vi.mocked(libraryService.folders).mockResolvedValue([]);
    vi.mocked(libraryService.addFolder).mockResolvedValue([]);
    vi.mocked(libraryService.scanStart).mockResolvedValue(null);
    vi.mocked(libraryService.removeFolder).mockReset();
    useToastStore.setState({ message: null });
  });

  it("places a native selection in the manual field and scans only on confirmation", async () => {
    const user = userEvent.setup();
    vi.mocked(folderDialog.pick).mockResolvedValue("/home/prince/Music/Selected");
    renderFolders();

    await user.click(screen.getByRole("button", { name: "Choose music folder" }));
    expect(folderDialog.pick).toHaveBeenCalledWith({ defaultPath: undefined });
    expect(screen.getByRole("textbox", { name: "Music folder absolute path" })).toHaveValue(
      "/home/prince/Music/Selected",
    );
    expect(libraryService.addFolder).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Add & scan" }));
    expect(libraryService.addFolder).toHaveBeenCalledWith("/home/prince/Music/Selected");
    expect(libraryService.scanStart).toHaveBeenCalledWith("/home/prince/Music/Selected");
  });

  it("does not use an incomplete manual value as the dialog default", async () => {
    const user = userEvent.setup();
    vi.mocked(folderDialog.pick).mockResolvedValue(null);
    renderFolders();

    await user.type(
      screen.getByRole("textbox", { name: "Music folder absolute path" }),
      "relative/Music",
    );
    await user.click(screen.getByRole("button", { name: "Choose music folder" }));
    expect(folderDialog.pick).toHaveBeenCalledWith({ defaultPath: undefined });
  });

  it("treats cancelling the picker as a no-op", async () => {
    const user = userEvent.setup();
    vi.mocked(folderDialog.pick).mockResolvedValue(null);
    renderFolders();

    await user.type(
      screen.getByRole("textbox", { name: "Music folder absolute path" }),
      "/home/prince/Music",
    );
    await user.click(screen.getByRole("button", { name: "Choose music folder" }));

    expect(folderDialog.pick).toHaveBeenCalledWith({ defaultPath: "/home/prince/Music" });
    expect(screen.getByRole("textbox", { name: "Music folder absolute path" })).toHaveValue(
      "/home/prince/Music",
    );
    expect(useToastStore.getState().message).toBeNull();
    expect(libraryService.addFolder).not.toHaveBeenCalled();
  });

  it("keeps manual entry available when the native picker fails", async () => {
    const user = userEvent.setup();
    vi.mocked(folderDialog.pick).mockRejectedValue(new Error("Picker unavailable"));
    renderFolders();

    await user.click(screen.getByRole("button", { name: "Choose music folder" }));
    expect(useToastStore.getState().message).toBe("Picker unavailable");

    await user.type(
      screen.getByRole("textbox", { name: "Music folder absolute path" }),
      "  /srv/music  ",
    );
    await user.click(screen.getByRole("button", { name: "Add & scan" }));
    expect(libraryService.addFolder).toHaveBeenCalledWith("/srv/music");
    expect(libraryService.scanStart).toHaveBeenCalledWith("/srv/music");
  });

  it("asks for confirmation before removing a folder and its tracks", async () => {
    const user = userEvent.setup();
    vi.mocked(libraryService.folders).mockResolvedValue([
      { path: "/music", trackCount: 12, lastScanAt: "1", status: "ready" },
    ]);
    renderFolders();

    await user.click(await screen.findByRole("button", { name: "Remove" }));

    expect(screen.getByRole("dialog", { name: "Remove this folder?" })).toBeInTheDocument();
    expect(screen.getByText(/12 tracks from this folder will be removed from Veyra, including likes and playlist entries/)).toBeInTheDocument();
    expect(libraryService.removeFolder).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Remove this folder?" })).not.toBeInTheDocument());
    expect(libraryService.removeFolder).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(screen.getByRole("button", { name: "Remove folder" }));
    expect(libraryService.removeFolder).toHaveBeenCalledWith("/music");
  });

  it("does not expose native scanning controls in the browser demo", () => {
    vi.unstubAllGlobals();
    vi.stubEnv("VITE_DEMO_MODE", "true");
    renderFolders();

    expect(screen.getByText(/The browser preview uses the demo catalogue/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose music folder" })).not.toBeInTheDocument();
    expect(folderDialog.pick).not.toHaveBeenCalled();
  });

  it("explains an empty scan instead of only reporting zero tracks", async () => {
    let emit: ((progress: ScanProgress) => void) | undefined;
    vi.mocked(onLibraryScan).mockImplementation(async (listener) => {
      emit = listener;
      return () => undefined;
    });
    renderFolders();
    await vi.waitFor(() => expect(emit).toBeDefined());

    act(() =>
      emit!({ folder: "/music", scanned: 0, total: 0, errors: 0, state: "ready" }),
    );

    expect(screen.getByText("Scan complete: 0 tracks")).toBeInTheDocument();
    expect(screen.getByText(/No playable audio files were found/)).toBeInTheDocument();
  });

  it("does not show the empty-folder hint after a real scan", async () => {
    let emit: ((progress: ScanProgress) => void) | undefined;
    vi.mocked(onLibraryScan).mockImplementation(async (listener) => {
      emit = listener;
      return () => undefined;
    });
    renderFolders();
    await vi.waitFor(() => expect(emit).toBeDefined());

    act(() =>
      emit!({ folder: "/home/prince/music", scanned: 176, total: 176, errors: 0, state: "ready" }),
    );

    expect(screen.getByText("Scan complete: 176 tracks")).toBeInTheDocument();
    expect(screen.queryByText(/No playable audio files were found/)).not.toBeInTheDocument();
  });

  it("explains Android unsupported folders instead of showing broken controls", () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 15) Mobile" });
    renderFolders();

    expect(screen.getByText(/Local music folders are not available on Android yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose music folder" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Music folder absolute path" })).not.toBeInTheDocument();
  });
});
