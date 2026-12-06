import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Cookie, FolderOpen, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/common/Button";
import { fileDialog } from "@/services/fileDialog";
import { toIpcError } from "@/services/ipc";
import { providers } from "@/services/providers";
import { useToastStore } from "@/stores/toastStore";

const KEY = ["providers", "ytdlp-options"] as const;

/**
 * Optional cookies.txt for yt-dlp. YouTube often answers anonymous requests
 * with "Sign in to confirm you're not a bot"; giving yt-dlp the cookies of a
 * signed-in browser is the reliable fix. The file is read by yt-dlp only and
 * never uploaded anywhere by Veyra.
 */
export function YtdlpCookies() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((state) => state.push);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = useQuery({ queryKey: KEY, queryFn: () => providers.ytdlpOptions(), retry: false, staleTime: 30_000 });

  if (!options.data?.supported) return null;
  const saved = options.data.cookiesPath;

  const save = async (path: string | null) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await providers.setYtdlpOptions(path);
      queryClient.setQueryData(KEY, next);
      setDraft("");
      pushToast(path ? "Cookies file saved" : "Cookies file removed");
    } catch (caught) {
      setError(toIpcError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  const browse = async () => {
    try {
      const picked = await fileDialog.pickCookies(saved ?? undefined);
      if (picked) await save(picked);
    } catch (caught) {
      setError(toIpcError(caught).message);
    }
  };

  return (
    <div className="mt-4 rounded-[10px] border border-line/60 px-3 py-3">
      <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
        <Cookie size={13} aria-hidden /> Fix &ldquo;confirm you&rsquo;re not a bot&rdquo;
      </p>
      <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
        Export cookies.txt from a browser where you are signed in to YouTube (any &ldquo;cookies.txt&rdquo;
        export extension works), then choose the file. It stays on this computer and is only passed to yt-dlp.
      </p>
      {saved ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 break-all font-mono text-[11px] text-ink-2">{saved}</span>
          <Button size="sm" variant="secondary" disabled={busy} icon={<X size={13} />} onClick={() => void save(null)}>
            Remove
          </Button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="/home/you/Downloads/cookies.txt"
            aria-label="Path to cookies.txt"
            autoComplete="off"
            spellCheck={false}
            className="h-9 min-w-[200px] flex-1 rounded-lg border border-line bg-surface px-3 font-mono text-[12px] text-ink placeholder:font-sans placeholder:text-ink-3 focus:border-line-strong focus:outline-none"
          />
          <Button size="sm" variant="primary" disabled={busy || !draft.trim()} onClick={() => void save(draft)}>
            Save
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} icon={<FolderOpen size={13} />} onClick={() => void browse()}>
            Browse…
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-[11px] text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
