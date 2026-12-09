const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const DMY_TIME =
  /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/;
const ISO_TIME =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

const LONDON_TIMEZONE = "Europe/London";

export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

function calendarDateKey(date: CalendarDate): string {
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

/**
 * Parses the calendar date from a Red61 performance date string.
 * Supports UK `DD/MM/YYYY[, HH:mm]` and ISO `YYYY-MM-DD[...]` formats.
 */
export function parsePerformanceCalendarDate(raw: string): CalendarDate | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const dmy = trimmed.match(DMY_TIME);
  if (dmy) {
    return {
      year: Number(dmy[3]),
      month: Number(dmy[2]),
      day: Number(dmy[1]),
    };
  }

  const iso = trimmed.match(ISO_TIME);
  if (iso) {
    return {
      year: Number(iso[1]),
      month: Number(iso[2]),
      day: Number(iso[3]),
    };
  }

  return null;
}

/** Returns today's calendar date in Europe/London as `YYYY-MM-DD`. */
export function londonCalendarDate(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) {
    throw new Error("Could not resolve Europe/London calendar date.");
  }
  return `${year}-${month}-${day}`;
}

/** True when a performance date falls on the given `YYYY-MM-DD` calendar day. */
export function isSameCalendarDate(raw: string, ymd: string): boolean {
  const parsed = parsePerformanceCalendarDate(raw);
  return parsed != null && calendarDateKey(parsed) === ymd;
}

/** Keeps performances whose calendar date matches today in Europe/London. */
export function filterTodaysPerformances<T extends { date: string }>(
  rows: T[],
  now: Date = new Date(),
): T[] {
  const today = londonCalendarDate(now);
  return rows.filter((row) => isSameCalendarDate(row.date, today));
}

function formatClock(hour: number, minute: number): string {
  const period = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${period}`;
}

function formatParts(
  _year: number,
  month: number,
  day: number,
  hour: number | null,
  minute: number | null,
): string | null {
  const monthName = MONTHS[month - 1];
  if (!monthName || day < 1 || day > 31) return null;
  const datePart = `${monthName} ${day}`;
  if (hour == null || minute == null) return datePart;
  if (hour > 23 || minute > 59) return null;
  return `${datePart}, ${formatClock(hour, minute)}`;
}

/**
 * Formats a Red61 performance date for display.
 * UK `DD/MM/YYYY, HH:mm` values become `Jul 3, 9:00 PM`; date-only values
 * become `Jul 3`. Seconds are dropped. Unrecognised strings are returned as-is.
 */
export function formatPerformanceDate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;

  const dmy = trimmed.match(DMY_TIME);
  if (dmy) {
    const formatted = formatParts(
      Number(dmy[3]),
      Number(dmy[2]),
      Number(dmy[1]),
      dmy[4] != null ? Number(dmy[4]) : null,
      dmy[5] != null ? Number(dmy[5]) : null,
    );
    if (formatted) return formatted;
  }

  const iso = trimmed.match(ISO_TIME);
  if (iso) {
    const formatted = formatParts(
      Number(iso[1]),
      Number(iso[2]),
      Number(iso[3]),
      iso[4] != null ? Number(iso[4]) : null,
      iso[5] != null ? Number(iso[5]) : null,
    );
    if (formatted) return formatted;
  }

  return raw;
}

/**
 * Formats an ISO timestamp (e.g. last-checked) in 12-hour time.
 * Uses en-US so hour12 is honoured even when the runtime locale is 24-hour.
 */
export function formatDisplayTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

/** Local time of day for new reports; existing rows keep 06:00 UTC. */
export const DEFAULT_DAILY_UPDATE_TIME = "06:00";
/** Fallback timezone when the browser zone is missing or invalid. */
export const DEFAULT_DAILY_UPDATE_TIMEZONE = "UTC";

const TIME_OF_DAY = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d)(?:\.\d+)?)?$/;

export interface TimeZoneOption {
  id: string;
  label: string;
}

export interface TimeZoneGroup {
  region: string;
  zones: TimeZoneOption[];
}

export interface DailyUpdateSchedule {
  time: string;
  timeZone: string;
}

export function isValidIanaTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Minutes from local midnight in `timeZone`, or null when the zone is invalid. */
export function minutesSinceMidnightInTimeZone(now: Date, timeZone: string): number | null {
  if (!isValidIanaTimeZone(timeZone)) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hourRaw = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  const hour = hourRaw === 24 ? 0 : hourRaw;
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) {
    return null;
  }
  return hour * 60 + minute;
}

/** Calendar date in `timeZone` as `YYYY-MM-DD`. */
export function calendarDateInTimeZone(now: Date, timeZone: string): string | null {
  if (!isValidIanaTimeZone(timeZone)) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) return null;
  return `${year}-${month}-${day}`;
}

/** Parses `HH:MM` or `HH:MM:SS` into minutes from midnight. */
export function parseTimeToMinutes(raw: string): number | null {
  const match = raw.trim().match(TIME_OF_DAY);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23) return null;
  return hour * 60 + minute;
}

/**
 * Daily updates go out on a 15-minute cron (:00, :15, :30, :45), so a
 * schedule must sit on one of those slots: a time after the day's last
 * slot (e.g. 23:50) would never be reached.
 */
export const DAILY_UPDATE_SLOT_MINUTES = 15;

/** `<input type="time" step>` for the schedule picker, in seconds. */
export const DAILY_UPDATE_TIME_STEP_SECONDS = DAILY_UPDATE_SLOT_MINUTES * 60;

/** Rounds a time of day down to its 15-minute slot (`HH:MM`), or null when invalid. */
export function roundDailyUpdateTime(raw: string): string | null {
  const minutes = parseTimeToMinutes(raw);
  if (minutes == null) return null;
  const slot = minutes - (minutes % DAILY_UPDATE_SLOT_MINUTES);
  return `${String(Math.floor(slot / 60)).padStart(2, "0")}:${String(slot % 60).padStart(2, "0")}`;
}

function previousCalendarDate(ymd: string): string {
  const [year, month, day] = ymd.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
}

/**
 * The local day (`YYYY-MM-DD`) whose scheduled send `at` belongs to: the
 * day the schedule time was last reached at that moment. A 23:45 send that
 * finishes at 00:05 still counts for the day before, so it can't block the
 * next day's send. Matches the database's claim_daily_check, which
 * computes `((at at time zone tz) - schedule)::date`. An unknown zone falls
 * back to UTC there and here.
 */
export function scheduledDayInTimeZone(at: Date, timeZone: string, dailyUpdateTime: string): string | null {
  const zone = isValidIanaTimeZone(timeZone) ? timeZone : DEFAULT_DAILY_UPDATE_TIMEZONE;
  const scheduled = parseTimeToMinutes(dailyUpdateTime);
  const day = calendarDateInTimeZone(at, zone);
  const minutes = minutesSinceMidnightInTimeZone(at, zone);
  if (scheduled == null || day == null || minutes == null) return null;
  return minutes < scheduled ? previousCalendarDate(day) : day;
}

/** Normalises a time-of-day string to `HH:MM` for `<input type="time">`. */
export function toTimeInputValue(raw: string, fallback = DEFAULT_DAILY_UPDATE_TIME): string {
  const minutes = parseTimeToMinutes(raw);
  if (minutes == null) return fallback;
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function formatDailyUpdateClock(time: string): string {
  const minutes = parseTimeToMinutes(time);
  if (minutes == null) return time;
  return formatClock(Math.floor(minutes / 60), minutes % 60);
}

export function formatTimeZoneAbbreviation(timeZone: string, now: Date = new Date()): string {
  if (!isValidIanaTimeZone(timeZone)) return timeZone;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    timeZoneName: "short",
  }).formatToParts(now);
  return parts.find((part) => part.type === "timeZoneName")?.value ?? timeZone;
}

export function resolveBrowserTimeZone(): string {
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (timeZone && isValidIanaTimeZone(timeZone)) return timeZone;
  } catch {
    // Fall through to UTC when Intl cannot resolve a zone.
  }
  return DEFAULT_DAILY_UPDATE_TIMEZONE;
}

export function listIanaTimeZones(): string[] {
  if (typeof Intl.supportedValuesOf === "function") {
    return Intl.supportedValuesOf("timeZone");
  }
  return [
    DEFAULT_DAILY_UPDATE_TIMEZONE,
    "Europe/London",
    "Europe/Dublin",
    "Europe/Paris",
    "America/New_York",
    "America/Chicago",
    "America/Denver",
    "America/Los_Angeles",
    "Australia/Sydney",
    "Pacific/Auckland",
  ];
}

function formatTimeZoneOffset(timeZone: string, now: Date): string | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "shortOffset",
    }).formatToParts(now);
    return parts.find((part) => part.type === "timeZoneName")?.value ?? null;
  } catch {
    return null;
  }
}

export function groupTimeZones(now: Date = new Date()): TimeZoneGroup[] {
  const grouped = new Map<string, TimeZoneOption[]>();
  for (const id of listIanaTimeZones()) {
    const slash = id.indexOf("/");
    const region = slash === -1 ? "Other" : id.slice(0, slash).replaceAll("_", " ");
    const city = (slash === -1 ? id : id.slice(slash + 1)).replaceAll("_", " ");
    const offset = formatTimeZoneOffset(id, now);
    const label = offset ? `${city} (${offset})` : city;
    const zones = grouped.get(region) ?? [];
    zones.push({ id, label });
    grouped.set(region, zones);
  }

  return [...grouped.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([region, zones]) => ({
      region,
      zones: zones.sort((left, right) => left.label.localeCompare(right.label)),
    }));
}

/**
 * True when a daily check should run: local time has reached the scheduled
 * time of day, no check has been recorded yet on that local calendar day,
 * and a failed attempt isn't backing off (`nextAttemptAt` still ahead;
 * claim_daily_check enforces the same).
 */
export function isDailyUpdateDue(input: {
  dailyUpdateTime: string;
  dailyUpdateTimeZone: string;
  lastDailyCheckAt: string | Date | null;
  nextAttemptAt?: string | Date | null;
  now?: Date;
}): boolean {
  const now = input.now ?? new Date();
  if (input.nextAttemptAt != null && input.nextAttemptAt !== "") {
    const next = input.nextAttemptAt instanceof Date ? input.nextAttemptAt : new Date(input.nextAttemptAt);
    if (!Number.isNaN(next.getTime()) && next.getTime() > now.getTime()) return false;
  }
  const scheduled = parseTimeToMinutes(input.dailyUpdateTime);
  const localMinutes = minutesSinceMidnightInTimeZone(now, input.dailyUpdateTimeZone);
  if (scheduled == null || localMinutes == null || localMinutes < scheduled) return false;

  if (input.lastDailyCheckAt == null || input.lastDailyCheckAt === "") return true;
  const lastCheck =
    input.lastDailyCheckAt instanceof Date ? input.lastDailyCheckAt : new Date(input.lastDailyCheckAt);
  if (Number.isNaN(lastCheck.getTime())) return true;

  // Compare scheduled days, not calendar days: a 23:45 send that finished
  // at 00:05 served yesterday's slot and mustn't block today's.
  const today = scheduledDayInTimeZone(now, input.dailyUpdateTimeZone, input.dailyUpdateTime);
  const lastCheckDay = scheduledDayInTimeZone(lastCheck, input.dailyUpdateTimeZone, input.dailyUpdateTime);
  if (!today || !lastCheckDay) return false;
  return lastCheckDay < today;
}

export function parseDailyUpdateSchedule(
  timeRaw: unknown,
  timeZoneRaw: unknown,
): { ok: true; schedule: DailyUpdateSchedule } | { ok: false; error: string } {
  const time = roundDailyUpdateTime(String(timeRaw ?? "").trim());
  const timeZone = String(timeZoneRaw ?? "").trim();
  if (time == null) {
    return { ok: false, error: "Choose a valid time for the daily update." };
  }
  if (!isValidIanaTimeZone(timeZone)) {
    return { ok: false, error: "Choose a valid timezone for the daily update." };
  }
  // Rounded down to the 15-minute slot the cron runs on.
  return { ok: true, schedule: { time, timeZone } };
}
