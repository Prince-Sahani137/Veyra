import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Loader2, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { GlassPanel } from "@/components/common/GlassPanel";
import { APP_IDENTITY } from "@/config/app";
import { call, IpcError } from "@/services/ipc";
import { isTauri } from "@/utils/env";
import { cn } from "@/utils/cn";

interface Probe {
  ok: boolean;
  message: string;
  ms: number;
}

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-8 border-b border-line/50 py-2.5 last:border-0">
      <span className="shrink-0 text-[12.5px] text-ink-3">{label}</span>
      <span
        className={cn(
          "text-right text-[12.5px] text-ink-2",
          mono && "break-all font-mono text-[11px]",
        )}
      >
        {value}
      </span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-5">
      <h2 className="mb-2 px-1 text-[11px] uppercase tracking-[0.16em] text-ink-3">{title}</h2>
      <GlassPanel className="px-5 py-2">{children}</GlassPanel>
    </section>
  );
}

const PLANNED = [
  ["Appearance", "Theme, accent mode, motion and transparency"],
  ["Playback", "Gapless, crossfade, volume normalisation"],
  ["Audio", "Output device and buffer size"],
  ["Providers", "Jamendo, Spotify and their capabilities"],
  ["Discord", "Rich Presence fields and privacy mode"],
  ["Library & cache", "Folders, artwork cache, database"],
];

export function SettingsPage() {
  const { data: info } = useQuery({
    queryKey: ["app-info"],
    queryFn: () => call("app_info"),
    staleTime: Infinity,
    retry: false,
  });
  const { data: paths } = useQuery({
    queryKey: ["app-paths"],
    queryFn: () => call("app_paths"),
    staleTime: Infinity,
    retry: false,
  });

  const [probe, setProbe] = useState<Probe | null>(null);
  const [pending, setPending] = useState(false);

  const name = info?.name ?? APP_IDENTITY.name;
  const version = info?.version ?? APP_IDENTITY.version;
  const identifier = info?.identifier ?? APP_IDENTITY.identifier;
  const platform = info?.platform ?? "browser";

  async function runProbe() {
    setPending(true);
    const started = performance.now();
    try {
      const message = await call("ping", { message: "hello" });
      setProbe({ ok: true, message, ms: Math.round(performance.now() - started) });
    } catch (error) {
      const message =
        error instanceof IpcError ? `${error.code}: ${error.message}` : "Bridge unavailable";
      setProbe({ ok: false, message, ms: Math.round(performance.now() - started) });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="max-w-[760px] pb-10">
      <header className="mb-8">
        <Link
          to="/"
          className="mb-4 inline-flex items-center gap-1.5 text-[11.5px] text-ink-3 transition-colors hover:text-ink-2"
        >
          <ArrowLeft size={13} strokeWidth={2} aria-hidden />
          Home
        </Link>
        <h1 className="font-display text-[46px] leading-none tracking-[-0.02em]">Settings</h1>
        <p className="mt-2 text-[13.5px] text-ink-2">
          Application details and diagnostics. Everything else arrives as the features that
          need it land.
        </p>
      </header>

      <Section title="About">
        <Row label="Name" value={name} />
        <Row label="Version" value={version} />
        <Row label="Identifier" value={identifier} mono />
        <Row label="Platform" value={platform} />
        <Row label="Description" value={info?.description ?? APP_IDENTITY.description} />
      </Section>

      <Section title="Diagnostics">
        {paths ? (
          <>
            <Row label="Config" value={paths.configDir} mono />
            <Row label="Data" value={paths.dataDir} mono />
            <Row label="Cache" value={paths.cacheDir} mono />
            <Row label="Logs" value={paths.logDir} mono />
          </>
        ) : (
          <Row
            label="Paths"
            value={isTauri() ? "Unavailable" : "Only available in the desktop app"}
          />
        )}

        <div className="flex flex-wrap items-center gap-3 border-t border-line/50 py-3">
          <button
            type="button"
            onClick={() => void runProbe()}
            disabled={pending || !isTauri()}
            className={cn(
              "inline-flex h-8 items-center gap-2 rounded-lg border border-line bg-white/[0.05] px-3 text-[12px] text-ink transition-colors",
              "hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-45",
            )}
          >
            {pending && <Loader2 size={13} className="animate-spin" aria-hidden />}
            Test IPC bridge
          </button>

          {!isTauri() && (
            <span className="text-[11.5px] text-ink-3">
              Available in the desktop app
            </span>
          )}

          {probe && (
            <span
              className={cn(
                "inline-flex items-center gap-1.5 text-[11.5px]",
                probe.ok ? "text-accent-2" : "text-ink-2",
              )}
            >
              {probe.ok ? (
                <CheckCircle2 size={13} aria-hidden />
              ) : (
                <TriangleAlert size={13} aria-hidden />
              )}
              {probe.message} · {probe.ms} ms
            </span>
          )}
        </div>
      </Section>

      <Section title="Planned">
        {PLANNED.map(([label, detail]) => (
          <div
            key={label}
            className="flex items-start justify-between gap-8 border-b border-line/50 py-2.5 last:border-0"
          >
            <span className="text-[12.5px] text-ink-2">{label}</span>
            <span className="text-right text-[11.5px] text-ink-3">{detail}</span>
          </div>
        ))}
      </Section>
    </div>
  );
}
