import { describe, expect, it } from "vitest";
import {
  filterTodaysPerformances,
  formatDailyUpdateClock,
  formatDisplayTimestamp,
  formatPerformanceDate,
  isDailyUpdateDue,
  isSameCalendarDate,
  isValidIanaTimeZone,
  londonCalendarDate,
  parseDailyUpdateSchedule,
  parsePerformanceCalendarDate,
  parseTimeToMinutes,
  roundDailyUpdateTime,
  scheduledDayInTimeZone,
  toTimeInputValue,
} from "../src/datetime.js";

describe("parsePerformanceCalendarDate", () => {
  it("parses UK DMY dates with optional time", () => {
    expect(parsePerformanceCalendarDate("03/07/2026, 14:30:45")).toEqual({
      year: 2026,
      month: 7,
      day: 3,
    });
    expect(parsePerformanceCalendarDate("03/07/2026")).toEqual({
      year: 2026,
      month: 7,
      day: 3,
    });
  });

  it("parses ISO dates with optional time", () => {
    expect(parsePerformanceCalendarDate("2026-07-01")).toEqual({
      year: 2026,
      month: 7,
      day: 1,
    });
    expect(parsePerformanceCalendarDate("2026-08-05 21:00:00.0")).toEqual({
      year: 2026,
      month: 8,
      day: 5,
    });
  });

  it("returns null for unrecognised strings", () => {
    expect(parsePerformanceCalendarDate("TBD")).toBeNull();
    expect(parsePerformanceCalendarDate("")).toBeNull();
  });
});

describe("isSameCalendarDate", () => {
  it("matches performance dates against a YYYY-MM-DD key", () => {
    expect(isSameCalendarDate("03/07/2026, 14:30", "2026-07-03")).toBe(true);
    expect(isSameCalendarDate("2026-07-03", "2026-07-03")).toBe(true);
    expect(isSameCalendarDate("03/07/2026", "2026-07-04")).toBe(false);
  });
});

describe("filterTodaysPerformances", () => {
  it("keeps only rows on the Europe/London calendar day", () => {
    const rows = [
      { date: "15/08/2026, 19:30", id: "today" },
      { date: "14/08/2026, 19:30", id: "yesterday" },
      { date: "2026-08-15", id: "iso-today" },
    ];
    const filtered = filterTodaysPerformances(rows, new Date("2026-08-15T12:00:00.000Z"));
    expect(filtered.map((row) => row.id)).toEqual(["today", "iso-today"]);
  });
});

describe("londonCalendarDate", () => {
  it("returns YYYY-MM-DD in Europe/London", () => {
    expect(londonCalendarDate(new Date("2026-08-15T23:30:00.000Z"))).toBe("2026-08-16");
    expect(londonCalendarDate(new Date("2026-08-15T10:00:00.000Z"))).toBe("2026-08-15");
  });
});

describe("formatPerformanceDate", () => {
  it("converts UK 24-hour Red61 dates to short month and 12-hour time", () => {
    expect(formatPerformanceDate("11/08/2025, 21:00")).toBe("Aug 11, 9:00 PM");
    expect(formatPerformanceDate("03/07/2026, 14:30:45")).toBe("Jul 3, 2:30 PM");
    expect(formatPerformanceDate("01/01/2026, 00:05")).toBe("Jan 1, 12:05 AM");
    expect(formatPerformanceDate("01/01/2026, 12:00")).toBe("Jan 1, 12:00 PM");
  });

  it("omits the clock when the source is date-only", () => {
    expect(formatPerformanceDate("2026-07-01")).toBe("Jul 1");
    expect(formatPerformanceDate("03/07/2026")).toBe("Jul 3");
  });

  it("formats Red61 snapshot timestamps like 2026-08-05 21:00:00.0", () => {
    expect(formatPerformanceDate("2026-08-05 21:00:00.0")).toBe("Aug 5, 9:00 PM");
    expect(formatPerformanceDate("2026-08-05 14:30:45.0")).toBe("Aug 5, 2:30 PM");
  });

  it("returns unrecognised strings unchanged", () => {
    expect(formatPerformanceDate("TBD")).toBe("TBD");
    expect(formatPerformanceDate("")).toBe("");
  });
});

describe("formatDisplayTimestamp", () => {
  it("formats ISO timestamps in 12-hour time without seconds", () => {
    const formatted = formatDisplayTimestamp("2026-08-15T14:30:45.123Z");
    expect(formatted).toMatch(/Aug 15, 2026,/);
    expect(formatted).toMatch(/\d{1,2}:\d{2} (AM|PM)/);
    expect(formatted).not.toMatch(/\d{2}:\d{2}:\d{2}/);
  });
});

describe("daily update schedule", () => {
  it("parses HH:MM and HH:MM:SS into minutes from midnight", () => {
    expect(parseTimeToMinutes("06:00")).toBe(360);
    expect(parseTimeToMinutes("08:30:00")).toBe(510);
    expect(parseTimeToMinutes("00:05")).toBe(5);
    expect(parseTimeToMinutes("24:00")).toBeNull();
    expect(parseTimeToMinutes("not-a-time")).toBeNull();
  });

  it("normalises Postgres time values for time inputs", () => {
    expect(toTimeInputValue("06:00:00")).toBe("06:00");
    expect(toTimeInputValue("8:05")).toBe("08:05");
  });

  it("formats a 12-hour clock for dashboard display", () => {
    expect(formatDailyUpdateClock("06:00:00")).toBe("6:00 AM");
    expect(formatDailyUpdateClock("18:30")).toBe("6:30 PM");
  });

  it("accepts IANA timezones and rejects junk", () => {
    expect(isValidIanaTimeZone("Europe/London")).toBe(true);
    expect(isValidIanaTimeZone("UTC")).toBe(true);
    expect(isValidIanaTimeZone("Not/A_Zone")).toBe(false);
    expect(isValidIanaTimeZone("")).toBe(false);
  });

  it("parses a valid schedule from form values", () => {
    expect(parseDailyUpdateSchedule("07:15", "Europe/London")).toEqual({
      ok: true,
      schedule: { time: "07:15", timeZone: "Europe/London" },
    });
    expect(parseDailyUpdateSchedule("25:00", "UTC").ok).toBe(false);
    expect(parseDailyUpdateSchedule("06:00", "Nope").ok).toBe(false);
  });

  it("is due at 06:00 Europe/London in BST and not a minute before", () => {
    const schedule = {
      dailyUpdateTime: "06:00",
      dailyUpdateTimeZone: "Europe/London",
      lastDailyCheckAt: null as string | null,
    };
    expect(isDailyUpdateDue({ ...schedule, now: new Date("2026-08-15T04:59:00.000Z") })).toBe(false);
    expect(isDailyUpdateDue({ ...schedule, now: new Date("2026-08-15T05:00:00.000Z") })).toBe(true);
  });

  it("is due at 06:00 Europe/London in winter GMT", () => {
    expect(
      isDailyUpdateDue({
        dailyUpdateTime: "06:00",
        dailyUpdateTimeZone: "Europe/London",
        lastDailyCheckAt: null,
        now: new Date("2026-01-15T06:00:00.000Z"),
      }),
    ).toBe(true);
    expect(
      isDailyUpdateDue({
        dailyUpdateTime: "06:00",
        dailyUpdateTimeZone: "Europe/London",
        lastDailyCheckAt: null,
        now: new Date("2026-01-15T05:59:00.000Z"),
      }),
    ).toBe(false);
  });

  it("does not send twice on the same local calendar day", () => {
    expect(
      isDailyUpdateDue({
        dailyUpdateTime: "06:00",
        dailyUpdateTimeZone: "UTC",
        lastDailyCheckAt: "2026-08-15T06:02:00.000Z",
        now: new Date("2026-08-15T18:00:00.000Z"),
      }),
    ).toBe(false);
  });

  it("sends again the next local day after the scheduled time", () => {
    expect(
      isDailyUpdateDue({
        dailyUpdateTime: "06:00",
        dailyUpdateTimeZone: "UTC",
        lastDailyCheckAt: "2026-08-14T06:02:00.000Z",
        now: new Date("2026-08-15T06:00:00.000Z"),
      }),
    ).toBe(true);
  });

  it("waits until the scheduled time even if yesterday's check is old", () => {
    expect(
      isDailyUpdateDue({
        dailyUpdateTime: "18:00",
        dailyUpdateTimeZone: "UTC",
        lastDailyCheckAt: "2026-08-14T18:00:00.000Z",
        now: new Date("2026-08-15T12:00:00.000Z"),
      }),
    ).toBe(false);
  });

  it("a 23:45 send that finished after midnight doesn't block the next day's send", () => {
    const schedule = { dailyUpdateTime: "23:45", dailyUpdateTimeZone: "Europe/London" };
    // 23:45 BST on 14 Aug, finished 00:05 BST on 15 Aug.
    const lastDailyCheckAt = "2026-08-14T23:05:00.000Z";
    expect(isDailyUpdateDue({ ...schedule, lastDailyCheckAt, now: new Date("2026-08-15T22:45:00.000Z") })).toBe(true);
    // ...but still counts for the 14th.
    expect(isDailyUpdateDue({ ...schedule, lastDailyCheckAt, now: new Date("2026-08-14T22:50:00.000Z") })).toBe(false);
  });

  it("waits while a failed attempt is backing off", () => {
    const schedule = { dailyUpdateTime: "06:00", dailyUpdateTimeZone: "UTC", lastDailyCheckAt: null };
    const now = new Date("2026-08-15T07:00:00.000Z");
    expect(isDailyUpdateDue({ ...schedule, nextAttemptAt: "2026-08-15T07:10:00.000Z", now })).toBe(false);
    expect(isDailyUpdateDue({ ...schedule, nextAttemptAt: "2026-08-15T07:00:00.000Z", now })).toBe(true);
    expect(isDailyUpdateDue({ ...schedule, nextAttemptAt: "2026-08-15T06:50:00.000Z", now })).toBe(true);
    expect(isDailyUpdateDue({ ...schedule, nextAttemptAt: null, now })).toBe(true);
    // Backoff never makes a report due that otherwise isn't.
    expect(
      isDailyUpdateDue({ ...schedule, lastDailyCheckAt: "2026-08-15T06:02:00.000Z", nextAttemptAt: null, now }),
    ).toBe(false);
  });
});

describe("daily update slots", () => {
  it("rounds times down to the 15-minute slot", () => {
    expect(roundDailyUpdateTime("23:50")).toBe("23:45");
    expect(roundDailyUpdateTime("06:00:59")).toBe("06:00");
    expect(roundDailyUpdateTime("7:14")).toBe("07:00");
    expect(roundDailyUpdateTime("07:15")).toBe("07:15");
    expect(roundDailyUpdateTime("00:44")).toBe("00:30");
    expect(roundDailyUpdateTime("24:00")).toBeNull();
    expect(roundDailyUpdateTime("junk")).toBeNull();
  });

  it("parseDailyUpdateSchedule stores the rounded slot", () => {
    expect(parseDailyUpdateSchedule("23:50", "UTC")).toEqual({ ok: true, schedule: { time: "23:45", timeZone: "UTC" } });
    expect(parseDailyUpdateSchedule("08:07:30", "UTC")).toEqual({ ok: true, schedule: { time: "08:00", timeZone: "UTC" } });
  });

  it("scheduledDayInTimeZone is the day whose slot was last reached", () => {
    const at = (iso: string) => new Date(iso);
    expect(scheduledDayInTimeZone(at("2026-08-15T06:03:00Z"), "UTC", "06:00")).toBe("2026-08-15");
    expect(scheduledDayInTimeZone(at("2026-08-15T05:59:00Z"), "UTC", "06:00")).toBe("2026-08-14");
    expect(scheduledDayInTimeZone(at("2026-08-16T00:05:00Z"), "UTC", "23:45")).toBe("2026-08-15");
    // Month and year boundaries.
    expect(scheduledDayInTimeZone(at("2027-01-01T00:10:00Z"), "UTC", "23:45")).toBe("2026-12-31");
    expect(scheduledDayInTimeZone(at("2026-03-01T00:10:00Z"), "UTC", "23:45")).toBe("2026-02-28");
    // Local zone: 00:05 in Auckland on the 16th is still the 15th's 23:45 slot.
    expect(scheduledDayInTimeZone(at("2026-08-15T12:05:00Z"), "Pacific/Auckland", "23:45")).toBe("2026-08-15");
    // Unknown zones fall back to UTC, like claim_daily_check.
    expect(scheduledDayInTimeZone(at("2026-08-15T06:03:00Z"), "Not/A_Zone", "06:00")).toBe("2026-08-15");
    expect(scheduledDayInTimeZone(at("2026-08-15T06:03:00Z"), "UTC", "junk")).toBeNull();
  });
});
