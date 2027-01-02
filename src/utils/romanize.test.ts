import { describe, expect, it } from "vitest";

import { romanize } from "@/utils/romanize";

describe("romanize", () => {
  it("handles kana, digraphs, sokuon and prolonged sound marks", () => {
    expect(romanize("こんにちは")).toBe("konnichiha");
    expect(romanize("きょう")).toBe("kyou");
    expect(romanize("がっこう")).toBe("gakkou");
    expect(romanize("コーヒー")).toBe("koohii");
  });

  it("transliterates Cyrillic and leaves unsupported scripts untouched", () => {
    expect(romanize("Привет")).toBe("Privet");
    expect(romanize("Hello")).toBe("Hello");
    expect(romanize("你好")).toBe("你好");
  });
});
