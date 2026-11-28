import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Monitor, Moon, Sun, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/common/Button";
import { PageHeader } from "@/components/common/PageHeader";
import { VolumeControl } from "@/components/player/VolumeControl";
import { APP_IDENTITY } from "@/config/app";
import { call, IpcError } from "@/services/ipc";
import { useUiStore } from "@/stores/uiStore";
import { cn } from "@/utils/cn";
import { isTauri } from "@/utils/env";

interface Probe {
  ok: boolean;
  message: string;
  ms: number;
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-x-10 gap-y-3 border-t border-line/60 py-7 md:grid-cols-[220px_minmax(0,1fr)]">
      <div>
        <h2 className="text-[13px] font-medium text-ink">{title}</h2>
        {description && (
          <p className="mt-1 max-w-[220px] text-[11.5px] leading-relaxed text-ink-3">
            {description}
          </p>
        )}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-8 border-b border-line/40 py-2 last:border-0">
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

const THEMES = [
  { value: "dark", label: "Dark", icon: Moon },
  { value: "light", label: "Light", icon: Sun },
] as const;

export function SettingsPage() {
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);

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
    <div className="max-w-[860px] pb-10">
      <PageHeader
        eyebrow="Preferences"
        title="Settings"
        description="Appearance and output preferences are saved on this machine. Everything else appears as the feature that needs it lands."
      />

      <Section
        title="Appearance"
        description="The light theme is a full variant, not an inverted filter."
      >
        <div
          role="radiogroup"
          aria-label="Theme"
          className="inline-flex gap-1 rounded-full border border-line bg-white/[0.025] p-1"
        >
          {THEMES.map((entry) => {
            const Icon = entry.icon;
            const active = theme === entry.value;
            return (
              <button
                key={entry.value}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                  event.preventDefault();
                  const next = theme === "dark" ? "light" : "dark";
                  setTheme(next);
                  document.getElementById(`theme-${next}`)?.focus();
                }}
                id={`theme-${entry.value}`}
                onClick={() => setTheme(entry.value)}
                className={cn(
                  "inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[12px] transition-colors",
                  active
                    ? "bg-white/[0.09] text-ink"
                    : "text-ink-3 hover:bg-hover hover:text-ink-2",
                )}
              >
                <Icon size={14} strokeWidth={1.8} aria-hidden />
                {entry.label}
              </button>
            );
          })}
        </div>
        <p className="mt-2.5 text-[11.5px] text-ink-3">
          Reduced motion and reduced transparency are honoured from your desktop settings.
        </p>
      </Section>

      <Section
        title="Playback"
        description="No audio engine is connected yet, so transport controls stay disabled."
      >
        <div className="flex flex-wrap items-center gap-3">
          <VolumeControl />
          <span className="text-[11.5px] text-ink-3">Saved preference · applied in Milestone 4</span>
        </div>
        <p className="mt-3 flex items-center gap-1.5 text-[11.5px] text-ink-3">
          <Monitor size={13} strokeWidth={1.8} aria-hidden />
          Output device selection arrives with the engine.
        </p>
      </Section>

      <Section title="About" description="Read from the Rust side over the typed IPC bridge.">
        <Row label="Name" value={name} />
        <Row label="Version" value={version} />
        <Row label="Identifier" value={identifier} mono />
        <Row label="Platform" value={platform} />
        <Row label="Description" value={info?.description ?? APP_IDENTITY.description} />
      </Section>

      <Section title="Diagnostics" description="Local paths and a live bridge check.">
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

        <div className="flex flex-wrap items-center gap-3 pt-3">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void runProbe()}
            disabled={pending || !isTauri()}
            icon={
              pending ? (
                <Loader2 size={13} className="animate-spin" aria-hidden />
              ) : (
                <CheckCircle2 size={13} strokeWidth={1.9} aria-hidden />
              )
            }
          >
            Test IPC bridge
          </Button>

          {!isTauri() && (
            <span className="text-[11.5px] text-ink-3">Available in the desktop app</span>
          )}

          {probe && (
            <span
              className={cn(
                "inline-flex items-center gap-1.5 text-[11.5px]",
                probe.ok ? "text-success" : "text-warning",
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

      <Section title="Coming later" description="Not stubbed with dead controls on purpose.">
        <ul className="space-y-2 text-[12.5px] text-ink-3">
          <li>Library folders, artwork cache and the SQLite database — Milestone 3.</li>
          <li>Audio engine, gapless playback and queue hand-over — Milestone 4.</li>
          <li>Provider sign-in and capability negotiation — Milestone 5.</li>
          <li>Discord Rich Presence and privacy controls — Milestone 6.</li>
        </ul>
      </Section>
    </div>
  );
}
