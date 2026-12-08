import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import appIcon from "@/assets/brand/app-icon.svg";
import {
  MobileScreen,
  SymbolIcon,
} from "@/components/mobile/MobileUI";
import { EqualizerSettings } from "@/components/settings/EqualizerSettings";
import { IntegrationSettings } from "@/components/settings/IntegrationSettings";
import { LibraryFolders } from "@/components/settings/LibraryFolders";
import { PlaybackSettings } from "@/components/settings/PlaybackSettings";
import { ProviderSettings } from "@/components/settings/ProviderSettings";
import { RecommendationSettings } from "@/components/settings/RecommendationSettings";
import { APP_IDENTITY } from "@/config/app";
import { call } from "@/services/ipc";
import { useUiStore } from "@/stores/uiStore";

type Panel = "appearance" | "playback" | "equalizer" | "library" | "providers" | "integrations" | "recommendations" | "about" | null;

interface TileProps {
  id: Exclude<Panel, null>;
  title: string;
  caption: string;
  icon: string;
  open: Panel;
  onToggle: (id: Exclude<Panel, null>) => void;
  children: ReactNode;
}

function SettingsTile({ id, title, caption, icon, open, onToggle, children }: TileProps) {
  const expanded = open === id;
  return (
    <div className="overflow-hidden rounded-xl bg-raised">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={`settings-panel-${id}`}
        onClick={() => onToggle(id)}
        className="flex w-full items-center gap-3 p-3.5 text-left transition-colors active:bg-panel"
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-panel text-accent">
          <SymbolIcon name={icon} className="text-[21px]" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="stitch-title-md truncate">{title}</span>
          <span className="stitch-caption truncate">{caption}</span>
        </span>
        <SymbolIcon
          name="expand_more"
          className={`shrink-0 text-[20px] text-ink-2 transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </button>
      {expanded && (
        <div id={`settings-panel-${id}`} className="border-t border-line/50 px-3.5 pb-4 pt-3.5">
          {children}
        </div>
      )}
    </div>
  );
}

const THEMES = [
  { value: "dark", label: "Dark", icon: "dark_mode" },
  { value: "light", label: "Light", icon: "light_mode" },
] as const;

/** Phone settings: every desktop preference and diagnostic, behind Stitch tiles. */
export function MobileSettingsScreen() {
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const [open, setOpen] = useState<Panel>("appearance");
  const toggle = (id: Exclude<Panel, null>) => setOpen((current) => (current === id ? null : id));

  const { data: info } = useQuery({
    queryKey: ["app-info"],
    queryFn: () => call("app_info"),
    staleTime: Infinity,
    retry: false,
  });

  return (
    <MobileScreen
      title="Settings"
      back="/"
      bodyClassName="stitch-screen-body--compact pb-4"
      actions={
        <Link to="/search" aria-label="Search" className="stitch-icon-btn">
          <SymbolIcon name="search" className="text-[22px]" />
        </Link>
      }
    >
      <section aria-labelledby="settings-appearance" className="flex flex-col gap-2.5">
        <h2 id="settings-appearance" className="stitch-overline">
          Appearance
        </h2>
        <SettingsTile
          id="appearance"
          title="Theme"
          caption={theme === "dark" ? "Dark — following your choice" : "Light — following your choice"}
          icon="palette"
          open={open}
          onToggle={toggle}
        >
          <div role="radiogroup" aria-label="Theme" className="grid grid-cols-2 gap-2">
            {THEMES.map((entry) => {
              const active = theme === entry.value;
              return (
                <button
                  key={entry.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setTheme(entry.value)}
                  className={`flex h-11 items-center justify-center gap-2 rounded-lg text-[13px] font-semibold ${
                    active ? "bg-accent text-on-accent" : "bg-panel text-ink-2"
                  }`}
                >
                  <SymbolIcon name={entry.icon} className="text-[19px]" />
                  {entry.label}
                </button>
              );
            })}
          </div>
          <p className="stitch-caption-3 mt-2.5">
            Reduced motion and reduced transparency follow your device settings.
          </p>
        </SettingsTile>
      </section>

      <section aria-labelledby="settings-audio" className="flex flex-col gap-2.5">
        <h2 id="settings-audio" className="stitch-overline">
          Audio
        </h2>
        <SettingsTile
          id="playback"
          title="Playback"
          caption="Output device, gapless, autoplay"
          icon="speaker"
          open={open}
          onToggle={toggle}
        >
          <PlaybackSettings />
        </SettingsTile>
        <SettingsTile
          id="equalizer"
          title="Equalizer"
          caption="Audiophile tone controls"
          icon="equalizer"
          open={open}
          onToggle={toggle}
        >
          <EqualizerSettings />
        </SettingsTile>
      </section>

      <section aria-labelledby="settings-library" className="flex flex-col gap-2.5">
        <h2 id="settings-library" className="stitch-overline">
          Library &amp; Discovery
        </h2>
        <SettingsTile
          id="library"
          title="Music folders"
          caption="Scan local files on this device"
          icon="folder_open"
          open={open}
          onToggle={toggle}
        >
          <LibraryFolders compact />
        </SettingsTile>
        <SettingsTile
          id="providers"
          title="Providers"
          caption="YouTube Music, Jamendo, Spotify"
          icon="podcasts"
          open={open}
          onToggle={toggle}
        >
          <ProviderSettings />
        </SettingsTile>
        <SettingsTile
          id="recommendations"
          title="Recommendations"
          caption="How home shelves are built"
          icon="auto_awesome"
          open={open}
          onToggle={toggle}
        >
          <RecommendationSettings />
        </SettingsTile>
        <SettingsTile
          id="integrations"
          title="Integrations"
          caption="Last.fm, ListenBrainz and more"
          icon="hub"
          open={open}
          onToggle={toggle}
        >
          <IntegrationSettings />
        </SettingsTile>
      </section>

      <section aria-labelledby="settings-links" className="flex flex-col gap-2.5">
        <h2 id="settings-links" className="stitch-overline">
          Library tools
        </h2>
        <div className="stitch-divide overflow-hidden rounded-xl bg-raised px-3.5">
          <Link to="/import" className="stitch-list-row stitch-list-row--flush">
            <SymbolIcon name="playlist_add" className="text-[21px] text-ink-2" />
            <span className="min-w-0 flex-1">
              <span className="stitch-title-md block">Import playlists</span>
              <span className="stitch-caption block">From Spotify or a file</span>
            </span>
            <SymbolIcon name="chevron_right" className="text-[20px] text-ink-3" />
          </Link>
          <Link to="/stats" className="stitch-list-row stitch-list-row--flush">
            <SymbolIcon name="bar_chart" className="text-[21px] text-ink-2" />
            <span className="min-w-0 flex-1">
              <span className="stitch-title-md block">Listening stats</span>
              <span className="stitch-caption block">Plays, artists and albums</span>
            </span>
            <SymbolIcon name="chevron_right" className="text-[20px] text-ink-3" />
          </Link>
          <Link to="/recent" className="stitch-list-row stitch-list-row--flush">
            <SymbolIcon name="history" className="text-[21px] text-ink-2" />
            <span className="min-w-0 flex-1">
              <span className="stitch-title-md block">Recently played</span>
              <span className="stitch-caption block">Your full listening history</span>
            </span>
            <SymbolIcon name="chevron_right" className="text-[20px] text-ink-3" />
          </Link>
          <Link to="/queue" className="stitch-list-row stitch-list-row--flush">
            <SymbolIcon name="queue_music" className="text-[21px] text-ink-2" />
            <span className="min-w-0 flex-1">
              <span className="stitch-title-md block">Queue</span>
              <span className="stitch-caption block">Up next and save as playlist</span>
            </span>
            <SymbolIcon name="chevron_right" className="text-[20px] text-ink-3" />
          </Link>
        </div>
      </section>

      <section aria-labelledby="settings-about" className="flex flex-col gap-2.5">
        <h2 id="settings-about" className="stitch-overline">
          About
        </h2>
        <SettingsTile
          id="about"
          title="Veyra"
          caption={`Version ${info?.version ?? APP_IDENTITY.version}`}
          icon="info"
          open={open}
          onToggle={toggle}
        >
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <img src={appIcon} alt="" aria-hidden draggable={false} className="h-11 w-11 rounded-xl" />
              <div className="min-w-0">
                <p className="stitch-title-md truncate">{info?.name ?? APP_IDENTITY.name}</p>
                <p className="stitch-caption">Version {info?.version ?? APP_IDENTITY.version}</p>
              </div>
            </div>
            <dl className="flex flex-col gap-2">
              {[
                ["Identifier", info?.identifier ?? APP_IDENTITY.identifier],
                ["Platform", info?.platform ?? "browser"],
                ["Description", info?.description ?? APP_IDENTITY.description],
              ].map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-4">
                  <dt className="stitch-caption-3 shrink-0">{label}</dt>
                  <dd className="stitch-caption min-w-0 break-words text-right">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </SettingsTile>
      </section>

      <p className="stitch-caption-3 px-1 text-center">
        Preferences are saved on this device. Nothing is uploaded.
      </p>
    </MobileScreen>
  );
}
