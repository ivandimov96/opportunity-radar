/**
 * Clock time in a named time zone, and sending hours read by it: the customer's clock, not the server's,
 * also across a daylight-saving change.
 */
import { describe, expect, it } from "vitest";
import { planSendTimes } from "@/lib/outreach/send";
import { validZone, zonedDayKey, zonedInstant, zonedParts, zonedStartOfDay } from "@/lib/zoned";

describe("time in a named zone", () => {
  it("knows the hour, the day and the weekday there", () => {
    const at = new Date("2026-12-22T23:30:00Z");
    expect(zonedParts(at, "Europe/Skopje")).toMatchObject({ year: 2026, month: 12, day: 23, hour: 0, minute: 30, weekday: 3 });
    expect(zonedParts(at, "America/Los_Angeles")).toMatchObject({ day: 22, hour: 15, weekday: 2 });
    expect(zonedDayKey(at, "Asia/Tokyo")).toBe("2026-12-23");
    expect(zonedDayKey(at, "UTC")).toBe("2026-12-22");
  });

  it("finds the instant an hour begins there, also on the days the clocks change", () => {
    expect(zonedInstant(2026, 12, 22, 9, "Europe/Skopje").toISOString()).toBe("2026-12-22T08:00:00.000Z");
    expect(zonedInstant(2026, 7, 1, 9, "Europe/Skopje").toISOString()).toBe("2026-07-01T07:00:00.000Z");
    // The day the clocks go forward in New York (8 March 2026): the day starts at 05:00 UTC and 9 o'clock is four hours later, not five.
    expect(zonedStartOfDay(new Date("2026-03-08T15:00:00Z"), "America/New_York").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(zonedInstant(2026, 3, 8, 9, "America/New_York").toISOString()).toBe("2026-03-08T13:00:00.000Z");
    // A day number past the end of the month is the next month's day.
    expect(zonedInstant(2026, 1, 32, 0, "UTC").toISOString()).toBe("2026-02-01T00:00:00.000Z");
  });

  it("takes a name the platform knows and nothing else", () => {
    expect(validZone("Europe/Skopje")).toBe("Europe/Skopje");
    expect(validZone("")).toBeNull();
    expect(validZone("Mars/Olympus")).toBeNull();
    expect(validZone("'; drop table settings; --")).toBeNull();
  });
});

describe("sending hours in the workspace's own time zone", () => {
  const opts = { dailyCap: 2, spacingSeconds: 600, windowStart: 9, windowEnd: 17, jitter: () => 1 };

  it("waits for nine in the morning there, whatever the server's clock says", () => {
    // 22:00 in Skopje (21:00 UTC): outside the hours, so the first email waits for 09:00 Skopje time the next day.
    const now = new Date("2026-12-22T21:00:00Z");
    const [first, second, third] = planSendTimes(now, 3, { ...opts, timeZone: "Europe/Skopje" });
    expect(first.toISOString()).toBe("2026-12-23T08:00:00.000Z");
    expect(second.toISOString()).toBe("2026-12-23T08:10:00.000Z");
    // Two a day: the third goes out the morning after.
    expect(third.toISOString()).toBe("2026-12-24T08:00:00.000Z");
    // The same moment is mid-afternoon in Los Angeles: there it goes out at once.
    expect(planSendTimes(now, 1, { ...opts, timeZone: "America/Los_Angeles" })[0].toISOString()).toBe(now.toISOString());
  });

  it("counts a day as that place counts it", () => {
    // 23:30 UTC on the 22nd is already the 23rd in Tokyo: what was sent on Tokyo's 23rd counts against that day.
    const now = new Date("2026-12-23T01:00:00Z"); // 10:00 in Tokyo
    const times = planSendTimes(now, 1, { ...opts, timeZone: "Asia/Tokyo", usedByDay: { "2026-12-23": 2 } });
    expect(times[0].toISOString()).toBe("2026-12-24T00:00:00.000Z"); // 09:00 on the 24th in Tokyo
  });
});
