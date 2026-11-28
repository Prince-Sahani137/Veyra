/** Closed set of backend error codes, mirrored from `src-tauri/src/util/error.rs`. */

export type ErrorCode = "INVALID_INPUT" | "NOT_FOUND" | "INTERNAL" | "IO" | "UNKNOWN";

const MESSAGES: Record<ErrorCode, string> = {
  INVALID_INPUT: "That request was not valid. Check the input and try again.",
  NOT_FOUND: "We could not find what you were looking for.",
  INTERNAL: "Something went wrong inside Veyra. The details are in the log file.",
  IO: "Veyra could not read or write a file. Check permissions and try again.",
  UNKNOWN: "An unexpected error occurred.",
};

export function humanizeError(code: ErrorCode): string {
  return MESSAGES[code];
}
