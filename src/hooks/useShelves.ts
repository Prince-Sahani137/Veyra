import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { onRecommendUpdated } from "@/services/events";
import { recommendService } from "@/services/recommend";
import { isTauri } from "@/utils/env";

export const recommendKeys = {
  shelves: ["recommend", "shelves"] as const,
  status: ["recommend", "status"] as const,
};

/**
 * Home shelves from the native engine. In the browser preview (and tests) the
 * query stays disabled so Home keeps using the local `utils/home.ts` fallback.
 */
export function useShelves() {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!isTauri()) return undefined;
    let unlisten: (() => void) | undefined;
    void onRecommendUpdated((shelves) => {
      queryClient.setQueryData(recommendKeys.shelves, shelves);
    }).then((stop) => {
      unlisten = stop;
    });
    return () => unlisten?.();
  }, [queryClient]);

  return useQuery({
    queryKey: recommendKeys.shelves,
    queryFn: recommendService.shelves,
    enabled: isTauri(),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useRecommendStatus() {
  return useQuery({
    queryKey: recommendKeys.status,
    queryFn: recommendService.status,
    enabled: isTauri(),
    staleTime: 30_000,
    retry: false,
  });
}
