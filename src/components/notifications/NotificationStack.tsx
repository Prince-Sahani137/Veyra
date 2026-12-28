import { AnnouncementNotifier } from "@/components/notifications/AnnouncementNotifier";
import { UpdateNotifier } from "@/components/update/UpdateNotifier";

/** One fixed stack so update cards and custom broadcasts never overlap. */
export function NotificationStack() {
  return (
    <div className="pointer-events-none fixed right-4 top-[calc(env(safe-area-inset-top,0px)+12px)] z-[80] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2 md:top-[64px]">
      <UpdateNotifier />
      <AnnouncementNotifier />
    </div>
  );
}
