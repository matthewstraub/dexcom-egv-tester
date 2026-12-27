/**
 * Dexcom's alerts and the events logged in its app, turned into marks that the
 * timeline's lane, its tooltips and the Alerts view all draw from.
 */
import type { TimezoneMode } from "../../../shared/const";
import type { AlertName, AlertRecord, EventRecord, RecordList } from "../../../shared/dexcomActivity";
import { quantile, wallClock } from "./dayProfile";
import { parseUtc } from "./glucose";
import { formatDuration, usableReadings, type GlucoseRecord } from "./glucoseStats";
import { formatTimeOfDay } from "./timezone";
import type { WhyEmpty } from "./whyEmpty";

/** The rows of the lane, from the top. */
export type LaneRow = "low" | "high" | "other" | "logged";
export const LANE_ROWS: ReadonlyArray<{ row: LaneRow; label: string }> = [
  { row: "low", label: "Low" },
  { row: "high", label: "High" },
  { row: "other", label: "Other" },
  { row: "logged", label: "Logged" },
];

export type AlertKind = "urgentLow" | "urgentLowSoon" | "low" | "high" | "rise" | "fall" | "signalLoss" | "otherAlert";
export type EventKind = "fastInsulin" | "longInsulin" | "insulin" | "carbs" | "exercise" | "fingerstick" | "health" | "note";
export type MarkKind = AlertKind | EventKind;

/** Every kind with its name and row, in the order they're listed. */
export const ALERT_KINDS: ReadonlyArray<{ kind: AlertKind; label: string; row: LaneRow }> = [
  { kind: "urgentLow", label: "Urgent low", row: "low" },
  { kind: "urgentLowSoon", label: "Urgent low soon", row: "low" },
  { kind: "low", label: "Low", row: "low" },
  { kind: "high", label: "High", row: "high" },
  { kind: "rise", label: "Rising fast", row: "other" },
  { kind: "fall", label: "Falling fast", row: "other" },
  { kind: "signalLoss", label: "Signal loss", row: "other" },
  { kind: "otherAlert", label: "Other alert", row: "other" },
];
export const EVENT_KINDS: ReadonlyArray<{ kind: EventKind; label: string; short?: string; row: LaneRow }> = [
  { kind: "fastInsulin", label: "Fast-acting insulin", short: "Fast insulin", row: "logged" },
  { kind: "longInsulin", label: "Long-acting insulin", short: "Long insulin", row: "logged" },
  { kind: "insulin", label: "Insulin", row: "logged" }, // when it doesn't say which
  { kind: "carbs", label: "Carbs", row: "logged" },
  { kind: "exercise", label: "Exercise", row: "logged" },
  { kind: "fingerstick", label: "Fingerstick", row: "logged" },
  { kind: "health", label: "Health", row: "logged" },
  { kind: "note", label: "Note", row: "logged" },
];
const KINDS = new Map([...ALERT_KINDS, ...EVENT_KINDS].map((k) => [k.kind as MarkKind, k]));

/** One alert, however many times it sounded, or one logged event. */
export interface Mark {
  id: string;
  kind: MarkKind;
  row: LaneRow;
  label: string;
  /** When the alert first sounded, or the time the event was logged for. */
  time: number;
  /** When the alert cleared. Null if Dexcom didn't say, and for events. */
  end: number | null;
  /** When the alert was acknowledged on the phone or receiver. */
  acknowledged: number | null;
  /** What was logged, such as "45 g". */
  amount: string | null;
  /** The number in it, for averaging. */
  value: number | null;
}

/** Everything the lane and the Alerts view need for one window. */
export interface Activity {
  /** Alerts and logged events together, oldest first. */
  marks: ReadonlyArray<Mark>;
  /** Why the alerts aren't here, when they're loading or couldn't be loaded. Then "none" would be wrong. */
  alertsNote?: string;
  /** The same for the logged events. */
  eventsNote?: string;
  glucoseAt: (time: number) => number | null;
  /** What to say where there are none. */
  why: WhyEmpty;
}

/**
 * Turn a response into what the page shows. Null if there isn't one, or if it
 * isn't shaped as Dexcom describes: the page has to carry on without these.
 */
export function readRecords<T, R>(response: RecordList<T> | undefined, read: (records: T[]) => R): R | null {
  try {
    return response ? read(response.records) : null;
  } catch (err) {
    console.error("[Dexcom] Unexpected response", err);
    return null;
  }
}

/** What a field says, or null for the words Dexcom uses when it has nothing to say. */
export const said = (text: string | null | undefined) => (text && !/^(unknown|none)$/i.test(text) ? text : null);

/** Records with the time each is for, oldest first, without any whose time can't be read. */
function inOrder<T extends { systemTime: string }>(records: ReadonlyArray<T>) {
  return records
    .map((r) => ({ ...r, time: parseUtc(r.systemTime) }))
    .filter((r) => Number.isFinite(r.time))
    .sort((a, b) => a.time - b.time);
}

const ALERT_KIND_OF: Record<AlertName, AlertKind> = {
  urgentLow: "urgentLow",
  fixedLow: "urgentLow", // the older apps' name for it
  urgentLowSoon: "urgentLowSoon",
  low: "low",
  high: "high",
  rise: "rise",
  fall: "fall",
  outOfRange: "signalLoss",
  noReadings: "signalLoss",
  unknown: "otherAlert",
};

/**
 * Reports of an alert that are further apart than this belong to different
 * alerts. Longer than the 4 hours an alert can be set to wait before repeating,
 * since nothing is reported in between.
 */
const SAME_ALERT_MS = 5 * 3_600_000;
/** An alert acknowledged this soon after clearing isn't a new one. */
const LATE_ACKNOWLEDGEMENT_MS = 15 * 60_000;

/**
 * Group Dexcom's reports into alerts. One alert is reported when it sounds,
 * again when it's acknowledged or repeats, and once more when it clears. They're
 * matched by Dexcom's name, not by kind: two that are shown alike, such as the
 * two kinds of signal loss, can overlap, and clearing one doesn't end the other.
 */
export function alertMarks(records: ReadonlyArray<AlertRecord>): Mark[] {
  const marks: Mark[] = [];
  const open = new Map<string, { mark: Mark; last: number }>();
  const cleared = new Map<string, { mark: Mark; at: number }>();
  for (const { recordId, alertName, alertState, time } of inOrder(records)) {
    const kind = ALERT_KIND_OF[alertName] ?? "otherAlert";
    const name = alertName === "fixedLow" ? "urgentLow" : alertName;
    let current = open.get(name);
    if (alertState === "inactive") {
      if (current) {
        current.mark.end = time;
        cleared.set(name, { mark: current.mark, at: time });
      }
      open.delete(name);
      continue;
    }
    const before = cleared.get(name);
    if (!current && alertState === "activeSnoozed" && before && time - before.at <= LATE_ACKNOWLEDGEMENT_MS) {
      before.mark.acknowledged ??= time;
      continue;
    }
    if (!current || time - current.last > SAME_ALERT_MS) {
      const { label, row } = KINDS.get(kind)!;
      current = { mark: { id: recordId, kind, row, label, time, end: null, acknowledged: null, amount: null, value: null }, last: time };
      open.set(name, current);
      marks.push(current.mark);
    }
    current.last = time;
    if (alertState === "activeSnoozed") current.mark.acknowledged ??= time;
  }
  return marks;
}

const HEALTH_LABELS: Record<string, string> = {
  illness: "Illness", stress: "Stress", highSymptoms: "High symptoms", lowSymptoms: "Low symptoms", cycle: "Cycle", alcohol: "Alcohol",
};

/** In the order they replace each other. */
const EVENT_STATUSES = ["created", "updated", "deleted"];

/**
 * The events that weren't deleted, oldest first. An edited one counts once: the
 * docs don't say whether Dexcom sends the earlier version along with it.
 */
export function eventMarks(records: ReadonlyArray<EventRecord>): Mark[] {
  const latest = new Map<string, EventRecord>();
  records.forEach((r, i) => {
    const id = r.recordId ?? `no id ${i}`;
    const before = latest.get(id);
    if (!before || EVENT_STATUSES.indexOf(r.eventStatus) > EVENT_STATUSES.indexOf(before.eventStatus)) latest.set(id, { ...r, recordId: id });
  });
  return inOrder(Array.from(latest.values()))
    .filter((r) => r.eventStatus !== "deleted" && said(r.eventType))
    .map((r) => {
      const number = r.value ? Number(r.value) : NaN;
      const value = Number.isFinite(number) ? number : null;
      const subType = said(r.eventSubType);
      const mark = (kind: EventKind, unit: string | null, label = KINDS.get(kind)!.label): Mark => ({
        id: r.recordId, kind, row: "logged", label, time: r.time, end: null, acknowledged: null,
        amount: unit === null || !r.value ? null : value === null ? String(r.value) : `${value} ${unit}`, value: unit === null ? null : value,
      });
      switch (r.eventType) {
        case "insulin": return mark(subType === "fastActing" ? "fastInsulin" : subType === "longActing" ? "longInsulin" : "insulin", value === 1 ? "unit" : "units");
        case "carbs": return mark("carbs", "g");
        case "exercise": return mark("exercise", "min", subType ? `Exercise, ${subType}` : undefined);
        case "bloodGlucose": return mark("fingerstick", said(r.unit) ?? "mg/dL");
        case "health": return mark("health", null, HEALTH_LABELS[subType ?? ""]);
        default: return mark("note", null, r.value ? `Note: ${r.value}` : undefined);
      }
    });
}

/** "2:14 AM", or "14:14" in UTC mode. */
export const clockTime = (time: number, timezone: TimezoneMode) => formatTimeOfDay(wallClock(time, timezone).minute, timezone);

/** "2:14 – 2:50 AM", or just the start when Dexcom didn't say when it cleared. */
export function alertHours(mark: Mark, timezone: TimezoneMode): string {
  const start = clockTime(mark.time, timezone);
  if (mark.end === null) return start;
  const end = clockTime(mark.end, timezone);
  const half = /\s?[AP]M$/i;
  return `${start.match(half)?.[0] === end.match(half)?.[0] ? start.replace(half, "") : start} – ${end}`;
}

/** How soon someone acknowledged the alert, if they did. */
export const acknowledgedAfter = (mark: Mark) => (mark.acknowledged === null ? null : `acknowledged after ${formatDuration(mark.acknowledged - mark.time)}`);

/** How long the alert lasted, if Dexcom said when it cleared. */
export const alertLength = (mark: Mark) => (mark.end === null ? null : formatDuration(mark.end - mark.time));

export interface MarkCount {
  kind: MarkKind;
  row: LaneRow;
  label: string;
  /** Its name where there's little room. */
  short: string;
  count: number;
  /** Minutes after midnight of each one. */
  times: number[];
  /** The middle one's length for alerts, or its amount for events. */
  typical: string | null;
}

/** How many of each kind, when in the day, and how long or how much is typical. */
export function countMarks(marks: ReadonlyArray<Mark>, kinds: ReadonlyArray<{ kind: MarkKind; label: string; short?: string; row: LaneRow }>, timezone: TimezoneMode): MarkCount[] {
  const median = (values: number[]) => quantile([...values].sort((a, b) => a - b), 0.5);
  return kinds.map(({ kind, label, short = label, row }) => {
    const mine = marks.filter((m) => m.kind === kind);
    const lengths = mine.flatMap((m) => (m.end === null ? [] : [m.end - m.time]));
    const amounts = mine.flatMap((m) => (m.value === null ? [] : [m.value]));
    const unit = mine.find((m) => m.amount)?.amount?.split(" ").slice(1).join(" ").replace(/^unit$/, "units");
    const places = unit === "units" ? 1 : 0; // doses come in halves
    return {
      kind, label, short, row, count: mine.length,
      times: mine.map((m) => wallClock(m.time, timezone).minute),
      typical: lengths.length ? formatDuration(median(lengths)) : amounts.length ? `${Number(median(amounts).toFixed(places))} ${unit}` : null,
    };
  });
}

/** Looks up the reading at a time, among records in any order: Dexcom sends the newest first. */
export function glucoseLookup(records: ReadonlyArray<GlucoseRecord>): (time: number) => number | null {
  const readings = usableReadings(records).sort((a, b) => a.time - b.time);
  return (time) => glucoseNear(readings, time);
}

/** The nearest reading, unless there was none for 10 minutes either side. `readings` are oldest first. */
function glucoseNear(readings: ReadonlyArray<{ time: number; value: number }>, time: number): number | null {
  let lo = 0;
  let hi = readings.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (readings[mid]!.time < time) lo = mid + 1;
    else hi = mid;
  }
  const [before, after] = [readings[lo - 1], readings[lo]];
  const nearest = !before ? after : !after || time - before.time <= after.time - time ? before : after;
  return nearest && Math.abs(nearest.time - time) <= 10 * 60_000 ? nearest.value : null;
}

/** Marks this close to the one pointed at are shown with it: the meal before a high, say. */
const TOGETHER_MS = 30 * 60_000;

/**
 * What a pointer at `at` in the lane is on: the nearest mark in its row, or in
 * any row if that one has none within `reach`. It comes first, followed by
 * whatever happened around the same time. `x` places a time along the lane.
 */
export function pickMarks(marks: ReadonlyArray<Mark>, x: (time: number) => number, at: number, row: LaneRow | undefined, reach: number): Mark[] {
  const away = (m: Mark) => Math.max(x(m.time) - at, at - x(m.end ?? m.time), 0);
  const near = marks.filter((m) => away(m) <= reach);
  const inRow = near.filter((m) => m.row === row);
  const [picked] = (inRow.length ? inRow : near).sort((a, b) => away(a) - away(b) || Math.abs(x(a.time) - at) - Math.abs(x(b.time) - at));
  return picked ? [picked, ...marks.filter((m) => m !== picked && Math.abs(m.time - picked.time) <= TOGETHER_MS)] : [];
}

/** Where to draw icons `size` wide so they don't overlap, or null if any would end up more than its own width out of place. */
export function placeIcons(centres: readonly number[], size: number, right: number): number[] | null {
  const placed: number[] = [];
  for (const centre of centres) placed.push(Math.max(centre, (placed.at(-1) ?? -Infinity) + size + 1));
  // Back from the right edge, if they were pushed past it.
  for (let i = placed.length - 1, limit = right - size / 2; i >= 0 && placed[i]! > limit; i--, limit -= size + 1) placed[i] = limit;
  return placed.every((x, i) => Math.abs(x - centres[i]!) <= size) ? placed : null;
}
