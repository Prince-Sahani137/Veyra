import { ExternalLink, Info, ShieldAlert, TriangleAlert, X } from "lucide-react";
import { useEffect } from "react";

import { IconButton } from "@/components/common/IconButton";
import { sendDesktopNotification } from "@/services/desktopNotifications";
import type { AppNotification, NotificationLevel } from "@/services/notifications";
import { useNotificationStore } from "@/stores/notificationStore";

const REFRESH_INTERVAL_MS = 30 * 60 * 1000;

const LEVEL_TONE: Record<NotificationLevel, string> = {
  info: "bg-hover text-ink",
  warning: "bg-warning/15 text-warning",
  critical: "bg-ink/10 text-ink",
};

const LEVEL_ICON = {
  info: Info,
  warning: TriangleAlert,
  critical: ShieldAlert,
} as const;

function NotificationCard({ item }: { item: AppNotification }) {
  const dismiss = useNotificationStore((state) => state.dismiss);
  const Icon = LEVEL_ICON[item.level];

  return (
    <section
      aria-label={`Notification: ${item.title}`}
      className="notification-card pointer-events-auto rounded-[14px] p-4"
    >
      <div className="flex items-start gap-3">
        <span
          className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full ${LEVEL_TONE[item.level]}`}
        >
          <Icon size={16} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-ink">{item.title}</p>
          <p className="mt-1 whitespace-pre-line break-words text-[12px] leading-relaxed text-ink-2">
            {item.message}
          </p>
          {item.link && (
            <a
              href={item.link}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1.5 text-[12px] font-medium text-ink underline decoration-ink-3 underline-offset-2 hover:decoration-ink"
            >
              Open link
              <ExternalLink size={12} aria-hidden />
            </a>
          )}
        </div>
        <IconButton
          label={`Dismiss notification: ${item.title}`}
          icon={<X size={14} strokeWidth={1.5} />}
          size="sm"
          onClick={() => dismiss(item.id)}
        />
      </div>
    </section>
  );
}

/** Polls the remote broadcast manifest and renders unread announcements. */
export function AnnouncementNotifier() {
  const notifications = useNotificationStore((state) => state.notifications);

  useEffect(() => {
    void useNotificationStore.getState().refresh();
    const interval = window.setInterval(() => {
      void useNotificationStore.getState().refresh();
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    for (const item of notifications) {
      void sendDesktopNotification(item);
    }
  }, [notifications]);

  return (
    <>
      {notifications.map((item) => (
        <NotificationCard key={item.id} item={item} />
      ))}
    </>
  );
}
