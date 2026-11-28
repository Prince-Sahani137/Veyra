import { CloudOff, Unplug } from "lucide-react";

import { EmptyState } from "@/components/common/EmptyState";
import { LoadingState } from "@/components/common/LoadingState";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";

export type DataStatus = "ready" | "loading" | "empty" | "error" | "disconnected";

interface DataStateProps {
  status?: DataStatus;
  onRetry?: () => void;
  children: React.ReactNode;
}

/** Shared data-bound screen boundary. Local mock data never claims a provider connection. */
export function DataState({ status = "ready", onRetry, children }: DataStateProps) {
  const online = useOnlineStatus();
  if (!online) {
    return (
      <EmptyState
        icon={CloudOff}
        title="You are offline"
        description="Your saved local preferences remain available. Provider features reconnect when your connection returns."
      />
    );
  }
  if (status === "loading") return <LoadingState />;
  if (status === "error") {
    return (
      <EmptyState
        icon={CloudOff}
        title="Could not load this collection"
        description="The local demo catalogue is still available. Try loading this view again."
        action={<button type="button" onClick={onRetry} className="rounded-full border border-line px-4 py-2 text-[12px] text-ink hover:bg-hover">Try again</button>}
      />
    );
  }
  if (status === "disconnected") {
    return (
      <EmptyState
        icon={Unplug}
        title="No provider connected"
        description="You are viewing the local demo catalogue. Provider connections arrive in a later milestone."
      />
    );
  }
  return children;
}
