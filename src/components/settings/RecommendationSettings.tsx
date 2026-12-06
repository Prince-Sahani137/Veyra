import { useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/common/Button";
import { recommendKeys, useRecommendStatus } from "@/hooks/useShelves";
import { toIpcError, type IpcError } from "@/services/ipc";
import { recommendService } from "@/services/recommend";
import { cn } from "@/utils/cn";
import { isTauri } from "@/utils/env";

function Notice({ error }: { error: IpcError | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="mt-2 flex items-start gap-1.5 text-[11.5px] text-danger">
      <TriangleAlert size={12} className="mt-0.5 shrink-0" aria-hidden />
      <span>{error.message}</span>
    </p>
  );
}

const MODES = [
  { value: "local", label: "Local only", copy: "Built only from this library and listening history." },
  { value: "online", label: "Local + online", copy: "Also asks ListenBrainz, Last.fm and enabled providers." },
] as const;

export function RecommendationSettings() {
  const queryClient = useQueryClient();
  const { data: status } = useRecommendStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<IpcError | null>(null);
  const [keyDraft, setKeyDraft] = useState("");

  const mode = status?.mode ?? "local";

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: recommendKeys.shelves });
      await queryClient.invalidateQueries({ queryKey: recommendKeys.status });
    } catch (caught) {
      setError(toIpcError(caught));
    } finally {
      setBusy(false);
    }
  }

  if (!isTauri()) {
    return <p className="text-[12.5px] text-ink-3">Available in the desktop app.</p>;
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-2 sm:grid-cols-2">
        {MODES.map((entry) => (
          <button
            key={entry.value}
            type="button"
            onClick={() => void run(() => recommendService.setMode(entry.value))}
            disabled={busy}
            aria-pressed={mode === entry.value}
            className={cn(
              "rounded-[12px] border px-4 py-3 text-left transition-colors disabled:opacity-60",
              mode === entry.value
                ? "border-line-strong bg-hover text-ink"
                : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink",
            )}
          >
            <span className="block text-[12.5px] font-medium">{entry.label}</span>
            <span className="mt-0.5 block text-[11.5px] leading-relaxed text-ink-3">{entry.copy}</span>
          </button>
        ))}
      </div>

      {mode === "online" && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const value = keyDraft.trim();
            if (value) void run(() => recommendService.setLastfmKey(value));
          }}
        >
          <label className="min-w-0 flex-1">
            <span className="mb-1 block text-[11.5px] text-ink-3">
              Last.fm API key (optional, stored locally)
            </span>
            <input
              type="password"
              value={keyDraft}
              onChange={(event) => setKeyDraft(event.target.value)}
              placeholder={status?.lastfmConfigured ? "Key saved — enter a new one to replace" : "32-character API key"}
              autoComplete="off"
              spellCheck={false}
              className="h-9 w-full rounded-[10px] border border-line bg-surface px-3 text-[12.5px] text-ink placeholder:text-ink-3 focus:border-line-strong focus:outline-none"
            />
          </label>
          <Button type="submit" size="sm" variant="secondary" disabled={busy || !keyDraft.trim()}>
            Save key
          </Button>
          {status?.lastfmConfigured && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void run(() => recommendService.setLastfmKey(null))}
            >
              Remove
            </Button>
          )}
        </form>
      )}

      <div className="flex flex-wrap items-center gap-3 border-t border-line/50 pt-4">
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || status?.refreshing}
          onClick={() => void run(() => recommendService.refresh(true))}
          icon={
            busy || status?.refreshing ? (
              <Loader2 size={13} className="animate-spin" aria-hidden />
            ) : (
              <RefreshCw size={13} strokeWidth={1.8} aria-hidden />
            )
          }
        >
          Refresh recommendations
        </Button>
        <span className="text-[11.5px] text-ink-3">
          {status?.lastGeneratedAt
            ? `Last built ${new Date(status.lastGeneratedAt * 1000).toLocaleString()}`
            : "Not built yet"}
          {status?.sources?.length ? ` · ${status.sources.join(" · ")}` : ""}
        </span>
      </div>

      <Notice error={error} />
    </div>
  );
}
