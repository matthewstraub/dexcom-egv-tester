// Days and hours are the ones on this clock, which has two clock changes a year.
process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import { TARGETS_DEFAULT, type GlucoseTargets, type TimezoneMode } from "../../../shared/const";
import { comparePeriods, type Change, type Comparison, type Period } from "./compare";
import { clockAhead, describeComparison, periodNames } from "./compareWords";
import { summarizeGlucose } from "./glucoseStats";

const MINUTE = 60_000;
const DAY = 86_400_000;
const NIGHT: GlucoseTargets = { day: { low: 80, high: 180 }, night: { low: 90, high: 150, from: 22, to: 6, timeZone: "America/Los_Angeles" } };
const every = (n: number, from = 0) => Array.from({ length: n }, (_, i) => from + i);

/** Glucose at one value from one hour to another, on these days of the period. The first is 0, and hours past 24 are the next day's. */
interface Stretch { on: number[]; from: number; to: number; value: number | ((day: number) => number) }
interface Side {
  stretches?: Stretch[];
  /** What it is the rest of a day. */
  level?: (day: number) => number;
  /** Days without a reading, from noon to noon. */
  without?: number[];
  /** Whether there are readings in an hour of a day. */
  has?: (day: number, hour: number) => boolean;
}
/** Days that aren't all alike. */
const uneven = (day: number) => 120 + ((day * 7) % 5) * 4;

/** A reading every 5 minutes. */
function period(start: Date, days: number, { stretches = [], level = uneven, without = [], has = () => true }: Side): Period {
  const at = (day: number, hour: number) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + day, 0, hour * 60).getTime();
  const end = start.getTime() + days * DAY;
  const records: Array<{ systemTime: string; value: number }> = [];
  for (let time = start.getTime(); time < end; time += 5 * MINUTE) {
    if (without.includes(Math.floor((time - start.getTime()) / DAY))) continue;
    const day = Math.round((new Date(time).setHours(0, 0, 0, 0) - at(0, 0)) / DAY);
    if (!has(day, new Date(time).getHours())) continue;
    let value = level(day);
    for (const s of stretches) for (const day of s.on) if (time >= at(day, s.from) && time < at(day, s.to)) value = typeof s.value === "number" ? s.value : s.value(day);
    records.push({ systemTime: new Date(time).toISOString(), value });
  }
  // Dexcom sends the newest first, and the page asks for its range in UTC without a zone.
  return { records: records.reverse(), window: { start: start.toISOString().slice(0, 19), end: new Date(end).toISOString().slice(0, 19) } };
}
/** Noon on Monday, 7 September 2026. */
const START = new Date(2026, 8, 7, 12);
function both(days: number, before: Side, now: Side, targets = TARGETS_DEFAULT, start = START) {
  const periods = [period(start, days, before), period(new Date(start.getTime() + days * DAY), days, now)] as const;
  return { before: periods[0], now: periods[1], c: comparePeriods(...periods, targets)! };
}
const evenings = (on: number[], value: Stretch["value"] = 220): Side => ({ stretches: [{ on, from: 19, to: 21, value }] });
const NINE_OF_14 = [0, 1, 3, 4, 6, 8, 9, 11, 12];

describe("comparing two periods", () => {
  it("gives the summary's own numbers for each", () => {
    const { before, now, c } = both(14, { stretches: [{ on: every(14), from: 13, to: 15, value: (day) => 170 + day * 8 }] }, { stretches: [{ on: every(14, 1), from: 2, to: 4, value: (day) => 84 - day * 3 }] });
    const [a, b] = [before, now].map(({ records, window }) => summarizeGlucose(records, window, TARGETS_DEFAULT)!);
    expect([c.before, c.now]).toEqual([a, b]);
    const shares = [["inRange", ["inRange"]], ["low", ["veryLow", "low"]], ["high", ["high", "veryHigh"]]] as const;
    for (const [name, bands] of shares) {
      expect(c[name].before).toBeCloseTo(bands.reduce((sum, band) => sum + a!.bands[band], 0), 10);
      expect(c[name].now).toBeCloseTo(bands.reduce((sum, band) => sum + b!.bands[band], 0), 10);
    }
    expect([c.high.before > 0.05, c.low.now > 0.05]).toEqual([true, true]);
    for (const name of ["mean", "cv"] as const) expect([c[name].before, c[name].now]).toEqual([expect.closeTo(a![name], 8), expect.closeTo(b![name], 8)]);
    expect(c.gmi).toMatchObject({ before: a!.gmi, now: b!.gmi });
    // Two weeks are the least it takes for a GMI.
    expect(both(10, {}, {}).c.gmi).toBeNull();
  });

  it("judges each reading by the target at its time", () => {
    const at = (targets: GlucoseTargets) => both(7, {}, { stretches: [{ on: every(8), from: 1, to: 3, value: 160 }] }, targets).c;
    expect(at(TARGETS_DEFAULT).high.now).toBe(0);
    expect(at(NIGHT).high.now).toBeCloseTo(2 / 24, 5);
    expect(at(NIGHT).times.high).toMatchObject({ from: 60, to: 180, before: { times: 0, days: 7 }, now: { times: 7, days: 7 } });
  });

  it("calls a change clear when chance would seldom do as much", () => {
    const clear = ({ inRange, low, high, mean, cv }: Comparison) => Object.entries({ inRange, low, high, mean, cv }).filter(([, change]) => change.isClear).map(([name]) => name);
    // High for six hours on every day, then never.
    const often: Side = { stretches: [{ on: every(15), from: 14, to: 20, value: 230 }] };
    expect(clear(both(14, often, {}).c)).toEqual(["inRange", "high", "mean", "cv"]);
    expect(clear(both(14, {}, often).c)).toEqual(["inRange", "high", "mean", "cv"]);
    expect(clear(both(7, often, {}).c)).toEqual(["inRange", "high", "mean", "cv"]);
    expect(clear(both(14, often, often).c)).toEqual([]);
    expect(clear(both(14, {}, {}).c)).toEqual([]);
    // On most days, then on fewer: dealt out at random, the days often land like that.
    expect(clear(both(14, { stretches: [{ on: NINE_OF_14, from: 14, to: 20, value: 230 }] }, { stretches: [{ on: [2, 5, 7, 10], from: 14, to: 20, value: 230 }] }).c)).toEqual([]);
  });

  it("goes by days, so one bad day isn't a clear change however bad it is", () => {
    const { c } = both(14, {}, { level: (day) => (day === 6 ? 300 : uneven(day)) });
    expect(c.high.now - c.high.before).toBeCloseTo(1 / 14, 2);
    expect(c.high.isClear || c.inRange.isClear || c.mean.isClear).toBe(false);
  });

  it("gives the same answer every time", () => {
    const again = () => both(14, evenings([0, 2, 3, 5, 6, 8, 9, 10, 12]), evenings([1, 4, 7, 11])).c;
    expect(again()).toEqual(again());
  });

  it("counts readings that are missing at the end of the earlier period, which won't come any more", () => {
    const { c } = both(14, { without: every(5, 9) }, { without: every(5, 9) });
    expect(c.coverage.before).toBeCloseTo((9 / 14) * 100, 0);
    // The later one's may still come, as the summary says.
    expect(c.coverage.now).toBe(c.now.activePct);
    expect(c.coverage.now).toBe(100);
    expect(both(14, {}, {}).c.coverage).toEqual({ before: 100, now: 100 });
  });

  it("has the share in range on each full day", () => {
    const { c } = both(7, evenings([2]), {});
    // From noon to noon, so six days from midnight to midnight.
    expect(c.days.before.map((share) => Math.round(share * 24))).toEqual([24, 22, 24, 24, 24, 24]);
    expect(c.days.now).toEqual(every(6).map(() => 1));
  });

  it("has nothing to say without readings in both", () => {
    const full = period(START, 7, {});
    const empty = { ...full, records: [] };
    expect(comparePeriods(empty, full, TARGETS_DEFAULT)).toBeNull();
    expect(comparePeriods(full, empty, TARGETS_DEFAULT)).toBeNull();
  });
});

describe("the times highs and lows come at", () => {
  const times = (before: Side, now: Side, days = 14, side: "high" | "low" = "high") => {
    const change = both(days, before, now).c.times[side];
    return change && `${change.from / 60}–${change.to / 60}: ${change.before.times} of ${change.before.days} > ${change.now.times} of ${change.now.days}`;
  };

  it("are counted at the same hours in both periods", () => {
    expect(times(evenings(every(12)), evenings([1, 5, 9]))).toBe("19–21: 12 of 14 > 3 of 14");
    expect(times(evenings([1, 5, 9]), evenings(every(12)))).toBe("19–21: 3 of 14 > 12 of 14");
    // Only one of the periods has the pattern.
    expect(times({}, evenings(every(8)))).toBe("19–21: 0 of 14 > 8 of 14");
    expect(times(evenings(every(8)), {})).toBe("19–21: 8 of 14 > 0 of 14");
    const nights = (on: number[]): Side => ({ stretches: [{ on, from: 26, to: 27, value: 60 }] });
    expect(times(nights([2]), nights(every(11)), 14, "low")).toBe("2–3: 1 of 14 > 11 of 14");
    expect(times({ stretches: [{ on: every(13), from: 23, to: 25, value: 220 }] }, {})).toBe("23–25: 13 of 14 > 0 of 14");
  });

  it("only count when it's too many or too few for luck", () => {
    expect(times(evenings(every(11)), evenings([1, 4, 8, 12]))).toBe("19–21: 11 of 14 > 4 of 14");
    expect(times(evenings(every(10)), evenings([1, 4, 8, 12]))).toBeNull();
    expect(times(evenings(every(14)), evenings(every(14)))).toBeNull();
    // Highs say nothing about lows.
    expect(times(evenings(every(12)), evenings([1]), 14, "low")).toBeNull();
  });

  it("leave out days a period only has part of those hours on, high or not", () => {
    // From 11 AM to 1 PM, and both periods start and end at noon.
    const noons = (on: number[]): Side => ({ stretches: [{ on, from: 11, to: 13, value: 220 }] });
    expect(times(noons(every(15)), {})).toBe("11–13: 13 of 13 > 0 of 13");
  });

  it("need five days with enough readings in both", () => {
    expect(times({ ...evenings(every(14)), without: every(9, 5) }, {})).toBe("19–21: 5 of 5 > 0 of 14");
    expect(times({ ...evenings(every(14)), without: every(10, 4) }, {})).toBeNull();
    expect(times({}, { ...evenings(every(14)), without: every(10, 4) })).toBeNull();
    // Whichever of the two has the pattern.
    expect(times({ without: every(9, 5) }, evenings(every(14)))).toBe("19–21: 0 of 5 > 14 of 14");
    expect(times({ without: every(10, 4) }, evenings(every(14)))).toBeNull();
    expect(times(evenings(every(14)), { without: every(10, 4) })).toBeNull();
  });

  it("are the ones that changed the most, when several did", () => {
    const some = (mornings: number, nights: number): Side => ({ stretches: [{ on: every(mornings, 1), from: 7, to: 9, value: 220 }, { on: every(nights), from: 19, to: 21, value: 220 }] });
    expect(times(some(12, 13), some(4, 1))).toBe("19–21: 13 of 14 > 1 of 14");
    expect(times(some(13, 12), some(1, 4))).toBe("7–9: 13 of 14 > 1 of 14");
  });
});

describe("the part of the day that changed the most", () => {
  const part = (before: Side, now: Side, days = 14) => {
    const change = both(days, before, now).c.part;
    return change && `${change.from / 60}–${change.to / 60}: ${Math.round(change.before)} > ${Math.round(change.now)}`;
  };
  /** Level through every day but for one stretch, which varies a little. */
  const flat = (from: number, to: number, value: number, wobble = 3): Side => ({ level: () => 120, stretches: [{ on: every(15), from, to, value: (day) => value + ((day * 5) % 3 - 1) * wobble }] });

  it("is found even where both periods are in range", () => {
    expect(part({ level: () => 120 }, flat(1, 4, 150))).toBe("1–4: 120 > 150");
    expect(part(flat(1, 4, 150), { level: () => 120 })).toBe("1–4: 150 > 120");
    expect(part({ level: () => 120 }, flat(22.5, 26, 100))).toBe("22.5–26: 120 > 100");
    // With the average over the rest of the day.
    expect(both(14, { level: () => 118 }, flat(1, 4, 150)).c.part!.rest).toEqual({ before: 118, now: 120 });
  });

  it("is as wide as the change is at least half as big", () => {
    // Up in steps to 40 more at 7 to 8 PM, and down again.
    const steps: Side = { level: () => 120, stretches: [[17, 23, 126], [18, 22, 141], [19, 20, 160]].map(([from, to, value]) => ({ on: every(15), from: from!, to: to!, value: (day) => value! + (day % 3) })) };
    expect(part({ level: () => 120 }, steps)).toBe("18–22: 120 > 147");
  });

  it("is the widest gap of those that are clear, not the surest one", () => {
    const now: Side = { level: () => 120, stretches: [{ on: every(15), from: 2, to: 5, value: 135 }, { on: every(15), from: 18, to: 21, value: (day) => 165 + ((day * 5) % 7 - 3) * 6 }] };
    expect(part({ level: () => 120 }, now)).toBe("18–21: 120 > 165");
    // Unless the wide one could be chance: here it's two evenings.
    const odd: Side = { level: () => 120, stretches: [now.stretches![0]!, { on: [3, 8], from: 18, to: 21, value: 320 }] };
    expect(part({ level: () => 120 }, odd)).toBe("2–5: 120 > 135");
  });

  it("isn't there when nothing clearly changed", () => {
    expect(part({}, {})).toBeNull();
    expect(part({ level: () => 120 }, { level: () => 120 })).toBeNull();
    expect(part({}, { stretches: [{ on: [4], from: 8, to: 14, value: 330 }] })).toBeNull();
    // Days as different as these say little about one part of them.
    const wild = (salt: number): Side => ({ level: (day) => 90 + ((day * 37 + salt) % 17) * 9 });
    expect(part(wild(1), wild(6))).toBeNull();
  });

  it("has to be more than days that vary would give by luck", () => {
    const vary = (salt: number, rise: number): Side => {
      const level = (day: number) => 110 + ((day * 7 + salt) % 11) * 4;
      return { level, stretches: [{ on: every(15), from: 18, to: 21, value: (day) => level(day) + rise }] };
    };
    // Of 1,000 shuffles, 7 get as far as the first and 37 as far as the second.
    expect(part(vary(0, 0), vary(3, 16))).toBe("18–21: 129 > 147");
    expect(part(vary(0, 0), vary(3, 12))).toBeNull();
  });

  it("needs five days with enough readings in both", () => {
    expect(part({ level: () => 120, without: every(9, 5) }, flat(1, 4, 150))).toBe("1–4: 120 > 150");
    expect(part({ level: () => 120, without: every(10, 4) }, flat(1, 4, 150))).toBeNull();
    // A day that only has the first hour of them doesn't count either.
    const patchy = (days: number): Side => ({ level: () => 120, has: (day, hour) => day > days || hour === 1 });
    expect(part(patchy(9), flat(1, 4, 150))).toBe("1–4: 120 > 150");
    expect(part(patchy(10), flat(1, 4, 150))).toBeNull();
  });

  it("reads on past midnight, into the next day", () => {
    // One period only has the hour before midnight on some days, and the hour after it on the days that follow.
    const around = (first: number[]): Side => ({ level: () => 120, has: (day, hour) => (hour === 23 && first.includes(day)) || (hour === 0 && first.includes(day - 1)) });
    const later: Side = { level: () => 120, stretches: [{ on: every(15), from: 23, to: 24, value: 150 }, { on: every(15), from: 24, to: 25, value: 140 }] };
    expect(part(around([1, 3, 5, 7, 9]), later)).toBe("23–25: 120 > 145");
    expect(part(around([1, 3, 5, 7]), later)).toBeNull();
  });

  it("keeps to the clock when it changes", () => {
    // Two weeks either side of Sunday, 1 November, when 1 to 2 AM comes twice.
    const start = new Date(2026, 9, 19, 12);
    const { c } = both(14, { level: () => 120 }, flat(1, 4, 150), TARGETS_DEFAULT, start);
    expect(c.part).toMatchObject({ from: 60, to: 240 });
    expect(both(14, evenings(every(13)), evenings([3]), TARGETS_DEFAULT, start).c.times.high).toMatchObject({ from: 19 * 60, to: 21 * 60, before: { times: 13, days: 14 }, now: { times: 1, days: 14 } });
  });
});

describe("the comparison in words", () => {
  const change = (before: number, now: number, isClear = true): Change => ({ before, now, isClear });
  const same: Comparison = {
    before: {} as Comparison["before"], now: {} as Comparison["now"],
    inRange: change(0.7, 0.7, false), low: change(0.03, 0.03, false), high: change(0.27, 0.27, false),
    mean: change(150, 150, false), cv: change(30, 30, false), gmi: null,
    coverage: { before: 100, now: 99.7 }, times: { low: null, high: null }, part: null,
    days: { before: [0.6, 0.8], now: [0.45, 0.91] },
  };
  /** An afternoon in summer, seven hours behind UTC. */
  const NEWEST = new Date(2026, 8, 28, 13).getTime();
  const words = (some: Partial<Comparison>, timezone: TimezoneMode = "local") => describeComparison({ ...same, ...some }, timezone, NEWEST, { before: "Aug 31–Sep 14", now: "Sep 14–28" });
  const say = (some: Partial<Comparison>, timezone?: TimezoneMode) => {
    const { headline, details } = words(some, timezone);
    return `${headline}. ${details.join(" ")}`;
  };
  const EITHER = "Highs, lows and times of day didn't clearly change either.";
  const fewerHighs = { from: 19 * 60, to: 21.5 * 60, before: { times: 12, days: 14 }, now: { times: 4, days: 14 } };
  const moreLows = { from: 60, to: 240, before: { times: 1, days: 14 }, now: { times: 9, days: 13 } };

  it("say when it's about the same", () => {
    expect(say({})).toBe(`About the same: in range 70% of the time, as before. ${EITHER}`);
    expect(say({ inRange: change(0.66, 0.7, false) })).toBe(`About the same: in range 70% of the time, 66% before. ${EITHER}`);
    // Too little to matter, even where it's no accident.
    expect(say({ inRange: change(0.69, 0.7) })).toMatch(/^About the same: in range 70% of the time, 69% before\./);
  });

  it("say how much more or less time it was in range when that's clear", () => {
    expect(say({ inRange: change(0.62, 0.71) })).toBe("In range more of the time: 71%, up from 62%. That's 2h 10m more a day. Neither highs nor lows clearly changed on their own.");
    expect(say({ inRange: change(0.71, 0.62) })).toBe("In range less of the time: 62%, down from 71%. That's 2h 10m less a day. Neither highs nor lows clearly changed on their own.");
    expect(say({ inRange: change(0.7, 0.72) })).toMatch(/^In range more of the time: 72%, up from 70%\. That's 29 min more a day\./);
  });

  it("say when it could be chance, and how different single days are", () => {
    expect(say({ inRange: change(0.65, 0.7, false) })).toBe(`In range 70% of the time, 65% before: it could be chance. Single days went from 45% to 91%, so 5 points can come from a few good or bad days. ${EITHER}`);
    expect(say({ inRange: change(0.65, 0.7, false), days: { before: [], now: [] } })).toBe(`In range 70% of the time, 65% before: it could be chance. ${EITHER}`);
  });

  it("say how much of the time it's high or low, and how many days that's on, if that clearly changed", () => {
    expect(say({ inRange: change(0.65, 0.71, false), high: change(0.33, 0.26) })).toBe("In range 71% of the time, 65% before. Highs fell from 33% to 26% of the time. Lows didn't clearly change.");
    expect(say({ low: change(0.03, 0.07) })).toMatch(/ Lows rose from 3% to 7% of the time\. Highs didn't clearly change\.$/);
    expect(say({ high: change(0.33, 0.26), times: { high: fewerHighs, low: null } })).toMatch(/ Highs fell from 33% to 26% of the time\. They came on 4 of 14 evenings, 7–9:30 PM, down from 12 of 14\. Lows didn't clearly change\.$/);
    // The days alone can be clear.
    expect(say({ inRange: change(0.65, 0.71, false), times: { high: null, low: moreLows } })).toBe("In range 71% of the time, 65% before. Lows came on 9 of 13 nights, 1–4 AM, up from 1 of 14. Highs didn't clearly change.");
    // One that could be chance isn't mentioned, however big.
    expect(say({ high: change(0.33, 0.2, false), low: change(0.02, 0.06, false) })).toBe(`About the same: in range 70% of the time, as before. ${EITHER}`);
    // A clear change too small to show isn't one to read about.
    expect(say({ low: change(0.004, 0.002) })).not.toContain("Lows fell");
  });

  it("put the bad news last when highs and lows went different ways", () => {
    const ending = (some: Partial<Comparison>) => words(some).details.join(" ");
    expect(ending({ high: change(0.33, 0.2), low: change(0.02, 0.06) })).toBe("Highs fell from 33% to 20% of the time. But lows rose from 2% to 6% of the time.");
    expect(ending({ high: change(0.2, 0.33), low: change(0.06, 0.02) })).toBe("Lows fell from 6% to 2% of the time. But highs rose from 20% to 33% of the time.");
    expect(ending({ high: change(0.33, 0.2), low: change(0.06, 0.02) })).toBe("Highs fell from 33% to 20% of the time. Lows fell from 6% to 2% of the time.");
    expect(ending({ times: { high: fewerHighs, low: moreLows } })).toBe("Highs came on 4 of 14 evenings, 7–9:30 PM, down from 12 of 14. But lows came on 9 of 13 nights, 1–4 AM, up from 1 of 14.");
  });

  it("name the hours that changed the most when highs and lows don't", () => {
    const part = (from: number, to: number) => ({ from: from * 60, to: to * 60, before: 118.4, now: 141.6, rest: { before: 130, now: 131 } });
    const last = (some: Partial<Comparison>) => words(some).details.at(-1);
    expect(last({ part: part(1, 4) })).toBe("The biggest change is at night, 1–4 AM: 142 on average, 118 before.");
    expect(last({ part: part(18, 21) })).toBe("The biggest change is in the evening, 6–9 PM: 142 on average, 118 before.");
    expect(last({ part: part(8, 14) })).toBe("The biggest change is 8 AM–2 PM: 142 on average, 118 before.");
    expect(last({ part: part(18, 21), times: { high: fewerHighs, low: null } })).toBe("Lows didn't clearly change.");
  });

  it("say when the whole day went up or down", () => {
    const part = { from: 480, to: 720, before: 130, now: 160, rest: { before: 140, now: 156 } };
    expect(words({ mean: change(138.6, 157.2), part }).details.at(-1)).toBe("Glucose is higher all day: 157 on average, 139 before.");
    expect(words({ mean: change(157.2, 138.6), part: { ...part, before: 160, now: 130, rest: { before: 156, now: 140 } } }).details.at(-1)).toBe("Glucose is lower all day: 139 on average, 157 before.");
    // Not when the rest of it changed much less, or the average could be chance.
    expect(words({ mean: change(138.6, 157.2), part: { ...part, rest: { before: 140, now: 152 } } }).details.at(-1)).toMatch(/^The biggest change is in the morning/);
    expect(words({ mean: change(138.6, 157.2, false), part }).details.at(-1)).toMatch(/^The biggest change is in the morning/);
  });

  it("warn when many readings are missing", () => {
    expect(words({ coverage: { before: 69.9, now: 100 } }).details.at(-1)).toBe("Only 69% of the readings from Aug 31–Sep 14 are there, so take this with care.");
    expect(words({ coverage: { before: 42, now: 55.5 } }).details.at(-1)).toBe("Only 42% of the readings from Aug 31–Sep 14 and 55% of the readings from Sep 14–28 are there, so take this with care.");
    expect(words({ coverage: { before: 70, now: 70 } }).details.at(-1)).toBe(EITHER);
  });

  it("frame the hours they name, on the clock being shown", () => {
    const frames = (some: Partial<Comparison>, timezone?: TimezoneMode) => words(some, timezone).frames.map(({ kind, label, hours }) => `${kind} | ${label} | ${hours.map((h) => `${h.from / 60}–${h.to / 60}`).join(", ")}`);
    const part = { from: 120, to: 300, before: 100, now: 130, rest: { before: 130, now: 131 } };
    expect(frames({})).toEqual([]);
    expect(frames({ times: { high: fewerHighs, low: moreLows }, part })).toEqual(["high | Fewer highs, 7–9:30 PM | 19–21.5", "low | More lows, 1–4 AM | 1–4"]);
    expect(frames({ part })).toEqual(["average | Changed most, 2–5 AM | 2–5"]);
    // The whole day has nothing to frame.
    expect(frames({ mean: change(130, 150), part: { ...part, rest: { before: 130, now: 149 } } })).toEqual([]);
    // Seven hours later in UTC, and in two pieces where they run past midnight.
    expect(frames({ times: { high: { ...fewerHighs, from: 16 * 60, to: 18 * 60 }, low: moreLows } }, "utc")).toEqual(["high | Fewer highs, 23:00–01:00 UTC | 23–24, 0–1", "low | More lows, 08:00–11:00 UTC | 8–11"]);
    expect(say({ times: { high: fewerHighs, low: null } }, "utc")).toContain("on 4 of 14 evenings, 02:00–04:30 UTC, down");
  });

  it("name a period by its days here, even while the page shows UTC", () => {
    // 6 PM on 30 November is 1 December in UTC.
    const now = { start: "2026-12-15T02:00:00", end: "2026-12-29T02:00:00" };
    expect(periodNames({ start: "2026-12-01T02:00:00", end: "2026-12-15T02:00:00" }, now)).toEqual({ before: "Nov 30–Dec 14", now: "Dec 14–28" });
    // The same dates a year before need the year to tell them apart.
    expect(periodNames({ start: "2025-12-15T02:00:00", end: "2025-12-29T02:00:00" }, now)).toEqual({ before: "Dec 14–28, 2025", now: "Dec 14–28, 2026" });
  });

  it("move both periods to UTC by the same amount, the one at the newest reading", () => {
    expect([clockAhead("local", NEWEST), clockAhead("utc", NEWEST), clockAhead("utc", new Date(2026, 11, 28, 20).getTime())]).toEqual([0, 420, 480]);
  });
});
