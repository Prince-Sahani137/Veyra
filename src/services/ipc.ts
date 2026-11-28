import { invoke } from "@tauri-apps/api/core";

import type { AppInfo, AppPaths, PlayerSnapshot } from "@/types/models";
import type { ErrorCode } from "@/types/errors";

/**
 * The typed IPC surface. Every backend command is declared here exactly once;
 * components call `call()` and never touch `invoke` directly.
 */
export interface CommandMap {
  app_info: { args: Record<string, never>; result: AppInfo };
  app_paths: { args: Record<string, never>; result: AppPaths };
  ping: { args: { message: string }; result: string };
  player_get_state: { args: Record<string, never>; result: PlayerSnapshot };
}

export class IpcError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly detail: string | null;

  constructor(
    code: ErrorCode,
    message: string,
    options: { retryable?: boolean; detail?: string | null } = {},
  ) {
    super(message);
    this.name = "IpcError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.detail = options.detail ?? null;
  }
}

const KNOWN_CODES = new Set<string>(["INVALID_INPUT", "NOT_FOUND", "INTERNAL", "IO"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Normalises anything `invoke` can reject with into a typed `IpcError`. */
export function toIpcError(error: unknown): IpcError {
  if (error instanceof IpcError) return error;

  if (isRecord(error) && typeof error.code === "string" && typeof error.message === "string") {
    const code = KNOWN_CODES.has(error.code) ? (error.code as ErrorCode) : "UNKNOWN";
    return new IpcError(code, error.message, {
      retryable: error.retryable === true,
      detail: typeof error.detail === "string" ? error.detail : null,
    });
  }

  if (error instanceof Error) return new IpcError("UNKNOWN", error.message);
  if (typeof error === "string") return new IpcError("UNKNOWN", error);

  return new IpcError("UNKNOWN", "An unexpected error occurred.");
}

export async function call<K extends keyof CommandMap>(
  command: K,
  args?: CommandMap[K]["args"],
): Promise<CommandMap[K]["result"]> {
  try {
    return await invoke<CommandMap[K]["result"]>(
      command,
      (args ?? {}) as Record<string, unknown>,
    );
  } catch (error) {
    throw toIpcError(error);
  }
}
