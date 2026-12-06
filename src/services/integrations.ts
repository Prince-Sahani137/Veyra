import { call } from "@/services/ipc";

/** Desktop integrations: Discord Rich Presence and the close-to-tray setting. */
export const integrations = {
  status: () => call("integrations_status"),
  setDiscord: (enabled: boolean) => call("integrations_set", { discordEnabled: enabled }),
  setCloseToTray: (enabled: boolean) => call("integrations_set", { closeToTray: enabled }),
};
