import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/common/Button";
import { toIpcError } from "@/services/ipc";
import { providers } from "@/services/providers";
import { useToastStore } from "@/stores/toastStore";

const KEY = ["providers", "ytdlp-options"] as const;

/**
 * Downloads the latest official yt-dlp release and installs it into the user's
 * data directory. The backend verifies the release's published SHA-256 before
 * the binary is written, and the updated copy takes priority over the bundled
 * sidecar, so a system package manager is never involved.
 */
export function YtdlpUpdater() {
  const pushToast = useToastStore((state) => state.push);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = useQuery({
    queryKey: KEY,
    queryFn: () => providers.ytdlpOptions(),
    retry: false,
    staleTime: 30_000,
  });

  if (!options.data?.supported || !options.data.updatable) return null;

  const update = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const version = await providers.updateYtdlp();
      pushToast(`yt-dlp updated to ${version}`);
    } catch (caught) {
      setError(toIpcError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 rounded-[10px] border border-line/60 px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12px] font-medium text-ink">Keep yt-dlp up to date</p>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
            Downloads the latest official release from GitHub, verifies its SHA-256 checksum, and
            installs it for this user. The bundled copy is replaced on next launch.
          </p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => void update()}
          icon={<RefreshCw size={13} className={busy ? "animate-spin" : undefined} />}
        >
          {busy ? "Updating…" : "Update yt-dlp"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[11px] text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
