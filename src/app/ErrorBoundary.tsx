import { Component, type ErrorInfo, type ReactNode } from "react";

import appIcon from "@/assets/brand/app-icon.svg";

interface Props {
  children: ReactNode;
  /** Reset this boundary when the user navigates to another route. */
  resetKey?: string;
}

interface State {
  error: Error | null;
}

/**
 * Last line of defence: a rendering failure shows a readable screen instead of
 * a blank webview. Errors are logged, never swallowed silently.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unhandled UI error", error, info.componentStack);
  }

  componentDidUpdate(previous: Props) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="grid h-screen place-items-center bg-[var(--canvas)] px-8 text-center">
          <div className="max-w-md">
            <img src={appIcon} alt="" aria-hidden draggable={false} className="mx-auto h-11 w-11 rounded-[12px]" />
            <p className="mt-3 text-[12px] text-[var(--ink-3)]">Veyra</p>
            <h1 className="mt-3 font-[family-name:var(--font-display)] text-[34px] text-[var(--ink)]">
              Something broke in the interface.
            </h1>
            <p className="mt-3 text-[13px] leading-relaxed text-[var(--ink-2)]">
              {this.state.error.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 h-9 rounded-lg border border-[var(--line)] bg-hover px-4 text-[12.5px] text-[var(--ink)]"
            >
              Reload the window
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
