import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "@/app/App";
import { ErrorBoundary } from "@/app/ErrorBoundary";
import { setIpcTransport } from "@/services/ipc";
import { isDemoEnabled } from "@/utils/env";
import "@/styles/index.css";

if (isDemoEnabled()) {
  const { demoIpcTransport } = await import("@/services/demoIpc");
  setIpcTransport(demoIpcTransport);
}

const container = document.getElementById("root");
if (!container) throw new Error("Root element #root is missing from index.html");
createRoot(container).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);
