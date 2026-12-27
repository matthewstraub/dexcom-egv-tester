/**
 * Why a row of alerts or logged events is empty, from the alert settings of the
 * devices in use and the readings in the range. Unexplained, an empty High row
 * looks like a fault: the chart shades everything above the target, but the
 * alert may be set well above that.
 *
 * The settings are the ones last sent, so a change partway through the range
 * doesn't show. That's why it says no alert is on record, not that none sounded,
 * and just that there were none wherever the readings leave room for doubt.
 */
import type { AlertName, AlertSetting } from "../../../shared/dexcomActivity";
import type { AlertKind, LaneRow } from "./activity";
import type { DeviceSettings } from "./alertSettings";
import { formatDuration, READING_INTERVAL_MS, usableReadings, type GlucoseRecord, type Reading as TimedValue } from "./glucoseStats";

/** The same explanation at different lengths, longest first. */
type Reason = string[];

export interface WhyEmpty {
  /** For each row of the lane. */
  rows: Record<LaneRow, Reason>;
  /** For each alert in the counts. Missing where there's no telling. */
  kinds: Partial<Record<AlertKind, Reason>>;
}

type Reading = TimedValue & { isLive: boolean };

const OFF: Reason = ["Alert is off"];
const isOff = (settings: AlertSetting[]) => settings.length > 0 && settings.every((s) => !s.enabled);
/** How many minutes a reading has to stay past the limit before the alert sounds. */
const waitOf = (setting: AlertSetting) => Number(setting.delay) || 0;

/** Readings further apart than this don't show what happened in between. */
const GAP_MS = 15 * 60_000;
/** Dexcom has an alert for a reading this old, but live readings keep coming on a page that hasn't fetched since. */
const DUE_MS = 90 * 60_000;

/** The longest time that readings stayed past a limit, in ms. Each stands for the 5 minutes until the next. */
function longestStretch(readings: Reading[], isPast: (reading: Reading) => boolean): number {
  let longest = 0;
  let from: number | null = null;
  let last = 0;
  for (const reading of readings) {
    if (!isPast(reading)) from = null;
    else {
      if (from === null || reading.time - last > GAP_MS) from = reading.time;
      longest = Math.max(longest, reading.time - from + READING_INTERVAL_MS);
    }
    last = reading.time;
  }
  return longest;
}

/** Why there's no alert for low or high glucose, or null when there's no telling. `readings` are oldest first. */
function limitReason(side: "above" | "below", settings: AlertSetting[], readings: Reading[]): Reason | null {
  if (isOff(settings)) return OFF;
  const on = settings.filter((s) => s.enabled);
  if (!on.length || !readings.length || on.some((s) => typeof s.value !== "number" || s.unit !== "mg/dL")) return null;

  // With a schedule or a second device there can be several limits. This is the one reached first.
  const limits = on.map((s) => s.value!);
  const limit = side === "above" ? Math.min(...limits) : Math.max(...limits);
  const isPast = ({ value }: Reading) => (side === "above" ? value > limit : value < limit);
  if (!readings.some(isPast)) {
    const furthest = readings.reduce((far, { value }) => (side === "above" ? Math.max(far, value) : Math.min(far, value)), readings[0]!.value);
    return [`Alert set at ${limit}, ${side === "above" ? "highest" : "lowest"} was ${furthest}`, `Never ${side} ${limit}`];
  }
  // Which applied when isn't worked out, so where they differ there's no telling.
  const wait = waitOf(on[0]!);
  if (settings.some((s) => !s.enabled || s.value !== limit || waitOf(s) !== wait)) return null;

  // Anything under way when the range began had its alert before then, if it had one.
  const start = readings.findIndex((r) => !isPast(r));
  const since = start < 0 ? [] : readings.slice(start);
  const lasted = (some: Reading[]) => longestStretch(some, isPast) >= Math.max(READING_INTERVAL_MS, wait * 60_000);
  if (lasted(since.filter((r) => !r.isLive))) return [`Went ${side} ${limit}, no alert on record`, `Passed ${limit}, none recorded`];
  const isDue = ({ time }: Reading) => readings.at(-1)!.time - time >= DUE_MS;
  if (lasted(since.filter(isDue))) return ["None yet: fetch again to check", "None yet"];
  if (lasted(since)) return ["None yet: alerts run an hour behind", "None yet"];

  // At either end of the range, or beside a gap, it may have lasted longer than the readings show.
  const isCutOff = ({ time }: Reading, i: number) => [readings[i - 1], readings[i + 1]].some((next) => !next || Math.abs(next.time - time) > GAP_MS);
  if (readings.some((r, i) => isPast(r) && isCutOff(r, i))) return null;
  const length = formatDuration(wait * 60_000);
  return [`Alert waits for ${length} ${side} ${limit}, none lasted that long`, `Never ${side} ${limit} for ${length}`];
}

const OTHERS: ReadonlyArray<{ kind: AlertKind; label: string; names: AlertName[] }> = [
  { kind: "rise", label: "rising fast", names: ["rise"] },
  { kind: "fall", label: "falling fast", names: ["fall"] },
  { kind: "signalLoss", label: "signal loss", names: ["outOfRange", "noReadings"] },
];
const inWords = new Intl.ListFormat("en");
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function whyEmpty(devices: ReadonlyArray<DeviceSettings>, records: ReadonlyArray<GlucoseRecord & { source?: string }>): WhyEmpty {
  const settings = devices.flatMap((d) => d.settings);
  const find = (...names: AlertName[]) => settings.filter((s) => names.includes(s.alertName));
  const read = (isLive: boolean) => usableReadings(records.filter((r) => (r.source === "share") === isLive)).map((r) => ({ ...r, isLive }));
  const readings = [...read(false), ...read(true)].sort((a, b) => a.time - b.time);

  const urgent = limitReason("below", find("urgentLow", "fixedLow"), readings);
  const low = limitReason("below", find("low"), readings);
  const high = limitReason("above", find("high"), readings);
  const isOn = (name: AlertName) => find(name).length > 0 && find(name).every((s) => s.enabled);
  const off = OTHERS.filter(({ names }) => isOff(find(...names)));
  const offInWords = capital(inWords.format(off.map((o) => o.label)));

  return {
    rows: {
      // An urgent low can still sound while the low alert is off.
      low: low !== OFF ? low ?? ["No low alerts"]
        : urgent && urgent !== OFF ? [`Low alert is off, urgent low is on. ${urgent[0]}`, ...urgent]
        : ["Low alert is off"],
      high: high ?? ["No high alerts"],
      other: off.length === OTHERS.length ? [`${offInWords} are off`, "These alerts are off"]
        : off.length ? [`None. ${offInWords} ${off.length > 1 ? "are" : "is"} off`, "None, some are off"]
        : OTHERS.every(({ names }) => names.some(isOn)) ? ["No alerts for fast changes or signal loss", "None"]
        : ["No other alerts"],
      logged: [devices.some((d) => d.isG7App) ? "No insulin or fingersticks logged" : "Nothing logged in the Dexcom app", "Nothing logged"],
    },
    kinds: {
      urgentLow: urgent ?? undefined,
      urgentLowSoon: isOff(find("urgentLowSoon")) ? OFF : undefined,
      low: low ?? undefined,
      high: high ?? undefined,
      ...Object.fromEntries(off.map(({ kind }) => [kind, OFF])),
    },
  };
}
