import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Compass,
  Cpu,
  LayoutDashboard,
  Palette,
  Plug,
  Search,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { Chip, StatusDot } from "@/components/common/Chip";
import { GlassPanel } from "@/components/common/GlassPanel";
import { APP_IDENTITY } from "@/config/app";
import { call } from "@/services/ipc";
import { greeting, longDate } from "@/utils/format";

function LiveCard({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return (
    <GlassPanel className="flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between">
        <span className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-white/[0.04] text-accent">
          <Icon size={16} strokeWidth={1.75} aria-hidden />
        </span>
        <span className="inline-flex items-center gap-1.5 text-[10.5px] uppercase tracking-[0.14em] text-ink-3">
          <StatusDot />
          Live
        </span>
      </div>
      <h3 className="text-[14px] font-medium">{title}</h3>
      <div className="text-[12.5px] leading-relaxed text-ink-2">{children}</div>
    </GlassPanel>
  );
}

function DataRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="text-ink-3">{label}</span>
      <span className="truncate font-mono text-[11px] text-ink-2">{value}</span>
    </div>
  );
}

const NEXT_UP: Array<{ label: string; detail: string; icon: LucideIcon }> = [
  { label: "Home & Discover", detail: "Artwork-led rows from your library", icon: Sparkles },
  { label: "Search", detail: "One field across every provider", icon: Search },
  { label: "Library", detail: "Songs, albums, artists, folders", icon: LayoutDashboard },
  { label: "Now Playing", detail: "Full-screen artwork and lyrics", icon: Compass },
];

export function HomePage() {
  const { data: info } = useQuery({
    queryKey: ["app-info"],
    queryFn: () => call("app_info"),
    staleTime: Infinity,
    retry: false,
  });

  const version = info?.version ?? APP_IDENTITY.version;
  const platform = info?.platform ?? "browser";
  const identifier = info?.identifier ?? APP_IDENTITY.identifier;

  return (
    <div className="pb-10">
      <header className="mb-8 flex items-end justify-between gap-6">
        <div>
          <p className="text-[11px] uppercase tracking-[0.2em] text-ink-3">{longDate()}</p>
          <h1 className="mt-1.5 font-display text-[46px] leading-none tracking-[-0.02em]">
            {greeting()}
          </h1>
        </div>
        <p className="hidden pb-1 text-[11.5px] tabular-nums text-ink-3 sm:block">
          {APP_IDENTITY.name} {version}
        </p>
      </header>

      <section className="relative overflow-hidden rounded-[28px] border border-line glass-3 glass-edge p-9 shadow-glass">
        <div
          className="pointer-events-none absolute -right-28 -top-32 h-[420px] w-[420px] rounded-full"
          style={{
            background: "radial-gradient(circle, var(--accent-soft) 0%, transparent 65%)",
          }}
          aria-hidden
        />
        <p className="text-[11px] uppercase tracking-[0.2em] text-ink-3">
          Milestone 1 · Foundation
        </p>
        <h2 className="mt-3 max-w-[620px] font-display text-[54px] leading-[1.03] tracking-[-0.02em]">
          A quieter way to listen.
        </h2>
        <p className="mt-4 max-w-[540px] text-[14px] leading-relaxed text-ink-2">
          Veyra is a native music player for Linux, built around a Rust audio engine, a
          provider-agnostic library and an interface that gets out of the way.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-2">
          <Chip>v{version}</Chip>
          <Chip>{platform}</Chip>
          <Chip>Rust · Tauri 2 · React 19</Chip>
          <Chip muted>Playback engine · Milestone 4</Chip>
        </div>
      </section>

      <section className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <LiveCard icon={LayoutDashboard} title="Shell">
          Frameless window with native controls, a collapsible sidebar and keyboard-friendly
          navigation. The player bar is mounted once and never remounts.
        </LiveCard>
        <LiveCard icon={Palette} title="Design system">
          OKLCH tokens, three glass surfaces, vendored Inter and Instrument Serif, and reduced
          motion and transparency support.
        </LiveCard>
        <LiveCard icon={Plug} title="IPC bridge">
          <div className="space-y-1.5">
            <DataRow label="Version" value={version} />
            <DataRow label="Identifier" value={identifier} />
            <DataRow label="Platform" value={platform} />
          </div>
        </LiveCard>
      </section>

      <section className="mt-5">
        <GlassPanel className="p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[11px] uppercase tracking-[0.16em] text-ink-3">Next up</p>
              <h2 className="mt-1 text-[17px] font-medium">Milestone 2 · Frontend design</h2>
            </div>
            <Cpu size={18} strokeWidth={1.5} className="text-ink-3" aria-hidden />
          </div>
          <ul className="mt-5 grid gap-2 sm:grid-cols-2">
            {NEXT_UP.map(({ label, detail, icon: Icon }) => (
              <li
                key={label}
                className="flex items-center gap-3 rounded-xl border border-line/60 bg-white/[0.02] px-3.5 py-3"
              >
                <Icon size={15} strokeWidth={1.75} className="shrink-0 text-ink-3" aria-hidden />
                <div className="min-w-0">
                  <p className="truncate text-[12.5px] text-ink">{label}</p>
                  <p className="truncate text-[11.5px] text-ink-3">{detail}</p>
                </div>
              </li>
            ))}
          </ul>
          <Link
            to="/library"
            className="mt-5 inline-flex items-center gap-1.5 text-[12.5px] text-accent transition-opacity hover:opacity-80"
          >
            Explore the shell
            <ArrowRight size={14} strokeWidth={2} aria-hidden />
          </Link>
        </GlassPanel>
      </section>
    </div>
  );
}
