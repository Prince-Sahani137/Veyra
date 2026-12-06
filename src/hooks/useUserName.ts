import { useQuery } from "@tanstack/react-query";

import { call } from "@/services/ipc";
import { isDemoEnabled, isTauri } from "@/utils/env";

/** OS account name for the Home greeting; `null` in the browser preview. */
export function useUserName(): string | null {
  const query = useQuery({
    queryKey: ["app", "user-name"],
    queryFn: () => call("app_user_name"),
    enabled: isTauri() || isDemoEnabled(),
    staleTime: Infinity,
    retry: false,
  });
  return query.data ?? null;
}
