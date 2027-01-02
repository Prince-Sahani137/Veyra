import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Monitor, Moon, Sun, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";

import appIcon from "@/assets/brand/app-icon.svg";
import { Button } from "@/components/common/Button";
import { PageHeader } from "@/components/common/PageHeader";
import { MobileSettingsScreen } from "@/components/mobile/MobileSettings";
import { LibraryFolders } from "@/components/settings/LibraryFolders";
import { IntegrationSettings } from "@/components/settings/IntegrationSettings";
import { AppearanceSettings } from "@/components/settings/AppearanceSettings";
import { EqualizerSettings } from "@/components/settings/EqualizerSettings";
import { PlaybackSettings } from "@/components/settings/PlaybackSettings";
import { ProviderSettings } from "@/components/settings/ProviderSettings";
import { RecommendationSettings } from "@/components/settings/RecommendationSettings";
import { UpdateSettings } from "@/components/settings/UpdateSettings";
import { APP_IDENTITY } from "@/config/app";
import { call, IpcError } from "@/services/ipc";
import { useMediaQuery } from "@/hooks/useMediaQuery";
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
  { value: "system", label: "System", icon: Monitor },
] as const;

const GLASS_LEVELS = [
  { value: "clear", label: "Clear" },
  { value: "balanced", label: "Balanced" },
  { value: "frosted", label: "Frosted" },
] as const;

export function SettingsPage() {
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const glassIntensity = useUiStore((state) => state.glassIntensity);
  const setGlassIntensity = useUiStore((state) => state.setGlassIntensity);
  const artworkAmbientGlow = useUiStore((state) => state.artworkAmbientGlow);
  const setArtworkAmbientGlow = useUiStore((state) => state.setArtworkAmbientGlow);
  const reduceMotion = useUiStore((state) => state.reduceMotion);
  const setReduceMotion = useUiStore((state) => state.setReduceMotion);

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
  const mobile = useMediaQuery("(max-width: 767px)");

  const name = info?.name ?? APP_IDENTITY.name;
  const version = info?.version ?? APP_IDENTITY.version;
  const identifier = info?.identifier ?? APP_IDENTITY.identifier;
  const platform = info?.platform ?? "browser";

  if (mobile) return <MobileSettingsScreen />;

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
    <div className="settings-shell pb-10">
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
          className="inline-flex gap-1 rounded-full border border-line bg-surface p-1"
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
                  const index = THEMES.findIndex((item) => item.value === theme);
                  const step = event.key === "ArrowRight" ? 1 : -1;
                  const next = THEMES[(index + step + THEMES.length) % THEMES.length]?.value ?? "dark";
                  setTheme(next);
                  document.getElementById(`theme-${next}`)?.focus();
                }}
                id={`theme-${entry.value}`}
                onClick={() => setTheme(entry.value)}
                className={cn(
                  "inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[12px] transition-colors",
                  active
                    ? "bg-nav-active text-ink"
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
        <div className="mt-5 space-y-4">
          <div>
            <span id="glass-level-label" className="block text-[12px] text-ink-2">Liquid Glass intensity</span>
            <div
              role="radiogroup"
              aria-labelledby="glass-level-label"
              className="mt-2 inline-flex gap-1 rounded-full border border-line bg-surface p-1"
            >
              {GLASS_LEVELS.map((level) => (
                <button
                  key={level.value}
                  type="button"
                  role="radio"
                  aria-checked={glassIntensity === level.value}
                  onClick={() => setGlassIntensity(level.value)}
                  className={cn(
                    "h-8 rounded-full px-3.5 text-[12px] transition-colors",
                    glassIntensity === level.value
                      ? "bg-nav-active text-ink"
                      : "text-ink-3 hover:bg-hover hover:text-ink-2",
                  )}
                >
                  {level.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-3">
              Controls how much of the wallpaper and artwork shows through panes. Clear is airier; Frosted keeps dense pages more legible.
            </p>
          </div>
          <div className="flex max-w-[440px] items-start justify-between gap-6">
            <div>
              <span id="ambient-art-label" className="text-[12px] text-ink-2">Artwork ambience</span>
              <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">
                Tints the glass with the current cover. Turn off for a calmer, wallpaper-only stage.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={artworkAmbientGlow}
              aria-labelledby="ambient-art-label"
              onClick={() => setArtworkAmbientGlow(!artworkAmbientGlow)}
              className={cn(
                "relative h-6 w-11 shrink-0 rounded-full border transition-colors",
                artworkAmbientGlow ? "border-line-strong bg-nav-active" : "border-line bg-hover",
              )}
            >
              <span
                className={cn(
                  "absolute top-1/2 left-[3px] h-4 w-4 -translate-y-1/2 rounded-full bg-ink transition-transform",
                  artworkAmbientGlow ? "translate-x-5" : "translate-x-0",
                )}
              />
            </button>
          </div>
          <div className="flex max-w-[440px] items-start justify-between gap-6">
            <div>
              <span id="reduce-motion-label" className="text-[12px] text-ink-2">Reduce motion</span>
              <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">
                Stops drifting ambience and shortens transitions across the app.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={reduceMotion}
              aria-labelledby="reduce-motion-label"
              onClick={() => setReduceMotion(!reduceMotion)}
              className={cn(
                "relative h-6 w-11 shrink-0 rounded-full border transition-colors",
                reduceMotion ? "border-line-strong bg-nav-active" : "border-line bg-hover",
              )}
            >
              <span
                className={cn(
                  "absolute top-1/2 left-[3px] h-4 w-4 -translate-y-1/2 rounded-full bg-ink transition-transform",
                  reduceMotion ? "translate-x-5" : "translate-x-0",
                )}
              />
            </button>
          </div>
          <AppearanceSettings />
        </div>
      </Section>

      <Section
        title="Playback"
        description="Output preferences are stored on this machine. Device availability is reported by the native audio engine."
      >
        <PlaybackSettings />
      </Section>

      <Section
        title="Equalizer"
        description="Audiophile controls applied to local and provider audio. Settings persist on this machine."
      >
        <EqualizerSettings />
      </Section>

      <Section title="Library" description="Local folders, tags and artwork are stored on this machine. Rescan to update changed or removed files.">
        <LibraryFolders />
      </Section>

      <Section
        title="Integrations"
        description="Desktop-only connections. Each one reports its real status instead of guessing, and local playback never needs them."
      >
        <IntegrationSettings />
      </Section>

      <Section
        title="Providers"
        description="Optional online catalogues. Local playback works with no account; each provider is enabled with your own client ID or an explicit switch."
      >
        <ProviderSettings />
        <p className="mt-4 border-t border-line/50 pt-4 text-[12px] text-ink-3">
          <a href="#/import" className="text-accent hover:underline">Import playlists from Spotify or a file →</a>
        </p>
      </Section>

      <Section
        title="Recommendations"
        description="Home shelves are built on this machine. Local only is the default; Local + online adds open similarity data and providers you already enabled."
      >
        <RecommendationSettings />
      </Section>

      <Section title="Keyboard shortcuts" description="Desktop shortcuts available while focus is not inside a text field.">
        <dl className="max-w-[620px] divide-y divide-line/50 border-t border-line/50">
          {[
            ["Ctrl / ⌘ + K", "Open search"],
            ["Space", "Play or pause"],
            ["Q", "Show or hide queue"],
            ["M", "Mute or unmute"],
            ["↑ / ↓", "Adjust volume by 5%"],
            ["Shift + ← / →", "Previous or next track"],
            ["S", "Shuffle"],
            ["R", "Cycle repeat mode"],
            ["L", "Like or unlike the current track"],
            ["Esc", "Close queue or full player"],
          ].map(([keys, label]) => (
            <div key={keys} className="flex items-center justify-between gap-6 py-2.5">
              <dt className="text-[12px] text-ink-2">{label}</dt>
              <dd><kbd className="rounded-md border border-line-strong bg-raised px-2 py-1 font-mono text-[10.5px] text-ink">{keys}</kbd></dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section title="Updates" description="Signed in-app updates from GitHub releases.">
        <UpdateSettings currentVersion={version} />
      </Section>

      <Section title="About" description="Read from the Rust side over the typed IPC bridge.">
        <div className="mb-3 flex items-center gap-3">
          <img src={appIcon} alt="" aria-hidden draggable={false} className="h-10 w-10 rounded-[11px]" />
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-ink">{name}</p>
            <p className="text-[11.5px] text-ink-3">Version {version}</p>
          </div>
        </div>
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
            <Row label="Downloads" value={paths.downloadsDir} mono />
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
          <li>Folder watching, artwork cache eviction and crash-safe database backups.</li>
          <li>RPM bundles and first-run onboarding.</li>
        </ul>
      </Section>
    </div>
  );
}
