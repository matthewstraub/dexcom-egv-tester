/** The alert settings of the devices in use, worked out from Dexcom's device records for the settings card. */
import type { AlertName, AlertSchedule, AlertSetting, DeviceRecord } from "../../../shared/dexcomActivity";
import { said } from "./activity";
import { parseUtc } from "./glucose";
import { formatDuration } from "./glucoseStats";
import { formatTimeOfDay } from "./timezone";

/** Every alert that can be set, in the order they're listed. */
const SETTINGS: ReadonlyArray<{ name: AlertName; label: string }> = [
  { name: "urgentLow", label: "Urgent low" },
  { name: "urgentLowSoon", label: "Urgent low soon" },
  { name: "low", label: "Low" },
  { name: "high", label: "High" },
  { name: "rise", label: "Rising fast" },
  { name: "fall", label: "Falling fast" },
  { name: "outOfRange", label: "Signal loss" },
  { name: "noReadings", label: "No readings" },
];
const AT_A_GLANCE: ReadonlyArray<AlertName> = ["urgentLow", "low", "high"];

export interface SettingValue {
  /** "70 mg/dL", "On", "Off", or a dash if this schedule doesn't have it. */
  value: string;
  /** What else applies, such as "repeats after 30 min". */
  notes: string[];
}

export interface DeviceSettings {
  /** "Dexcom G7 · iPhone". */
  name: string;
  /** Whether it's the G7 phone app, which keeps some of what's logged in it to itself. */
  isG7App: boolean;
  /** When it last sent anything to Dexcom, if that's known. */
  sentAt: number | null;
  /** The main limits in force when it did, without their unit. */
  glance: Array<{ label: string; value: string }>;
  /** The everyday schedule first. `when` is null for that one, which applies whenever no other does. */
  schedules: Array<{ name: string; when: string | null }>;
  /** One row for each alert, with a value for each schedule. */
  rows: Array<{ label: string; values: SettingValue[] }>;
  /** The same settings as Dexcom sent them: each alert's, from every schedule in force. */
  settings: AlertSetting[];
}

const APPS: Record<string, string> = { g6: "G6", "g6+": "G6", g7: "G7", dexcomone: "ONE", d1g7: "ONE+" };
const DEVICES: Record<string, string> = { ios: "iPhone", android: "Android phone", receiver: "receiver" };
const UNITS: Record<string, string> = { minutes: "min" };

function describeSetting(s: AlertSetting | undefined): SettingValue {
  if (!s) return { value: "–", notes: [] };
  if (!s.enabled) return { value: "Off", notes: [] };
  const notes: string[] = [];
  if (s.delay) notes.push(`after ${formatDuration(s.delay * 60_000)}`);
  if (s.secondaryTriggerCondition) notes.push(`${s.alertName === "fall" ? "below" : "above"} ${s.secondaryTriggerCondition}`);
  if (s.snooze) notes.push(`repeats after ${formatDuration(s.snooze * 60_000)}`);
  const unit = said(s.unit) ?? "";
  return { value: s.value == null ? "On" : `${s.value} ${UNITS[unit] ?? unit}`.trim(), notes };
}

/** "10:00 PM – 6:00 AM", with the days unless it's every day. The device's own clock, so the page's timezone doesn't apply. */
function describeHours({ startTime, endTime, daysOfWeek }: AlertSchedule["alertScheduleSettings"]): string {
  const time = (text: string) => {
    const [, hour, minute] = /^(\d{1,2}):(\d{2})/.exec(text) ?? [];
    return hour ? formatTimeOfDay(Number(hour) * 60 + Number(minute), "local") : text;
  };
  const hours = startTime === endTime ? "all day" : `${time(startTime)} – ${time(endTime)}`;
  const days = daysOfWeek ?? [];
  const everyDay = days.length === 0 || days.length === 7;
  return everyDay ? hours : `${days.map((day) => day.charAt(0).toUpperCase() + day.slice(1, 3)).join(", ")} · ${hours}`;
}

/** The schedules in force: the everyday one, then any timed one that's switched on. */
function schedulesInForce(device: DeviceRecord): AlertSchedule[] {
  const inForce = (device.alertSchedules ?? []).filter(({ alertScheduleSettings: s }) => s.isDefaultSchedule || s.isEnabled || s.isActive);
  return inForce.sort((a, b) => Number(b.alertScheduleSettings.isDefaultSchedule) - Number(a.alertScheduleSettings.isDefaultSchedule));
}

function describeDevice(device: DeviceRecord, sentAt: number | null): DeviceSettings {
  const schedules = schedulesInForce(device);
  /** Older apps call the urgent low "fixedLow". */
  const find = (schedule: AlertSchedule, name: AlertName) => schedule.alertSettings?.find((s) => s.alertName === name || (name === "urgentLow" && s.alertName === "fixedLow"));
  const now = schedules.find((s) => s.alertScheduleSettings.isActive) ?? schedules[0]!;
  const app = said(device.displayApp) ?? said(device.transmitterGeneration) ?? "";
  const kind = DEVICES[device.displayDevice?.toLowerCase()];
  const product = `Dexcom ${APPS[app.toLowerCase()] ?? app}`.trim();
  return {
    name: kind ? `${product} · ${kind}` : product,
    isG7App: app.toLowerCase() === "g7" && kind !== DEVICES.receiver,
    sentAt,
    glance: SETTINGS.filter(({ name }) => AT_A_GLANCE.includes(name)).map(({ name, label }) => ({ label, value: describeSetting(find(now, name)).value.replace(" mg/dL", "") })),
    schedules: schedules.map(({ alertScheduleSettings: s }) =>
      s.isDefaultSchedule ? { name: "Everyday", when: null } : { name: s.alertScheduleName || "Second schedule", when: describeHours(s) }
    ),
    rows: SETTINGS.filter(({ name }) => schedules.some((s) => find(s, name))).map(({ name, label }) => ({ label, values: schedules.map((s) => describeSetting(find(s, name))) })),
    settings: SETTINGS.flatMap(({ name }) => schedules.flatMap((s) => find(s, name) ?? [])),
  };
}

/** A device that hasn't sent anything for this long, when another has, is taken to be out of use. */
const OUT_OF_USE_MS = 30 * 86_400_000;

/**
 * The settings of each device in use, latest first. Dexcom lists every device
 * the account has had, so this leaves out old phones, and anything listed again.
 */
export function deviceSettings(records: ReadonlyArray<DeviceRecord>): DeviceSettings[] {
  const latestFirst = records
    .filter((device) => schedulesInForce(device).length > 0)
    .map((device) => ({ device, sentAt: parseUtc(device.lastUploadDate) || 0 }))
    .sort((a, b) => b.sentAt - a.sentAt);
  const seen = new Set<string>();
  return latestFirst.flatMap(({ device, sentAt }) => {
    const settings = describeDevice(device, sentAt || null);
    if (seen.has(settings.name) || latestFirst[0]!.sentAt - sentAt > OUT_OF_USE_MS) return [];
    seen.add(settings.name);
    return [settings];
  });
}
