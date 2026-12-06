import { Clock3, Trash2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/common/Button";
import { CatalogueState } from "@/components/common/CatalogueState";
import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader } from "@/components/common/PageHeader";
import { PlayedRows } from "@/components/track/PlayedRows";
import { localToRecommended } from "@/utils/discovery";
import { playedRecommended } from "@/utils/online";
import { historyService } from "@/services/history";
import { libraryKeys } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";

export function RecentPage() {
  const history = useQuery({ queryKey: libraryKeys.history(), queryFn: () => historyService.played(), staleTime: 0 });
  const queryClient = useQueryClient();
  const pushToast = useToastStore((state) => state.push);
  const entries = history.data ?? [];
  const rows = playedRecommended(entries, 100, localToRecommended).map((track) => ({ key: track.id, title: track.title, artist: track.artist, artworkUrl: track.artworkUrl, playerId: track.id, ref: track.reference }));
  return <div><PageHeader eyebrow="History" title="Recently Played" description="Songs you actually listened to, local or online, newest first." actions={entries.length > 0 && <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={() => void historyService.clearPlayed().then(() => queryClient.invalidateQueries({ queryKey: libraryKeys.history() })).then(() => pushToast("Listening history cleared"))}>Clear history</Button>} /><CatalogueState pending={history.isPending} error={history.error} onRetry={() => void history.refetch()}>{entries.length === 0 ? <EmptyState icon={Clock3} title="No listening history yet" description="Play a song and its listening session will appear here." /> : <PlayedRows rows={rows} label="Recently played" />}</CatalogueState></div>;
}
