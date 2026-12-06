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

/** Shared data-bound screen boundary. Offline never hides the local library. */
export function DataState({ status = "ready", onRetry, children }: DataStateProps) {
  const online = useOnlineStatus();
  if (!online && status === "disconnected") {
    return <EmptyState icon={CloudOff} title="You are offline" description="Your local library remains available. Online provider features reconnect when your connection returns." />;
  }
  if (status === "loading") return <LoadingState />;
  if (status === "error") {
    return (
      <EmptyState
        icon={CloudOff}
        title="Could not load this collection"
        description="This collection could not be read. Try loading it again."
        action={<button type="button" onClick={onRetry} className="rounded-[10px] border border-line px-4 py-2 text-[12px] text-ink hover:bg-hover">Try again</button>}
      />
    );
  }
  if (status === "disconnected") {
    return (
      <EmptyState
        icon={Unplug}
        title="No provider connected"
        description="No online provider is connected. Your local library remains available."
      />
    );
  }
  return children;
}
