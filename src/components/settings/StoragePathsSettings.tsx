import { useQuery } from "@tanstack/react-query";

import { Button } from "@/components/common/Button";
import { call } from "@/services/ipc";

const PATHS = [
  ["Downloads", "downloadsDir"],
  ["Application data", "dataDir"],
  ["Configuration", "configDir"],
  ["Cache", "cacheDir"],
  ["Logs", "logDir"],
] as const;

/** Read-only paths from the native app; no unsupported filesystem controls are implied. */
export function StoragePathsSettings({ compact = false }: { compact?: boolean }) {
  const query = useQuery({
    queryKey: ["app-paths"],
    queryFn: () => call("app_paths"),
    staleTime: Infinity,
    retry: false,
  });

  const rowClass = compact
    ? "flex items-start justify-between gap-3 border-b border-line/40 py-2 last:border-0"
    : "flex items-start justify-between gap-6 border-b border-line/40 py-2 last:border-0";

  return (
    <div>
      {query.data ? (
        <dl className="max-w-[680px]">
          {PATHS.map(([label, key]) => (
            <div key={key} className={rowClass}>
              <dt className={compact ? "shrink-0 stitch-caption" : "shrink-0 text-[12px] text-ink-3"}>{label}</dt>
              <dd className={compact
                ? "min-w-0 break-all text-right font-mono text-[10.5px] leading-relaxed text-ink-2"
                : "min-w-0 break-all text-right font-mono text-[11px] text-ink-2"}
              >{query.data[key]}</dd>
            </div>
          ))}
        </dl>
      ) : query.isPending ? (
        <p role="status" className={compact ? "stitch-caption" : "text-[12px] text-ink-3"}>Reading device storage paths…</p>
      ) : (
        <p role="alert" className={compact ? "stitch-caption" : "text-[12px] text-ink-3"}>
          Storage paths are unavailable in this environment. {query.error instanceof Error ? query.error.message : "Open the installed Veyra app to inspect them."}
        </p>
      )}

      <p className={compact ? "mt-3 stitch-caption leading-relaxed" : "mt-3 max-w-[640px] text-[11.5px] leading-relaxed text-ink-3"}>
        These are the native paths Veyra currently uses. Cache size reporting, cache eviction and changing the downloads location are not exposed by the current backend, so no files can be removed or relocated from this screen.
      </p>
      <Button
        size="sm"
        variant="secondary"
        className="mt-3"
        onClick={() => void query.refetch()}
        disabled={query.isFetching}
      >
        {query.isFetching ? "Refreshing…" : "Refresh storage paths"}
      </Button>
    </div>
  );
}
