/**
 * Clock time in a named time zone (an IANA name such as "Europe/Skopje"), with the platform's own time zone
 * data: what hour it is there, which day, and the instant at which a given hour of a given day begins there.
 * Daylight-saving changes are the zone's own: a day there can have 23 or 25 hours, and an hour that does not
 * exist on a spring night lands on the next one that does.
 */
export const HOST_ZONE = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** A name the platform knows, or null. */
export function validZone(name: string | null | undefined): string | null {
  const n = (name ?? "").trim();
  if (!n) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: n }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
  second: number;
  /** 0 = Sunday. */
  weekday: number;
}

const FORMATS = new Map<string, Intl.DateTimeFormat>();
const formatFor = (zone: string) => {
  let f = FORMATS.get(zone);
  if (!f) FORMATS.set(zone, (f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" })));
  return f;
};
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function zonedParts(at: Date, zone: string): ZonedParts {
  const p = Object.fromEntries(formatFor(zone).formatToParts(at).map((x) => [x.type, x.value]));
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day), hour: Number(p.hour) % 24, minute: Number(p.minute), second: Number(p.second), weekday: WEEKDAYS.indexOf(p.weekday) };
}

/** The instant at which the clock in `zone` shows the given date and hour (day may overflow the month: day 32 is the next month's). */
export function zonedInstant(year: number, month: number, day: number, hour: number, zone: string): Date {
  // What the wall clock would be if the zone were UTC, corrected by the zone's offset at that moment (twice: the
  // offset itself depends on the instant, and may differ on either side of a daylight-saving change).
  const wanted = Date.UTC(year, month - 1, day, hour, 0, 0, 0);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(guess), zone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    const diff = wanted - shown;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

/** "2026-12-22" for the day it is in `zone` at that instant. */
export function zonedDayKey(at: Date, zone: string): string {
  const p = zonedParts(at, zone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** The instant the day begins in `zone`, `addDays` days from the day it is there at `at`. */
export function zonedStartOfDay(at: Date, zone: string, addDays = 0, hour = 0): Date {
  const p = zonedParts(at, zone);
  return zonedInstant(p.year, p.month, p.day + addDays, hour, zone);
}
