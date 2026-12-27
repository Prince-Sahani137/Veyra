import { call } from "@/services/ipc";
import { isTauri } from "@/utils/env";

/**
 * Sends clicks on external http(s) links to the system browser.
 *
 * WebKitGTK ignores `target="_blank"`, WebView2 opens a bare in-app window and
 * WKWebView benefits from the same system-handler path, so one handler keeps
 * links behaving the same across desktop. Returns a cleanup function; does
 * nothing outside the desktop app.
 */
export function installExternalLinkHandler(): () => void {
  if (!isTauri()) return () => undefined;

  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest("a[href]");
    if (!(anchor instanceof HTMLAnchorElement)) return;
    const href = anchor.href;
    if (!/^https?:\/\//i.test(href) || href.startsWith(window.location.origin)) return;
    event.preventDefault();
    void call("open_external", { url: href }).catch(() => undefined);
  };

  document.addEventListener("click", onClick);
  return () => document.removeEventListener("click", onClick);
}
