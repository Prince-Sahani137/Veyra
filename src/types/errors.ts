/** Closed set of backend error codes, mirrored from `src-tauri/src/util/error.rs`. */

export type ErrorCode = "INVALID_INPUT" | "NOT_FOUND" | "INTERNAL" | "IO" | "AUDIO_DEVICE" | "AUDIO_DEVICE_LOST" | "AUDIO_DECODE" | "UNAUTHORIZED" | "NETWORK" | "RATE_LIMITED" | "UNSUPPORTED" | "UNAVAILABLE" | "UNKNOWN";

const MESSAGES: Record<ErrorCode, string> = {
  INVALID_INPUT: "That request was not valid. Check the input and try again.",
  NOT_FOUND: "We could not find what you were looking for.",
  INTERNAL: "Something went wrong inside Veyra. The details are in the log file.",
  IO: "Veyra could not read or write a file. Check permissions and try again.",
  AUDIO_DEVICE: "Veyra could not open the selected audio device.",
  AUDIO_DEVICE_LOST: "The audio output became unavailable. Veyra will try another output.",
  AUDIO_DECODE: "Veyra could not decode this audio file.",
  UNAUTHORIZED: "This service needs you to connect or sign in again.",
  NETWORK: "The request to the service failed.",
  RATE_LIMITED: "The service is limiting requests. Try again in a little while.",
  UNSUPPORTED: "This isn't supported on this device or account.",
  UNAVAILABLE: "This feature is not available in the current runtime.",
  UNKNOWN: "An unexpected error occurred.",
};

export function humanizeError(code: ErrorCode): string {
  return MESSAGES[code];
}
