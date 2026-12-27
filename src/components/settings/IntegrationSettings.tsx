import { useQuery } from "@tanstack/react-query";
import { Disc3, Keyboard, MonitorPlay, PanelTop, RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { integrations } from "@/services/integrations";
import { toIpcError } from "@/services/ipc";
import { useToastStore } from "@/stores/toastStore";
import { cn } from "@/utils/cn";

function Dot({ tone }: { tone: "on" | "idle" | "off" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "h-1.5 w-1.5 shrink-0 rounded-full",
        tone === "on" && "bg-accent",
        tone === "idle" && "bg-warning",
        tone === "off" && "bg-ink-3/50",
      )}
    />
  );
}

function Switch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "border-line-strong bg-nav-active" : "border-line bg-hover",
      )}
    >
      <span
        className={cn(
          // Keep the knob inside the track: without an explicit `left`, the
          // static position is already near the centre and the translate
          // overflowed the pill when checked.
          "absolute top-1/2 left-[3px] h-4 w-4 -translate-y-1/2 rounded-full bg-ink transition-transform",
          checked ? "translate-x-5" : "translate-x-0",
        )}
      />
    </button>
  );
}

function SettingRow({
  icon: Icon,
  label,
  labelId,
  description,
  status,
  tone,
  disabled,
  checked,
  pending,
  onChange,
}: {
  icon: typeof Disc3;
  label: string;
  labelId: string;
  description: string;
  status: string;
  tone: "on" | "idle" | "off";
  disabled?: boolean;
  checked: boolean;
  pending: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-6 border-b border-line/40 py-4 first:pt-0 last:border-0 last:pb-0">
      <div className="min-w-0">
        <p id={labelId} className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink">
          <Icon size={14} strokeWidth={1.8} aria-hidden />
          {label}
          <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-3">
            <Dot tone={tone} />
            {status}
          </span>
        </p>
        <p className="mt-1 max-w-[440px] text-[11.5px] leading-relaxed text-ink-3">{description}</p>
      </div>
      <Switch
        checked={checked}
        disabled={disabled || pending}
        label={label}
        onChange={onChange}
      />
    </div>
  );
}

function PassiveRow({
  icon: Icon,
  label,
  value,
  active,
  description,
}: {
  icon: typeof Keyboard;
  label: string;
  value: string;
  active: boolean;
  description: string;
}) {
  return (
    <div className="flex items-start justify-between gap-6 border-b border-line/40 py-4 last:border-0 last:pb-0">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink">
          <Icon size={14} strokeWidth={1.8} aria-hidden />
          {label}
          <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-3">
            <Dot tone={active ? "on" : "off"} />
            {value}
          </span>
        </p>
        <p className="mt-1 max-w-[440px] text-[11.5px] leading-relaxed text-ink-3">{description}</p>
      </div>
    </div>
  );
}

export function IntegrationSettings() {
  const push = useToastStore((state) => state.push);
  const [pending, setPending] = useState<"discord" | "tray" | null>(null);
  const status = useQuery({
    queryKey: ["integrations"],
    queryFn: () => integrations.status(),
    retry: false,
    staleTime: 30_000,
  });

  if (status.isPending) {
    return (
      <p role="status" className="flex items-center gap-2 text-[12px] text-ink-3">
        <RefreshCw size={13} className="animate-spin" aria-hidden />
        Loading desktop integrations…
      </p>
    );
  }

  if (status.isError) {
    const error = toIpcError(status.error);
    return (
      <div role="alert" className="flex max-w-[440px] items-start gap-2 text-[12px] leading-relaxed text-warning">
        <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
        <span>
          Integration status is unavailable. {error.message}{" "}
          <button
            type="button"
            onClick={() => void status.refetch()}
            className="underline underline-offset-2 hover:text-ink"
          >
            Retry
          </button>
        </span>
      </div>
    );
  }

  const { discord, trayAvailable, closeToTray, mediaControlsActive, credentialBackend } = status.data;
  const discordReady = discord.supported && discord.configured;
  const userAgent = navigator.userAgent;
  const isAndroid = /android/i.test(userAgent);
  const isMac = /macintosh|mac os x/i.test(userAgent);
  const isWindows = /windows/i.test(userAgent);

  const discordDescription = !discord.supported
    ? isAndroid
      ? "Android Rich Presence needs the local Discord Social SDK AAR. Add it to the Android plugin and rebuild."
      : "Available in the desktop app only. The browser preview cannot reach Discord."
    : !discord.configured
      ? "Add a numeric Discord application ID to app.config.json, then rebuild to enable Rich Presence."
      : discord.status === "connected"
        ? "Your current track is shown on your Discord profile. Nothing is shared until a track is playing."
        : discord.status === "disconnected"
          ? isAndroid
            ? "Enabled, but Discord has not acknowledged the activity. Keep Discord installed and signed in."
            : "Enabled, but Discord is not running. Veyra reconnects automatically when Discord starts."
          : "Off. Enable it to show the track you are playing on your Discord profile.";

  const update = async (
    kind: "discord" | "tray",
    action: () => Promise<unknown>,
    message: string,
  ) => {
    if (pending) return;
    setPending(kind);
    try {
      await action();
      await status.refetch();
      push(message);
    } catch (caught) {
      push(toIpcError(caught).message);
    } finally {
      setPending(null);
    }
  };

  return (
    <div>
      <SettingRow
        icon={Disc3}
        label="Discord Rich Presence"
        labelId="discord-presence-label"
        description={discordDescription}
        status={!discord.supported ? (isAndroid ? "SDK missing" : "Desktop only") : !discord.configured ? "Not configured" : discord.enabled ? (discord.status === "connected" ? "Connected" : "Waiting for Discord") : "Off"}
        tone={!discord.enabled ? "off" : discord.status === "connected" ? "on" : "idle"}
        disabled={!discordReady}
        checked={discord.enabled}
        pending={pending === "discord"}
        onChange={(next) =>
          void update(
            "discord",
            () => integrations.setDiscord(next),
            next ? "Discord Rich Presence enabled" : "Discord Rich Presence disabled",
          )
        }
      />
      <SettingRow
        icon={PanelTop}
        label="Close to tray"
        labelId="close-to-tray-label"
        description={
          trayAvailable
            ? isMac
              ? "Closing the window keeps playback running in the menu bar. Quit from the Veyra menu bar icon to stop."
              : "Closing the window keeps playback running in the tray. Quit from the tray menu to stop Veyra."
            : isMac
              ? "The menu bar icon could not be created, so close to tray is unavailable."
              : isWindows
                ? "The system tray could not be created, so close to tray is unavailable."
                : "No tray is available. On GNOME, install the AppIndicator extension and restart the app."
        }
        status={trayAvailable ? (closeToTray ? "On" : "Off") : "No tray"}
        tone={closeToTray && trayAvailable ? "on" : "off"}
        disabled={!trayAvailable}
        checked={closeToTray}
        pending={pending === "tray"}
        onChange={(next) =>
          void update(
            "tray",
            () => integrations.setCloseToTray(next),
            next ? "Close-to-tray enabled" : "Close-to-tray disabled",
          )
        }
      />
      <PassiveRow
        icon={Keyboard}
        label="Media controls"
        value={mediaControlsActive ? "Active" : "Unavailable"}
        active={mediaControlsActive}
        description="MPRIS on Linux, system media transport controls on Windows and Now Playing / Control Center on macOS. Hardware media keys work whenever this is active."
      />
      <PassiveRow
        icon={ShieldCheck}
        label="Credential storage"
        value={credentialBackend}
        active={credentialBackend !== "unavailable"}
        description="Provider tokens live in the operating-system keyring: Secret Service on Linux, Windows Credential Manager and Apple Keychain on macOS. There is no plaintext fallback."
      />
      <p className="mt-4 flex items-center gap-1.5 text-[11px] text-ink-3">
        <MonitorPlay size={12} strokeWidth={1.8} aria-hidden />
        Local playback never needs any of these integrations.
      </p>
    </div>
  );
}
