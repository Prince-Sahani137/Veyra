import { isTauri } from "@tauri-apps/api/core";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "@/app/App";
import { ErrorBoundary } from "@/app/ErrorBoundary";
import { setIpcTransport } from "@/services/ipc";
import { isDemoEnabled } from "@/utils/env";
import "@/styles/index.css";

// WebKitGTK needs a lighter glass treatment than Chromium/WebView2. Mark only
// the native Linux desktop webview so browser previews, Windows and Android
// retain the full Liquid Glass styling.
if (isTauri() && /Linux/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent)) {
  document.documentElement.dataset.tauriLinux = "true";
}

if (isDemoEnabled()) {
  const { demoIpcTransport } = await import("@/services/demoIpc");
  setIpcTransport(demoIpcTransport);
}

const container = document.getElementById("root");
if (!container) throw new Error("Root element #root is missing from index.html");
createRoot(container).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);
