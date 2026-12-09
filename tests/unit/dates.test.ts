import { describe, expect, it } from "vitest";
import { dateOnlyToLocal, dayRange, localToDateOnly, localYear, monthRange, zonedMidnight } from "@/lib/dates";

// Asia/Colombo is UTC+05:30 (no daylight saving).
describe("business periods in the shop timezone", () => {
  it("a sale at 00:30 local time belongs to the new local day", () => {
    const at = new Date("2026-12-03T19:00:00Z"); // 2026-12-04 00:30 in Colombo
    const { start, end } = dayRange(at, "Asia/Colombo");
    expect(start.toISOString()).toBe("2026-12-03T18:30:00.000Z");
    expect(end.toISOString()).toBe("2026-12-04T18:30:00.000Z");
  });

  it("month range spans local month boundaries, including year end", () => {
    const { start, end } = monthRange(new Date("2026-12-15T10:00:00Z"), "Asia/Colombo");
    expect(start.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(end.toISOString()).toBe("2026-12-31T18:30:00.000Z");
  });

  it("local year flips at local midnight, not UTC midnight", () => {
    expect(localYear(new Date("2026-12-31T18:29:59Z"), "Asia/Colombo")).toBe(2026);
    expect(localYear(new Date("2026-12-31T18:30:00Z"), "Asia/Colombo")).toBe(2027);
  });

  it("handles daylight-saving zones", () => {
    // London switches to BST on 2026-03-29; midnight that day is still GMT.
    expect(zonedMidnight(2026, 3, 29, "Europe/London").toISOString()).toBe("2026-03-29T00:00:00.000Z");
    expect(zonedMidnight(2026, 3, 30, "Europe/London").toISOString()).toBe("2026-03-29T23:00:00.000Z");
  });
});

describe("date picker days", () => {
  it("round-trips a calendar day in any browser timezone", () => {
    const original = process.env.TZ;
    try {
      for (const tz of ["Asia/Colombo", "UTC", "America/Los_Angeles", "Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
        process.env.TZ = tz;
        for (const day of ["2026-01-01", "2026-03-29", "2026-10-25", "2026-12-31", "2028-02-29"]) {
          const local = dateOnlyToLocal(day)!;
          expect(local.getDate()).toBe(Number(day.slice(8)));
          expect(localToDateOnly(local)).toBe(day);
        }
      }
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });

  it("gives nothing for an empty or impossible day", () => {
    expect(dateOnlyToLocal("")).toBeUndefined();
    expect(dateOnlyToLocal(null)).toBeUndefined();
    expect(dateOnlyToLocal("2026-02-30")).toBeUndefined();
    expect(dateOnlyToLocal("12/08/2026")).toBeUndefined();
  });
});
