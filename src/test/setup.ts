import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { createDemoIpcTransport } from "@/services/demoIpc";
import { setIpcTransport } from "@/services/ipc";

setIpcTransport(createDemoIpcTransport());

// Vitest runs without globals, so Testing Library cannot register its own
// cleanup hook. Register it explicitly.
afterEach(() => {
  cleanup();
});
