import { FolderPlus } from "lucide-react";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/common/Button";
import { EmptyState } from "@/components/common/EmptyState";
import { LibraryFolders } from "@/components/settings/LibraryFolders";
import { folderDialog } from "@/services/folderDialog";
import { libraryService } from "@/services/library";
import { libraryKeys } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";
import { isDemoEnabled } from "@/utils/env";

/** Primary empty-library action: choose, add and scan in one confirmed gesture. */
export function AddMusicButton({ onAdded }: { onAdded?: () => void }) {
  const [pending, setPending] = useState(false);
  const pushToast = useToastStore((state) => state.push);
  const queryClient = useQueryClient();
  const add = async () => {
    if (pending) return;
    setPending(true);
    try {
      const path = await folderDialog.pick();
      if (path) { await libraryService.addFolder(path); await libraryService.scanStart(path); await queryClient.invalidateQueries({ queryKey: libraryKeys.folders() }); onAdded?.(); }
    } catch (error) { pushToast(error instanceof Error ? error.message : "Could not add that folder."); }
    finally { setPending(false); }
  };
  return <Button variant="primary" disabled={pending || isDemoEnabled()} icon={<FolderPlus size={14} />} onClick={() => void add()}>{pending ? "Adding…" : "Add music folder"}</Button>;
}

export function LibraryOnboarding() {
  return <div className="mx-auto max-w-[700px]"><EmptyState icon={FolderPlus} title="Start your local library" description="Choose a folder of music. Veyra reads tags and artwork on this machine; nothing is uploaded. You can cancel a scan at any time." action={<AddMusicButton />} className="mb-5" /><LibraryFolders compact /></div>;
}
