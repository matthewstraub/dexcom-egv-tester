import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlertRecord, EventRecord, RecordList } from "../../../shared/dexcomActivity";
import { ALERT_KINDS, alertHours, alertLength, alertMarks, countMarks, EVENT_KINDS, eventMarks, glucoseLookup, pickMarks, placeIcons, readRecords } from "./activity";

const MIN = 60_000;
/** 8 AM in New York on Sunday 4 January 2026. */
const START = Date.UTC(2026, 0, 4, 13);
const alert = (alertName: AlertRecord["alertName"], alertState: AlertRecord["alertState"], minutes: number): AlertRecord => ({
  recordId: `${alertName}-${minutes}-${alertState}`, systemTime: new Date(START + minutes * MIN).toISOString(), displayTime: "", alertName, alertState, displayDevice: "iOS", transmitterGeneration: "g7",
});
const event = (eventType: EventRecord["eventType"], value: string, more: Partial<EventRecord> = {}, minutes = 0): EventRecord => ({
  recordId: `${eventType}-${minutes}`, systemTime: new Date(START + minutes * MIN).toISOString(), displayTime: "", eventStatus: "created", eventType, eventSubType: null, value, unit: null, ...more,
});
/** Newer browsers put a narrow no-break space before AM and PM. */
const plain = (s: string) => s.replace(/\u202f/g, " ");

let zone: string | undefined;
beforeEach(() => { zone = process.env.TZ; process.env.TZ = "America/New_York"; });
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

describe("alertMarks", () => {
  const brief = (records: AlertRecord[]) => alertMarks(records).map((m) => [m.label, (m.time - START) / MIN, m.end && (m.end - START) / MIN, m.acknowledged && (m.acknowledged - START) / MIN]);

  it("makes one alert of its sounding, acknowledging, repeating and clearing, in whatever order they arrive", () => {
    const records = [alert("low", "inactive", 50), alert("low", "activeAlarming", 35), alert("low", "activeSnoozed", 3), alert("low", "activeAlarming", 0)];
    expect(brief(records)).toEqual([["Low", 0, 50, 3]]);
  });

  it("keeps different kinds apart, even at the same time", () => {
    const records = [alert("low", "activeAlarming", 0), alert("urgentLow", "activeAlarming", 10), alert("urgentLow", "inactive", 20), alert("low", "inactive", 40)];
    expect(brief(records)).toEqual([["Low", 0, 40, null], ["Urgent low", 10, 20, null]]);
  });

  it("starts a new alert after one clears, or after hours without a word of it", () => {
    expect(brief([alert("high", "activeAlarming", 0), alert("high", "inactive", 30), alert("high", "activeAlarming", 60)])).toEqual([["High", 0, 30, null], ["High", 60, null, null]]);
    expect(brief([alert("high", "activeAlarming", 0), alert("high", "activeAlarming", 600)])).toEqual([["High", 0, null, null], ["High", 600, null, null]]);
  });

  it("keeps an alert that repeats after 4 hours as one", () => {
    expect(brief([alert("high", "activeAlarming", 0), alert("high", "activeSnoozed", 3), alert("high", "activeAlarming", 243), alert("high", "inactive", 300)])).toEqual([["High", 0, 300, 3]]);
  });

  it("doesn't end one alert when another that's shown alike clears", () => {
    const records = [alert("outOfRange", "activeAlarming", 0), alert("noReadings", "activeAlarming", 5), alert("noReadings", "inactive", 10), alert("outOfRange", "inactive", 120)];
    expect(brief(records)).toEqual([["Signal loss", 0, 120, null], ["Signal loss", 5, 10, null]]);
    expect(brief([alert("fixedLow", "activeAlarming", 0), alert("urgentLow", "inactive", 9)])).toEqual([["Urgent low", 0, 9, null]]);
  });

  it("counts an acknowledgement just after clearing towards the alert that cleared", () => {
    expect(brief([alert("low", "activeAlarming", 0), alert("low", "inactive", 5), alert("low", "activeSnoozed", 6)])).toEqual([["Low", 0, 5, 6]]);
  });

  it("copes with names Dexcom adds later, and with a clearing whose alert began before the range", () => {
    expect(brief([alert("brandNew" as AlertRecord["alertName"], "activeAlarming", 0)])).toEqual([["Other alert", 0, null, null]]);
    expect(brief([alert("low", "inactive", 0)])).toEqual([]);
  });

  it("leaves out a report whose time can't be read, and keeps the rest in order", () => {
    const broken = { ...alert("low", "activeAlarming", 20), systemTime: undefined as unknown as string };
    expect(brief([alert("low", "inactive", 50), broken, alert("low", "activeAlarming", 0)])).toEqual([["Low", 0, 50, null]]);
  });
});

describe("eventMarks", () => {
  it("says what was logged, with its amount", () => {
    const marks = eventMarks([
      event("insulin", "4", { eventSubType: "fastActing", unit: "units" }, 1), event("insulin", "1", { eventSubType: "longActing", unit: "units" }, 2),
      event("carbs", "45", { unit: "grams" }, 3), event("exercise", "30", { eventSubType: "medium", unit: "minutes" }, 4), event("bloodGlucose", "132", { unit: "mg/dL" }, 5),
      event("health", "", { eventSubType: "highSymptoms" }, 6), event("notes", "Felt fine", {}, 7),
    ]);
    expect(marks.map((m) => [m.label, m.amount])).toEqual([
      ["Fast-acting insulin", "4 units"], ["Long-acting insulin", "1 unit"], ["Carbs", "45 g"], ["Exercise, medium", "30 min"], ["Fingerstick", "132 mg/dL"], ["High symptoms", null], ["Note: Felt fine", null],
    ]);
  });

  it("doesn't guess at what Dexcom leaves out", () => {
    const marks = eventMarks([event("insulin", "4.5", {}, 1), event("insulin", "2", { eventSubType: "unknown", unit: "unknown" }, 2), event("exercise", "30", { eventSubType: "None" }, 3), event("bloodGlucose", "132", { unit: "unknown" }, 4), event("carbs", "", {}, 5)]);
    expect(marks.map((m) => [m.label, m.amount])).toEqual([["Insulin", "4.5 units"], ["Insulin", "2 units"], ["Exercise", "30 min"], ["Fingerstick", "132 mg/dL"], ["Carbs", null]]);
    const [odd] = eventMarks([event("carbs", { grams: 45 } as unknown as string)]);
    expect(countMarks([odd!], EVENT_KINDS, "local").find((r) => r.kind === "carbs")!.count).toBe(1);
  });

  it("leaves out what was deleted, and puts the oldest first", () => {
    const marks = eventMarks([event("carbs", "20", { unit: "grams" }, 90), event("carbs", "30", { unit: "grams", eventStatus: "deleted" }, 60), event("carbs", "45", { unit: "grams" }, 30)]);
    expect(marks.map((m) => m.amount)).toEqual(["45 g", "20 g"]);
  });

  it("counts an edited event once, as it is now, whichever version comes first", () => {
    const [first, edited, deleted] = (["created", "updated", "deleted"] as const).map((eventStatus, i) => event("insulin", String(4 + i), { recordId: "same", eventStatus }));
    for (const records of [[first!, edited!], [edited!, first!]]) expect(eventMarks(records).map((m) => m.amount)).toEqual(["5 units"]);
    expect(eventMarks([deleted!, edited!, first!])).toEqual([]);
  });
});

describe("readRecords", () => {
  const list = (records: unknown) => ({ recordType: "alert", recordVersion: "3.0", userId: "", records }) as RecordList<AlertRecord>;

  it("gives nothing, rather than failing, for an answer it can't read", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(readRecords(undefined, alertMarks)).toBeNull();
    expect(error).not.toHaveBeenCalled();
    for (const records of [undefined, null, "oops", [null]]) expect(readRecords(list(records), alertMarks)).toBeNull();
    expect(error).toHaveBeenCalledTimes(4);
    error.mockRestore();
    expect(readRecords(list([]), alertMarks)).toEqual([]);
  });
});

describe("what the lane and the list show", () => {
  const [low] = alertMarks([alert("low", "activeAlarming", 14), alert("low", "inactive", 50)]);
  const [late] = alertMarks([alert("high", "activeAlarming", 225), alert("high", "inactive", 290)]);

  it("gives an alert's hours on the clock being shown, with one AM or PM when both are the same", () => {
    expect(plain(alertHours(low!, "local"))).toBe("8:14 – 8:50 AM");
    expect(plain(alertHours(late!, "local"))).toBe("11:45 AM – 12:50 PM");
    expect(alertHours(low!, "utc")).toBe("13:14 – 13:50");
    expect(alertLength(low!)).toBe("36 min");
    expect(alertLength({ ...low!, end: null })).toBeNull();
  });

  it("counts each kind, with when in the day and what's typical", () => {
    const marks = [...alertMarks([alert("low", "activeAlarming", 0), alert("low", "inactive", 20), alert("low", "activeAlarming", 60), alert("low", "inactive", 100)]), ...eventMarks([event("carbs", "20", { unit: "grams" }), event("carbs", "51", { unit: "grams" }, 9), event("insulin", "4", {}, 1), event("insulin", "5", {}, 2)])];
    const rows = countMarks(marks, [...ALERT_KINDS, ...EVENT_KINDS], "local").filter((r) => r.count);
    expect(rows.map(({ label, count, times, typical }) => [label, count, times, typical])).toEqual([["Low", 2, [480, 540], "30 min"], ["Insulin", 2, [481, 482], "4.5 units"], ["Carbs", 2, [480, 489], "36 g"]]);
  });

  it("finds the reading an alert came with, but not across a gap", () => {
    const oldestFirst = [0, 5, 10, 60].map((m) => ({ systemTime: new Date(START + m * MIN).toISOString(), value: 100 + m }));
    for (const records of [oldestFirst, [...oldestFirst].reverse()]) {
      const at = glucoseLookup(records);
      expect([6, 58, 35].map((m) => at(START + m * MIN))).toEqual([105, 160, null]);
    }
    expect(glucoseLookup([])(START)).toBeNull();
  });

  it("picks the mark in the row pointed at, then what happened around the same time", () => {
    const marks = [...eventMarks([event("carbs", "60", { unit: "grams" }, 0), event("insulin", "4", { eventSubType: "fastActing", unit: "units" }, 300)]), ...alertMarks([alert("high", "activeAlarming", 25), alert("high", "inactive", 90), alert("low", "activeAlarming", 200)])];
    const names = (at: number, row: Parameters<typeof pickMarks>[3], reach = 8) => pickMarks(marks, (t) => (t - START) / MIN / 10, at, row, reach).map((m) => m.label);
    expect(names(0, "logged")).toEqual(["Carbs", "High"]);
    expect(names(0, "high")).toEqual(["High", "Carbs"]);
    expect(names(8, "high")).toEqual(["High", "Carbs"]); // along its length, not only at its start
    expect(names(19, "logged", 16)).toEqual(["Fast-acting insulin"]); // though the low alert is nearer
    expect(names(19, "other", 16)).toEqual(["Low"]); // nothing in that row, so the nearest of all
    expect(names(50, "low")).toEqual([]);
  });

  it("nudges icons apart, and gives up when there are too many to stay near their times", () => {
    expect(placeIcons([10, 50], 14, 200)).toEqual([10, 50]);
    expect(placeIcons([10, 14], 14, 200)).toEqual([10, 25]);
    expect(placeIcons([180, 195], 14, 200)).toEqual([178, 193]);
    expect(placeIcons([10, 11, 12, 13], 14, 200)).toBeNull();
  });
});
