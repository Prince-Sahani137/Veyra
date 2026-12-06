import { afterEach, describe, expect, it, vi } from "vitest";

import { call } from "@/services/ipc";
import { installExternalLinkHandler } from "@/utils/externalLinks";

vi.mock("@/utils/env", () => ({ isTauri: () => true, isDemoEnabled: () => false }));
vi.mock("@/services/ipc", () => ({ call: vi.fn().mockResolvedValue(null) }));

function link(href: string): HTMLAnchorElement {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.target = "_blank";
  anchor.textContent = "link";
  document.body.appendChild(anchor);
  return anchor;
}

describe("installExternalLinkHandler", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  it("opens external links in the system browser instead of the webview", () => {
    const stop = installExternalLinkHandler();
    const anchor = link("https://www.youtube.com/watch?v=abc");
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    anchor.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(call).toHaveBeenCalledWith("open_external", { url: "https://www.youtube.com/watch?v=abc" });
    stop();
  });

  it("leaves in-app links alone", () => {
    const stop = installExternalLinkHandler();
    const anchor = link(`${window.location.origin}/#/album/1`);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    anchor.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(call).not.toHaveBeenCalled();
    stop();
  });
});
