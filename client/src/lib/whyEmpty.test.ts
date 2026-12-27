import { describe, expect, it } from "vitest";
import type { AlertSetting, DeviceRecord } from "../../../shared/dexcomActivity";
import { deviceSettings } from "./alertSettings";
import { whyEmpty } from "./whyEmpty";

const START = Date.UTC(2026, 0, 4, 12);
/** Readings every 5 minutes, the last `live` of them from Share. */
const readings = (values: number[], live = 0) =>
  values.map((value, i) => ({ systemTime: new Date(START + i * 300_000).toISOString(), value, source: i < values.length - live ? "official" : "share" }));
const setting = (alertName: AlertSetting["alertName"], value: number | null, more: Partial<AlertSetting> = {}): AlertSetting => ({ alertName, value, unit: value === null ? null : "mg/dL", snooze: null, enabled: true, ...more });
const off = (alertName: AlertSetting["alertName"]) => setting(alertName, null, { enabled: false });
const phone = (schedules: AlertSetting[][], more: Partial<DeviceRecord> = {}): DeviceRecord => ({
  lastUploadDate: "2026-01-04T12:00:00Z", transmitterGeneration: "g7", displayDevice: "iOS", displayApp: "G7", ...more,
  alertSchedules: schedules.map((alertSettings, i) => ({
    alertScheduleSettings: { alertScheduleName: "", isEnabled: i > 0, isDefaultSchedule: i === 0, startTime: "22:00", endTime: "06:00", daysOfWeek: [] }, alertSettings,
  })),
});
const why = (settings: AlertSetting[], values: number[], live = 0) => whyEmpty(deviceSettings([phone([settings])]), readings(values, live));
/** The same with several schedules in force. */
const scheduled = (schedules: AlertSetting[][], values: number[]) => whyEmpty(deviceSettings([phone(schedules)]), readings(values));
const times = (n: number, value: number) => Array<number>(n).fill(value);

describe("an empty row of highs or lows", () => {
  it("says the limit was never reached, and how near the readings came", () => {
    const { rows, kinds } = why([setting("urgentLow", 55), setting("low", 70), setting("high", 250)], [90, 70, 250, 180]);
    expect(rows.high).toEqual(["Alert set at 250, highest was 250", "Never above 250"]);
    expect(rows.low).toEqual(["Alert set at 70, lowest was 70", "Never below 70"]);
    expect(kinds).toMatchObject({ high: rows.high, low: rows.low, urgentLow: ["Alert set at 55, lowest was 70", "Never below 55"] });
    expect(why([setting("fixedLow", 55)], [90, 70]).kinds.urgentLow).toEqual(kinds.urgentLow); // what older apps call it
  });

  it("says when the alert is off, whatever the readings", () => {
    const { rows, kinds } = why([off("high"), off("low")], [90, 60, 300]);
    expect(rows).toMatchObject({ high: ["Alert is off"], low: ["Low alert is off"] });
    expect(kinds).toMatchObject({ high: ["Alert is off"], low: ["Alert is off"] });
    expect(why([off("low"), off("urgentLow")], [90, 50]).rows.low).toEqual(["Low alert is off"]);
  });

  it("covers the urgent low too when only the low alert is off", () => {
    const low = (values: number[], live = 0) => why([off("low"), setting("urgentLow", 55)], values, live).rows.low;
    expect(low([90, 60])).toEqual(["Low alert is off, urgent low is on. Alert set at 55, lowest was 60", "Alert set at 55, lowest was 60", "Never below 55"]);
    expect(low([90, 50])[0]).toBe("Low alert is off, urgent low is on. Went below 55, no alert on record");
    expect(low([90, 80, 50], 1)[0]).toBe("Low alert is off, urgent low is on. None yet: alerts run an hour behind");
  });

  it("doesn't claim the limit wasn't reached when it was", () => {
    const { rows } = why([setting("high", 250), setting("low", 70)], [90, 251, 69]);
    expect([rows.high, rows.low]).toEqual([["Went above 250, no alert on record", "Passed 250, none recorded"], ["Went below 70, no alert on record", "Passed 70, none recorded"]]);
  });

  it("doesn't count one that was under way when the range began, whose alert came before then", () => {
    const settings = [setting("high", 250), setting("low", 70)];
    expect(why(settings, [260, 255, 200])).toMatchObject({ rows: { high: ["No high alerts"] }, kinds: { high: undefined } });
    expect(why(settings, [60, 90]).rows.low).toEqual(["No low alerts"]);
    expect(why(settings, [260, 260]).rows.high).toEqual(["No high alerts"]);
    const gap = readings([260, ...times(5, 260), 260, 200]).filter((_, i) => i < 1 || i > 5);
    expect(whyEmpty(deviceSettings([phone([settings])]), gap).rows.high).toEqual(["No high alerts"]); // still the same high
    expect(why(settings, [260, 200, 260]).rows.high[0]).toBe("Went above 250, no alert on record");
  });

  it("allows for an alert that waits, if the readings weren't past the limit for that long", () => {
    const wait = [setting("high", 250, { delay: 30 })];
    const high = (n: number) => [200, ...times(n, 260), 200];
    expect(why(wait, high(5)).rows.high).toEqual(["Alert waits for 30 min above 250, none lasted that long", "Never above 250 for 30 min"]);
    expect(why(wait, high(6)).rows.high[0]).toBe("Went above 250, no alert on record");
    expect(why([setting("high", 250, { delay: "soon" as unknown as number })], high(1)).rows.high[0]).toBe("Went above 250, no alert on record");
    expect(why(wait, [...high(4), ...high(4)]).rows.high.at(-1)).toBe("Never above 250 for 30 min"); // two short ones don't add up
    expect(whyEmpty(deviceSettings([phone([wait])]), readings(high(6)).reverse()).rows.high[0]).toBe("Went above 250, no alert on record"); // newest first
  });

  it("doesn't say how long one lasted when the readings don't show all of it", () => {
    const wait = [setting("high", 250, { delay: 30 })];
    const missing = (values: number[], from: number, to: number) => whyEmpty(deviceSettings([phone([wait])]), readings(values).filter((_, i) => i < from || i > to)).rows.high;
    const day = [...times(5, 200), 260, 260, 260, ...times(5, 200)];
    expect(missing(day, 0, 0)[0]).toBe("Alert waits for 30 min above 250, none lasted that long");
    expect(missing(day, 1, 4)).toEqual(["No high alerts"]); // it may have begun in the gap
    expect(missing(day, 8, 11)).toEqual(["No high alerts"]); // or gone on into it
    expect(missing([200, ...times(8, 260), 200], 3, 6)).toEqual(["No high alerts"]);
    expect(why(wait, [260, 260, 200]).rows.high).toEqual(["No high alerts"]);
    expect(why(wait, [200, 260, 260]).rows.high).toEqual(["No high alerts"]);
  });

  it("allows for alerts running an hour behind the live readings", () => {
    const none = ["None yet: alerts run an hour behind", "None yet"];
    expect(why([setting("high", 250)], [200, 240, 260], 1).rows.high).toEqual(none);
    expect(why([setting("high", 250)], [200, 240, 249], 1).rows.high[0]).toBe("Alert set at 250, highest was 249");
    const wait = [setting("high", 250, { delay: 30 })];
    expect(why(wait, [200, ...times(6, 260)], 3).rows.high).toEqual(none); // only long enough with the live ones
    expect(why(wait, [200, ...times(5, 260)], 3).rows.high).toEqual(["No high alerts"]); // and may yet be
  });

  it("says to fetch again once the alert would be there, on a page left open", () => {
    const later = (n: number) => [200, 260, ...times(n, 200)]; // the readings since a live high
    expect(why([setting("high", 250)], later(17), 18).rows.high[0]).toBe("None yet: alerts run an hour behind");
    expect(why([setting("high", 250)], later(18), 19).rows.high).toEqual(["None yet: fetch again to check", "None yet"]);
    const wait = [setting("high", 250, { delay: 30 })];
    expect(why(wait, [200, ...times(23, 260)], 23).rows.high[0]).toBe("None yet: alerts run an hour behind"); // 25 minutes of it are old enough
    expect(why(wait, [200, ...times(24, 260)], 24).rows.high[0]).toBe("None yet: fetch again to check");
  });

  it("goes by the limit reached first when there are several, and doesn't guess which applied", () => {
    const both = [[setting("high", 200)], [setting("high", 250)]];
    expect(scheduled(both, [199]).rows.high[0]).toBe("Alert set at 200, highest was 199");
    expect(scheduled(both, [180, 230])).toMatchObject({ rows: { high: ["No high alerts"] }, kinds: { high: undefined } });
    expect(scheduled([[setting("high", 200)], [setting("high", 200, { enabled: false })]], [180, 230]).rows.high).toEqual(["No high alerts"]);
    expect(scheduled([[setting("high", 200)], [setting("high", 200, { delay: 60 })]], [180, 230]).rows.high).toEqual(["No high alerts"]);
    expect(scheduled([[setting("high", 200)], [setting("high", 200)]], [180, 230]).rows.high[0]).toBe("Went above 200, no alert on record");
    // Nor does it explain the lows with the urgent low's limit.
    const { rows, kinds } = scheduled([[setting("low", 70), setting("urgentLow", 55)], [setting("low", 65), setting("urgentLow", 55)]], [90, 62]);
    expect([rows.low, kinds.low, kinds.urgentLow]).toEqual([["No low alerts"], undefined, ["Alert set at 55, lowest was 62", "Never below 55"]]);
  });

  it("says only that there were none when it can't tell why", () => {
    const inMmol = [setting("high", 14, { unit: "mmol/L" }), setting("low", 4, { unit: "mmol/L" })];
    const unclear = [inMmol, [setting("high", "high" as unknown as number), setting("low", null)], []];
    for (const { rows, kinds } of [whyEmpty([], readings([300, 40])), ...unclear.map((settings) => why(settings, [300, 40])), why([setting("low", 70), setting("high", 250)], [])]) {
      expect(rows).toMatchObject({ low: ["No low alerts"], high: ["No high alerts"], other: ["No other alerts"] });
      expect(Object.values(kinds).filter(Boolean)).toEqual([]);
    }
  });
});

describe("the other rows", () => {
  it("names the alerts that are off", () => {
    const other = (...settings: AlertSetting[]) => why(settings, [100]).rows.other;
    expect(other(off("rise"), off("fall"), off("outOfRange"))).toEqual(["Rising fast, falling fast, and signal loss are off", "These alerts are off"]);
    expect(other(off("rise"), off("fall"), setting("outOfRange", 20))).toEqual(["None. Rising fast and falling fast are off", "None, some are off"]);
    expect(other(off("fall"))).toEqual(["None. Falling fast is off", "None, some are off"]);
    const { kinds } = why([off("rise"), off("urgentLowSoon")], [100]);
    expect([kinds.rise, kinds.urgentLowSoon, kinds.fall]).toEqual([["Alert is off"], ["Alert is off"], undefined]);
  });

  it("names them all when they're on, if they're always on", () => {
    const all = [setting("rise", 3), setting("fall", 3), setting("outOfRange", 20), off("noReadings")];
    expect(why(all, [100]).rows.other).toEqual(["No alerts for fast changes or signal loss", "None"]);
    expect(scheduled([all, [off("rise"), ...all.slice(1)]], [100]).rows.other).toEqual(["No other alerts"]);
  });

  it("only looks for what the app passes on", () => {
    expect(why([setting("low", 70)], [100]).rows.logged[0]).toBe("No insulin or fingersticks logged");
    const g6 = deviceSettings([phone([[setting("low", 70)]], { displayApp: "G6", transmitterGeneration: "g6" })]);
    expect(whyEmpty(g6, []).rows.logged[0]).toBe("Nothing logged in the Dexcom app");
  });
});
