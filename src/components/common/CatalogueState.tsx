import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/common/Button";
import { EmptyState } from "@/components/common/EmptyState";
import { LoadingState } from "@/components/common/LoadingState";

export function CatalogueState({ pending, error, empty, onRetry, children }: { pending: boolean; error: unknown; empty?: boolean; onRetry: () => void; children: ReactNode }) {
  if (pending) return <LoadingState />;
  if (error) return <EmptyState icon={TriangleAlert} title="Could not load your library" description={error instanceof Error ? error.message : "The local catalogue is unavailable."} action={<Button size="sm" onClick={onRetry}>Try again</Button>} />;
  if (empty) return <p className="py-16 text-center text-[13px] text-ink-3">No music here.</p>;
  return children;
}
