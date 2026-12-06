import { describe, expect, it } from "vitest";

import { IpcError, toIpcError } from "@/services/ipc";

describe("toIpcError", () => {
  it("preserves a known backend code", () => {
    const error = toIpcError({
      code: "NOT_FOUND",
      message: "track 42 does not exist",
      retryable: false,
      detail: null,
    });

    expect(error).toBeInstanceOf(IpcError);
    expect(error.code).toBe("NOT_FOUND");
    expect(error.message).toBe("track 42 does not exist");
    expect(error.retryable).toBe(false);
  });

  it("maps unknown codes to UNKNOWN", () => {
    expect(toIpcError({ code: "TEAPOT", message: "short and stout" }).code).toBe("UNKNOWN");
  });

  it("keeps retryable flags", () => {
    expect(toIpcError({ code: "IO", message: "busy", retryable: true }).retryable).toBe(true);
  });

  it("wraps native errors", () => {
    const error = toIpcError(new Error("boom"));
    expect(error.code).toBe("UNKNOWN");
    expect(error.message).toBe("boom");
  });

  it("handles string rejections", () => {
    expect(toIpcError("nope").message).toBe("nope");
  });

  it("returns the same instance for an IpcError", () => {
    const original = new IpcError("INTERNAL", "already typed");
    expect(toIpcError(original)).toBe(original);
  });
});
