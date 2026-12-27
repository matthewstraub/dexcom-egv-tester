import { describe, expect, it } from "vitest";
import type { AlertSchedule, AlertSetting, DeviceRecord } from "../../../shared/dexcomActivity";
import { deviceSettings } from "./alertSettings";

const WEEK = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const setting = (alertName: AlertSetting["alertName"], value: number | null, unit: string | null, more: Partial<AlertSetting> = {}): AlertSetting => ({ alertName, value, unit, snooze: null, enabled: true, ...more });
const schedule = (alertSettings: AlertSetting[], more: Partial<AlertSchedule["alertScheduleSettings"]> = {}): AlertSchedule => ({
  alertScheduleSettings: { alertScheduleName: "", isEnabled: false, isDefaultSchedule: true, startTime: "00:00", endTime: "00:00", daysOfWeek: WEEK, ...more }, alertSettings,
});
const night = (alertSettings: AlertSetting[], more: Partial<AlertSchedule["alertScheduleSettings"]> = {}) =>
  schedule(alertSettings, { alertScheduleName: "Night", isDefaultSchedule: false, isEnabled: true, startTime: "22:00", endTime: "06:30", ...more });
const device = (more: Partial<DeviceRecord> = {}): DeviceRecord => ({
  lastUploadDate: "2026-01-20T12:00:00Z", transmitterGeneration: "g7", displayDevice: "iOS", displayApp: "G7", alertSchedules: [schedule([setting("low", 70, "mg/dL")])], ...more,
});
/** Newer browsers put a narrow no-break space before AM and PM. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/\u202f/g, " "));

describe("deviceSettings", () => {
  it("spells out every setting, in the same order each time, with a column for each schedule in force", () => {
    const everyday = schedule([
      setting("outOfRange", 20, "minutes"), setting("fall", 3, "mg/dL/min", { secondaryTriggerCondition: 100 }), setting("rise", 2, "mg/dL/min", { enabled: false }),
      setting("high", 250, "mg/dL", { delay: 60, snooze: 120 }), setting("low", 70, "mg/dL"), setting("urgentLowSoon", null, null), setting("urgentLow", 55, "mg/dL", { snooze: 30 }),
    ]);
    const [settings] = deviceSettings([device({ alertSchedules: [night([setting("high", 300, "mg/dL")]), night([], { isEnabled: false }), everyday] })]);
    expect(plain(settings)).toEqual({
      name: "Dexcom G7 · iPhone", isG7App: true, sentAt: Date.UTC(2026, 0, 20, 12),
      glance: [{ label: "Urgent low", value: "55" }, { label: "Low", value: "70" }, { label: "High", value: "250" }],
      schedules: [{ name: "Everyday", when: null }, { name: "Night", when: "10:00 PM – 6:30 AM" }],
      rows: [
        ["Urgent low", { value: "55 mg/dL", notes: ["repeats after 30 min"] }, null], ["Urgent low soon", { value: "On", notes: [] }, null], ["Low", { value: "70 mg/dL", notes: [] }, null],
        ["High", { value: "250 mg/dL", notes: ["after 1h", "repeats after 2h"] }, { value: "300 mg/dL", notes: [] }], ["Rising fast", { value: "Off", notes: [] }, null],
        ["Falling fast", { value: "3 mg/dL/min", notes: ["below 100"] }, null], ["Signal loss", { value: "20 min", notes: [] }, null],
      ].map(([label, ...values]) => ({ label, values: values.map((v) => v ?? { value: "–", notes: [] }) })),
      settings: [...everyday.alertSettings].reverse().flatMap((s) => (s.alertName === "high" ? [s, setting("high", 300, "mg/dL")] : [s])),
    });
  });

  it("shows the limits in force at a glance, and says when a schedule isn't every day", () => {
    const [settings] = deviceSettings([device({ alertSchedules: [schedule([setting("low", 70, "mg/dL")]), night([setting("low", 80, "mg/dL")], { isActive: true, daysOfWeek: ["saturday", "sunday"] })] })]);
    expect(settings!.glance).toEqual([{ label: "Urgent low", value: "–" }, { label: "Low", value: "80" }, { label: "High", value: "–" }]);
    expect(plain(settings!.schedules[1])).toEqual({ name: "Night", when: "Sat, Sun · 10:00 PM – 6:30 AM" });
  });

  it("leaves out old phones, repeats and devices without settings, latest first", () => {
    const records = [
      device({ lastUploadDate: "2025-06-01T00:00:00Z", displayApp: "G6", transmitterGeneration: "g6" }), device({ lastUploadDate: "2026-01-02T00:00:00Z" }), device({ lastUploadDate: "2026-01-10T00:00:00Z", displayDevice: "receiver", displayApp: null }),
      device(), device({ displayDevice: "android", alertSchedules: [] }),
    ];
    expect(deviceSettings(records).map((d) => [d.name, d.isG7App])).toEqual([["Dexcom G7 · iPhone", true], ["Dexcom G7 · receiver", false]]);
    expect(deviceSettings([])).toEqual([]);
  });

  it("copes with what may be missing, and with the older apps' name for the urgent low", () => {
    const bare = { displayDevice: "unknown", alertSchedules: [schedule([setting("fixedLow", 55, "mg/dL")])] } as unknown as DeviceRecord;
    expect(deviceSettings([bare])).toMatchObject([{ name: "Dexcom", isG7App: false, sentAt: null, rows: [{ label: "Urgent low", values: [{ value: "55 mg/dL" }] }] }]);
    expect(deviceSettings([{ ...bare, alertSchedules: null } as unknown as DeviceRecord])).toEqual([]);
  });
});
