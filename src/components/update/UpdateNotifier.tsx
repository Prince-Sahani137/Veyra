import {
  CheckCircle2,
  Loader2,
  RefreshCw,
  TriangleAlert,
  X,
} from "lucide-react";
import { useEffect } from "react";

import { Button } from "@/components/common/Button";
import { IconButton } from "@/components/common/IconButton";
import { isUpdaterSupported } from "@/services/updater";
import { useUpdateStore } from "@/stores/updateStore";

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Checks for a signed release at launch and periodically. When one is
 * available, a persistent card offers a one-click download, install and
 * restart; it never auto-dismisses while an update is waiting.
 */
export function UpdateNotifier() {
  const status = useUpdateStore((state) => state.status);
  const update = useUpdateStore((state) => state.update);
  const progress = useUpdateStore((state) => state.progress);
  const error = useUpdateStore((state) => state.error);
  const dismissedVersion = useUpdateStore((state) => state.dismissedVersion);
  const install = useUpdateStore((state) => state.install);
  const restart = useUpdateStore((state) => state.restart);
  const dismiss = useUpdateStore((state) => state.dismiss);

  useEffect(() => {
    if (!isUpdaterSupported()) return;
    const check = () => void useUpdateStore.getState().check();
    check();
    const interval = window.setInterval(check, CHECK_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, []);

  if (!isUpdaterSupported() || !update || dismissedVersion === update.version) return null;

  const busy = status === "downloading" || status === "installing";
  const hasError = status === "error";
  if (status !== "available" && !busy && status !== "ready" && !hasError) return null;

  const percent =
    progress?.total && progress.total > 0
      ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
      : null;

  const title =
    status === "ready"
      ? "Update installed"
      : busy
        ? "Updating Veyra"
        : hasError
          ? "Update failed"
          : "Update available";

  const progressLabel =
    status === "installing"
      ? "Installing update…"
      : percent !== null && progress?.total
        ? `${percent}% · ${formatBytes(progress.downloaded)} of ${formatBytes(progress.total)}`
        : progress
          ? `${formatBytes(progress.downloaded)} downloaded`
          : "Preparing download…";

  return (
    <aside
      aria-label="Software update"
      aria-live="polite"
      className="fixed right-4 top-[calc(env(safe-area-inset-top,0px)+12px)] z-[80] w-[min(360px,calc(100vw-2rem))] md:top-[64px]"
    >
      <div className="glass-panel rounded-[14px] p-4 shadow-float">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-soft text-accent">
            {status === "ready" ? (
              <CheckCircle2 size={16} aria-hidden />
            ) : hasError ? (
              <TriangleAlert size={16} aria-hidden />
            ) : busy ? (
              <Loader2 size={16} className="animate-spin" aria-hidden />
            ) : (
              <RefreshCw size={16} aria-hidden />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-ink">{title}</p>
            <p className="mt-0.5 text-[11.5px] text-ink-3">
              Version {update.currentVersion} → {update.version}
            </p>
          </div>
          {!busy && (
            <IconButton
              label="Dismiss update notification"
              icon={<X size={14} strokeWidth={1.5} />}
              size="sm"
              onClick={dismiss}
            />
          )}
        </div>

        {update.body && (status === "available" || busy || hasError) && (
          <p className="mt-2 max-h-28 overflow-y-auto whitespace-pre-line text-[11.5px] leading-relaxed text-ink-2">
            {update.body}
          </p>
        )}

        {busy && (
          <div className="mt-3">
            <div className="h-1.5 overflow-hidden rounded-full bg-surface">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-200"
                style={{ width: `${status === "installing" ? 100 : (percent ?? 25)}%` }}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-ink-3">{progressLabel}</p>
          </div>
        )}

        {status === "ready" && (
          <p className="mt-2 text-[11.5px] leading-relaxed text-ink-2">
            Version {update.version} is installed. Restart Veyra to use it.
          </p>
        )}

        {error && (
          <p role="alert" className="mt-2 text-[11px] leading-relaxed text-red-300">
            {error}
          </p>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          {status === "available" && (
            <>
              <Button size="sm" variant="ghost" onClick={dismiss}>
                Later
              </Button>
              <Button size="sm" variant="primary" onClick={() => void install()}>
                Update now
              </Button>
            </>
          )}
          {busy && (
            <Button size="sm" variant="secondary" disabled>
              {status === "installing" ? "Installing…" : "Downloading…"}
            </Button>
          )}
          {status === "ready" && (
            <Button size="sm" variant="primary" onClick={() => void restart()}>
              Restart now
            </Button>
          )}
          {hasError && (
            <>
              <Button size="sm" variant="ghost" onClick={dismiss}>
                Later
              </Button>
              <Button size="sm" variant="primary" onClick={() => void install()}>
                Retry update
              </Button>
            </>
          )}
        </div>
      </div>
    </aside>
  );
}
