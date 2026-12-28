import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2, PlugZap, ShieldCheck, TriangleAlert, Unplug } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";

import { Button } from "@/components/common/Button";
import { YtdlpCookies } from "@/components/settings/YtdlpCookies";
import { YtdlpUpdater } from "@/components/settings/YtdlpUpdater";
import { toIpcError, type IpcError } from "@/services/ipc";
import { providers } from "@/services/providers";
import { useToastStore } from "@/stores/toastStore";
import type { ProviderId, ProviderStatus } from "@/types/providers";
import { cn } from "@/utils/cn";

const CAPABILITY_COPY: Record<ProviderId, string> = {
  jamendo: "Search a free Creative Commons catalogue and stream licensed tracks in Veyra.",
  spotify: "",
  ytmusic: "Unofficial YouTube Music integration powered by yt-dlp. Intended for personal use; not affiliated with YouTube. Availability may change.",
};

function statusLabel(provider: ProviderStatus): string {
  if (provider.id === "ytmusic") {
    if (!provider.configured) return "yt-dlp not found";
    return provider.connected ? "Enabled" : "Available";
  }

  return provider.configured ? "Client ID saved" : "Not set up";
}

function StatusDot({ tone }: { tone: "on" | "waiting" | "off" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "h-1.5 w-1.5 shrink-0 rounded-full",
        tone === "on" && "bg-accent",
        tone === "waiting" && "bg-amber-300/80",
        tone === "off" && "bg-ink-3/50",
      )}
    />
  );
}

function statusTone(provider: ProviderStatus): "on" | "waiting" | "off" {
  if (provider.connected) return "on";
  if (provider.configured) return "waiting";
  return "off";
}

function Notice({ error }: { error: IpcError | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="mt-2 flex items-start gap-1.5 text-[11.5px] text-danger">
      <TriangleAlert size={12} className="mt-0.5 shrink-0" aria-hidden />
      <span>{error.message}</span>
    </p>
  );
}

function ProviderCard({
  provider,
  children,
}: {
  provider: ProviderStatus;
  children: ReactNode;
}) {
  return (
    <li className="border-b border-line/50 py-5 first:pt-0 last:border-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[13px] font-medium text-ink">
            {provider.name}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-[10px] font-normal text-ink-3">
              <StatusDot tone={statusTone(provider)} />
              {statusLabel(provider)}
            </span>
          </p>
          <p className="mt-1 max-w-[520px] text-[11.5px] leading-relaxed text-ink-3">
            {CAPABILITY_COPY[provider.id]}
          </p>
        </div>
      </div>
      <div className="mt-3">{children}</div>
    </li>
  );
}

function ClientIdForm({
  provider,
  onSaved,
}: {
  provider: ProviderStatus;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<IpcError | null>(null);
  const pushToast = useToastStore((state) => state.push);
  const label = `${provider.name} client ID`;

  const save = async (value: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await providers.setClientId(provider.id, value);
      setDraft("");
      pushToast(value ? `${provider.name} client ID saved` : `${provider.name} disconnected`);
      onSaved();
    } catch (caught) {
      setError(toIpcError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void save(draft.trim());
        }}
      >
        <label className="min-w-[220px] flex-1">
          <span className="sr-only">{label}</span>
          <input
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={provider.configured ? "Saved — paste a new ID to replace" : "Paste your client ID"}
            autoComplete="off"
            spellCheck={false}
            aria-label={label}
            className="h-9 w-full rounded-lg border border-line bg-surface px-3 font-mono text-[12px] text-ink placeholder:font-sans placeholder:text-ink-3 focus:border-line-strong focus:outline-none"
          />
        </label>
        <Button type="submit" size="sm" variant="primary" disabled={!draft.trim() || busy} icon={busy ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}>
          {busy ? "Saving…" : "Save ID"}
        </Button>
        {provider.configured && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void save("")}
            icon={<Unplug size={13} />}
          >
            Remove
          </Button>
        )}
      </form>
      <Notice error={error} />
      <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
        Only the client ID is stored on this machine. Never paste the client secret: Veyra does not
        use it.
      </p>
    </div>
  );
}

function JamendoCard({ provider, onSaved }: { provider: ProviderStatus; onSaved: () => void }) {
  return (
    <ProviderCard provider={provider}>
      <ClientIdForm provider={provider} onSaved={onSaved} />
      <details className="mt-2 text-[11.5px] text-ink-3">
        <summary className="cursor-pointer select-none hover:text-ink-2">How do I get one?</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-4 leading-relaxed">
          <li>Sign in at the Jamendo developer portal with a free account.</li>
          <li>Create an application, then copy its <strong className="font-medium text-ink-2">Client ID</strong> (not the secret).</li>
          <li>Paste it above. Free use is capped per client ID, so keep your own.</li>
        </ol>
        <a
          href="https://devportal.jamendo.com/"
          target="_blank"
          rel="noreferrer noopener"
          className="mt-2 inline-flex items-center gap-1 text-ink-2 underline decoration-white/20 underline-offset-2 hover:text-ink"
        >
          Open the Jamendo developer portal
          <ExternalLink size={11} aria-hidden />
        </a>
      </details>
    </ProviderCard>
  );
}


function YtMusicCard({ provider, onChanged }: { provider: ProviderStatus; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<IpcError | null>(null);
  const pushToast = useToastStore((state) => state.push);
  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await providers.setEnabled("ytmusic", !provider.connected);
      pushToast(provider.connected ? "YouTube Music disabled" : "YouTube Music enabled");
      onChanged();
    } catch (caught) {
      setError(toIpcError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ProviderCard provider={provider}>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          variant={provider.connected ? "secondary" : "primary"}
          disabled={!provider.configured || busy}
          onClick={() => void toggle()}
          icon={busy ? <Loader2 size={13} className="animate-spin" /> : <PlugZap size={13} />}
        >
          {provider.connected ? "Disable" : "Enable"} YouTube Music
        </Button>
        {!provider.configured && (
          <span className="text-[11px] text-ink-3">Install yt-dlp and make sure it is on PATH.</span>
        )}
      </div>
      <Notice error={error} />
      {provider.configured && <YtdlpCookies />}
      {provider.configured && <YtdlpUpdater />}
      <p className="mt-3 flex items-start gap-1.5 rounded-[10px] border border-amber-300/20 bg-amber-300/[0.05] px-3 py-2 text-[11px] leading-relaxed text-ink-2">
        <TriangleAlert size={12} className="mt-0.5 shrink-0 text-amber-300/80" aria-hidden />
        <span>
          Unofficial and unlicensed integration, intended for personal use only.
          Veyra is not affiliated with YouTube. Availability may change.
        </span>
      </p>
    </ProviderCard>
  );
}

/** Provider setup: bring-your-own client IDs, Spotify sign-in, optional YouTube. */
export function ProviderSettings() {
  const queryClient = useQueryClient();
  const overview = useQuery({
    queryKey: ["providers"],
    queryFn: () => providers.overview(),
    retry: false,
    staleTime: 30_000,
  });

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["providers"] });
    void queryClient.invalidateQueries({ queryKey: ["provider-search"] });
  }, [queryClient]);

  if (overview.isPending) {
    return (
      <p role="status" className="flex items-center gap-2 text-[12px] text-ink-3">
        <Loader2 size={13} className="animate-spin" aria-hidden />
        Reading provider settings…
      </p>
    );
  }

  if (overview.isError) {
    return (
      <div className="text-[12px] text-ink-3">
        <p>Provider settings need the desktop app and a reachable native bridge.</p>
        <Notice error={toIpcError(overview.error)} />
      </div>
    );
  }

  const list = overview.data.providers;
  if (list.length === 0) {
    return (
      <p className="text-[12px] text-ink-3">
        No providers are available in this build. Local playback still works with no setup.
      </p>
    );
  }

  return (
    <div>
      <ul className="space-y-0">
        {list.map((provider) => {
          if (provider.id === "jamendo") {
            return <JamendoCard key={provider.id} provider={provider} onSaved={refresh} />;
          }
          if (provider.id === "ytmusic") {
            return <YtMusicCard key={provider.id} provider={provider} onChanged={refresh} />;
          }
          return null;
        })}
      </ul>
      <p className="mt-4 border-t border-line/50 pt-3 text-[11px] leading-relaxed text-ink-3">
        Local files never need an account or a client ID. Credentials are stored by the native
        backend; the Spotify redirect URI is checked against a loopback listener.
      </p>
    </div>
  );
}
