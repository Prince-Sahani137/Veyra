import { Loader2, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/common/Button";
import { isUpdaterSupported } from "@/services/updater";
import { useUpdateStore } from "@/stores/updateStore";
import { cn } from "@/utils/cn";
import { isAndroid } from "@/utils/env";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function UpdateSettings({
  currentVersion,
  compact = false,
}: {
  currentVersion?: string;
  compact?: boolean;
}) {
  const status = useUpdateStore((state) => state.status);
  const update = useUpdateStore((state) => state.update);
  const progress = useUpdateStore((state) => state.progress);
  const error = useUpdateStore((state) => state.error);
  const check = useUpdateStore((state) => state.check);
  const install = useUpdateStore((state) => state.install);
  const restart = useUpdateStore((state) => state.restart);

  if (!isUpdaterSupported()) {
    return (
      <div
        className={cn(
          "rounded-[10px] border border-line/60 px-3 py-3 text-[11.5px] leading-relaxed text-ink-3",
          compact && "mt-3",
        )}
      >
        {isAndroid()
          ? "In-app updates are not available on Android yet. Install the newest APK to update Veyra."
          : "In-app updates are available in the installed desktop app."}
      </div>
    );
  }

  const busy = status === "downloading" || status === "installing";
  const percent =
    progress?.total && progress.total > 0
      ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
      : null;

  const current = currentVersion ?? update?.currentVersion;
  let description = "Veyra checks for signed updates on launch and periodically.";
  if (status === "checking") description = "Checking for updates…";
  if (status === "up-to-date") {
    description = `You're on the latest version${current ? ` (${current})` : ""}.`;
  }
  if (status === "available" && update) {
    description = `Version ${update.version} is available${current ? ` (you have ${current})` : ""}.`;
  }
  if (status === "downloading" && update) description = `Downloading version ${update.version}…`;
  if (status === "installing" && update) description = `Installing version ${update.version}…`;
  if (status === "ready" && update) {
    description = `Version ${update.version} is installed. Restart Veyra to finish.`;
  }
  if (status === "error") {
    description = update
      ? `Couldn't install version ${update.version}.`
      : "Couldn't check for updates.";
  }

  let action: ReactNode;
  if (busy) {
    action = (
      <Button
        size="sm"
        variant="secondary"
        disabled
        icon={<Loader2 size={13} className="animate-spin" aria-hidden />}
      >
        {status === "installing" ? "Installing…" : "Downloading…"}
      </Button>
    );
  } else if (status === "checking") {
    action = (
      <Button
        size="sm"
        variant="secondary"
        disabled
        icon={<Loader2 size={13} className="animate-spin" aria-hidden />}
      >
        Checking…
      </Button>
    );
  } else if (status === "ready") {
    action = (
      <Button size="sm" variant="primary" onClick={() => void restart()}>
        Restart now
      </Button>
    );
  } else if ((status === "available" || (status === "error" && update)) && update) {
    action = (
      <Button
        size="sm"
        variant="primary"
        onClick={() => void install()}
        icon={<RefreshCw size={13} aria-hidden />}
      >
        {status === "error" ? "Retry update" : `Update to ${update.version}`}
      </Button>
    );
  } else {
    action = (
      <Button
        size="sm"
        variant="secondary"
        onClick={() => void check({ manual: true })}
        icon={<RefreshCw size={13} aria-hidden />}
      >
        Check for updates
      </Button>
    );
  }

  const progressLabel =
    status === "installing"
      ? "Installing update…"
      : percent !== null && progress?.total
        ? `${percent}% · ${formatBytes(progress.downloaded)} of ${formatBytes(progress.total)}`
        : progress
          ? `${formatBytes(progress.downloaded)} downloaded`
          : "Preparing download…";

  return (
    <div
      className={cn(
        "rounded-[10px] border border-line/60 px-3 py-3",
        compact && "mt-3",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12px] font-medium text-ink">Automatic updates</p>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-3">{description}</p>
        </div>
        {action}
      </div>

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

      {error && (
        <p role="alert" className="mt-2 text-[11px] leading-relaxed text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
