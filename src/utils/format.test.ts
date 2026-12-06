import { describe, expect, it } from "vitest";

import { formatCount, formatDuration, greeting, homeGreeting, longDate, shortDate } from "@/utils/format";

describe("formatDuration", () => {
  it("formats minutes and seconds", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(65_000)).toBe("1:05");
    expect(formatDuration(599_000)).toBe("9:59");
  });

  it("adds an hours component when needed", () => {
    expect(formatDuration(3_725_000)).toBe("1:02:05");
  });

  it("never renders a negative duration", () => {
    expect(formatDuration(-5_000)).toBe("0:00");
  });
});

describe("formatCount", () => {
  it("groups thousands", () => {
    expect(formatCount(1234)).toBe("1,234");
    expect(formatCount(0)).toBe("0");
  });
});

describe("greeting", () => {
  it("changes with the time of day", () => {
    const at = (hour: number) => new Date(2026, 10, 28, hour, 0, 0);
    expect(greeting(at(2))).toBe("Good night");
    expect(greeting(at(9))).toBe("Good morning");
    expect(greeting(at(15))).toBe("Good afternoon");
    expect(greeting(at(21))).toBe("Good evening");
  });
});

describe("longDate", () => {
  it("renders a readable date", () => {
    expect(longDate(new Date(2026, 10, 28, 12))).toContain("28");
  });
});

describe("homeGreeting", () => {
  it("says \"Up late\" in the small hours and late evening", () => {
    const at = (hour: number) => new Date(2026, 11, 6, hour, 0, 0);
    expect(homeGreeting(at(1))).toBe("Up late");
    expect(homeGreeting(at(23))).toBe("Up late");
    expect(homeGreeting(at(9))).toBe("Good morning");
    expect(homeGreeting(at(14))).toBe("Good afternoon");
    expect(homeGreeting(at(19))).toBe("Good evening");
  });
});

describe("shortDate", () => {
  it("renders weekday, short month and day", () => {
    expect(shortDate(new Date(2026, 11, 6, 12))).toBe("Sunday, Dec 6");
  });
});
