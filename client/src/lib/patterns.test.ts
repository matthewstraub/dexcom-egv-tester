// Days and hours are the ones on this clock, which has two clock changes a year.
process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import { TARGETS_DEFAULT, type GlucoseTargets, type TimezoneMode } from "../../../shared/const";
import { findPatterns, surprise } from "./patterns";
import { describePatterns } from "./patternWords";

const MINUTE = 60_000;
const NIGHT: GlucoseTargets = { day: { low: 80, high: 180 }, night: { low: 90, high: 150, from: 22, to: 6, timeZone: "America/Los_Angeles" } };

/** Glucose at one value from one hour to another, on these days of the range. The first is 0, and hours past 24 are the next day's. */
interface Stretch { on: number[]; from: number; to: number; value: number | ((day: number) => number) }
interface Options {
  /** The range starts at noon on Monday, 5 October 2026, unless it's another day or hour. */
  start?: Date;
  end?: Date;
  now?: Date;
  targets?: GlucoseTargets;
  /** Times without a reading, as [day, from, to]. */
  without?: Array<[number, number, number]>;
}
const every = (n: number, from = 0) => Array.from({ length: n }, (_, i) => from + i);

/** A reading every 5 minutes, 120 except in the stretches, and what's found in them. */
function find(days: number, stretches: Stretch[], { start = new Date(2026, 9, 5, 12), end, now, targets = TARGETS_DEFAULT, without = [] }: Options = {}) {
  const at = (day: number, hour: number) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + day, 0, hour * 60).getTime();
  const until = end ?? new Date(start.getFullYear(), start.getMonth(), start.getDate() + days, start.getHours(), start.getMinutes());
  const records: Array<{ systemTime: string; value: number }> = [];
  for (let time = start.getTime(); time < Math.min(until.getTime(), (now ?? until).getTime()); time += 5 * MINUTE) {
    if (without.some(([day, from, to]) => time >= at(day, from) && time < at(day, to))) continue;
    let value = 120;
    for (const s of stretches) for (const day of s.on) if (time >= at(day, s.from) && time < at(day, s.to)) value = typeof s.value === "number" ? s.value : s.value(day);
    records.push({ systemTime: new Date(time).toISOString(), value });
  }
  // Dexcom sends the newest first, and the page asks for its range in UTC without a zone.
  const window = { start: start.toISOString().slice(0, 19), end: until.toISOString().slice(0, 19) };
  return { patterns: findPatterns(records.reverse(), window, targets, (now ?? until).getTime())!, targets };
}
const hours = (patterns: Array<{ from: number; to: number; times: number; days: number }>) => patterns.map((p) => `${p.from / 60}–${p.to / 60}: ${p.times} of ${p.days}`);
/** The tiles' words: lows, highs and the best day. */
function say(days: number, stretches: Stretch[], { timezone = "local", ...options }: Options & { timezone?: TimezoneMode } = {}) {
  const { patterns, targets } = find(days, stretches, options);
  return describePatterns(patterns, targets, timezone).map((f) => ({ ...f, text: f.details.join(" ") })) as [Said, Said, Said];
}
type Said = ReturnType<typeof describePatterns>[number] & { text: string };

const NINE_OF_14 = [0, 1, 3, 4, 6, 8, 9, 11, 12];
/** One on each of these days, never at the same time: spread evenly from midnight to 10 PM. */
const atAnyTime = (on: number[]): Stretch[] => on.map((day, i) => ({ on: [day], from: (13 + i * 13.6) % 22, to: ((13 + i * 13.6) % 22) + 1.5, value: 220 }));

describe("finding patterns", () => {
  it("finds highs that keep coming at the same time, and from when to when they usually last", () => {
    // They start anywhere from 6:30 to 7:30 PM and end two and a half hours later.
    const highs = NINE_OF_14.map((day, i) => ({ on: [day], from: 18.5 + (i % 3) / 2, to: 21 + (i % 3) / 2, value: 220 }));
    expect(hours(find(14, highs).patterns.high.patterns)).toEqual(["19–21.5: 9 of 14"]);
    expect(find(14, highs).patterns.low.patterns).toEqual([]);
    // Short ones an hour or more apart: the hours it takes to catch them all, and no more.
    const lows = [1, 4, 5, 8, 11].map((day, i) => ({ on: [day], from: 1 + i * 0.7, to: 1.5 + i * 0.7, value: 60 }));
    expect(hours(find(14, lows).patterns.low.patterns)).toEqual(["1–4.5: 5 of 14"]);
    // The range starts and ends at noon, so that's where a stretch has one day less to catch them on.
    expect(hours(find(14, [{ on: NINE_OF_14, from: 11, to: 12, value: 220 }]).patterns.high.patterns)).toEqual(["11–12: 8 of 14"]);
    expect(hours(find(14, [{ on: NINE_OF_14.slice(1), from: 12, to: 13, value: 220 }]).patterns.high.patterns)).toEqual(["12–13: 8 of 14"]);
    // One that starts hours before the others doesn't move them.
    expect(hours(find(14, [{ on: NINE_OF_14, from: 19, to: 21, value: 220 }, { on: [6], from: 17, to: 19, value: 220 }]).patterns.high.patterns)).toEqual(["19–21: 9 of 14"]);
  });

  it("doesn't name a time for highs that come at any hour", () => {
    const { high } = find(14, atAnyTime(every(14))).patterns;
    expect(high.patterns).toEqual([]);
    expect(high.wholeDays.filter((t) => t.happened)).toHaveLength(14);
  });

  it("needs three days, out of five with readings", () => {
    const highs = (on: number[]) => [{ on, from: 19, to: 21, value: 220 }];
    expect(hours(find(14, highs([2, 5, 9])).patterns.high.patterns)).toEqual(["19–21: 3 of 14"]);
    expect(find(14, highs([2, 5])).patterns.high.patterns).toEqual([]);
    const gone = (n: number) => every(n, 14 - n).map((day): [number, number, number] => [day, 0, 24]);
    expect(hours(find(14, highs(every(5)), { without: gone(9) }).patterns.high.patterns)).toEqual(["19–21: 5 of 5"]);
    expect(find(14, highs(every(4)), { without: gone(10) }).patterns.high.patterns).toEqual([]);
  });

  it("asks less of lows than of highs, since they matter more", () => {
    // Three at about 3 AM, and four at other times.
    const some = (value: number) => [{ on: [2, 5, 8], from: 3, to: 4, value }, ...[1, 3, 6, 9].map((day, i) => ({ on: [day], from: 7 + i * 4, to: 8 + i * 4, value }))];
    expect(hours(find(14, some(60)).patterns.low.patterns)).toEqual(["3–4: 3 of 14"]);
    expect(find(14, some(220)).patterns.high.patterns).toEqual([]);
  });

  it("only counts what lasts 15 minutes, where a return of 15 minutes ends it", () => {
    const daily = (...minutes: Array<[number, number]>) => find(14, minutes.map(([from, to]) => ({ on: every(14), from: 20 + from / 60, to: 20 + to / 60, value: 220 }))).patterns.high;
    expect(daily([0, 10]).patterns).toEqual([]);
    expect(daily([0, 10]).wholeDays.some((t) => t.happened)).toBe(false);
    expect(daily([0, 15]).patterns).toHaveLength(1);
    expect(daily([0, 10], [20, 30]).patterns).toHaveLength(1);
    expect(daily([0, 10], [25, 35]).patterns).toEqual([]);
  });

  it("finds a second pattern once the first is explained", () => {
    const dinner = { on: [0, 1, 2, 3, 5, 6, 8, 9, 10, 12, 13], from: 19, to: 21, value: 220 };
    const breakfast = { on: [1, 3, 4, 6, 7, 9, 11, 13], from: 8, to: 9.5, value: 220 };
    expect(hours(find(14, [dinner, breakfast]).patterns.high.patterns)).toEqual(["19–21: 11 of 14", "8–9.5: 8 of 14"]);
    // With one every evening, 6 lunches are few beside them, but they're all of what's left.
    expect(hours(find(14, [{ ...dinner, on: every(14) }, { on: [1, 4, 6, 7, 10, 12], from: 13, to: 14, value: 220 }]).patterns.high.patterns)).toEqual(["19–21: 14 of 14", "13–14: 6 of 14"]);
    // Within 2 hours of the first, it's only that one coming late or early.
    const late = (from: number) => hours(find(14, [dinner, { on: [2, 5, 9], from, to: from + 1, value: 220 }]).patterns.high.patterns).slice(1);
    expect([21.5, 22.5, 23, 16.5, 16].map(late)).toEqual([[], [], ["23–24: 3 of 14"], [], ["16–17: 3 of 14"]]);
    // Midnight is no gap: 1 AM is 2 hours after 11 PM.
    const evening = { on: every(12), from: 21, to: 23, value: 220 };
    const after = (from: number) => hours(find(14, [evening, { on: every(5, 1), from: 24 + from, to: 25 + from, value: 220 }]).patterns.high.patterns).slice(1);
    expect([0.5, 1].map(after)).toEqual([[], ["1–2: 5 of 14"]]);
  });

  it("follows hours past midnight, which belong to the day they start on", () => {
    const { patterns } = find(14, [{ on: [1, 2, 4, 5, 7, 8, 10, 12], from: 23, to: 25.5, value: 60 }]);
    expect(hours(patterns.low.patterns)).toEqual(["23–25.5: 8 of 14"]);
    const [first] = patterns.low.patterns[0]!.turns.filter((t) => t.happened);
    expect(first!.day).toBe(new Date(2026, 9, 6).getTime());
    expect(new Date(first!.to)).toEqual(new Date(2026, 9, 7, 1, 30));
  });

  it("doesn't count a day with too few readings, unless it happened anyway", () => {
    const highs = [{ on: every(10), from: 19, to: 21, value: 220 }];
    // Nothing from 7 to 9 PM on two days, and only the first 20 minutes on a third.
    const { turns, times, days } = find(14, highs, { without: [[2, 19, 21], [12, 19, 21], [3, 19 + 1 / 3, 24]] }).patterns.high.patterns[0]!;
    expect([times, days]).toEqual([9, 12]);
    expect(turns.slice(0, 15).map((t) => t.happened)).toEqual([true, true, null, true, true, true, true, true, true, true, false, false, null, false, null]);
  });

  it("goes by the target at the time", () => {
    const highs = [{ on: every(14), from: 1, to: 3, value: 160 }];
    expect(find(14, highs).patterns.high.patterns).toEqual([]);
    expect(hours(find(14, highs, { targets: NIGHT }).patterns.high.patterns)).toEqual(["1–3: 13 of 14"]);
  });

  it("keeps to the clock through both clock changes", () => {
    for (const start of [new Date(2026, 9, 26, 12), new Date(2026, 2, 2, 12)]) {
      const { patterns } = find(14, [{ on: every(14, 1), from: 1, to: 4, value: 60 }], { start });
      expect(hours(patterns.low.patterns)).toEqual(["1–4: 14 of 14"]);
      const lengths = patterns.low.patterns[0]!.turns.map((t) => (t.to - t.from) / (60 * MINUTE));
      expect(new Set(lengths)).toEqual(new Set([3, start.getMonth() === 9 ? 4 : 2]));
    }
    // Of these three, the one with the usual length is on the night of the change, and lasts across it.
    const { patterns } = find(14, [[2, 2.5], [6, 3], [9, 3.5]].map(([day, to]) => ({ on: [day!], from: 0.5, to: to!, value: 60 })), { start: new Date(2026, 9, 26, 12) });
    expect(hours(patterns.low.patterns)).toEqual(["0.5–3: 3 of 14"]);
    // In spring there's no 2 to 3 AM on the night of the change, so that night doesn't count either way.
    const spring = find(14, [{ on: every(14, 1), from: 2, to: 3, value: 60 }], { start: new Date(2026, 2, 2, 12) }).patterns.low.patterns;
    expect(hours(spring)).toEqual(["2–3: 13 of 13"]);
  });

  it("reports how far each one went, even where that's outside the hours", () => {
    // Usually over by 9 PM, but twice it went on and peaked later.
    const highs = [{ on: NINE_OF_14, from: 19, to: 21, value: 200 }, { on: [3, 8], from: 21, to: 23, value: 260 }];
    const [pattern] = find(14, highs).patterns.high.patterns;
    expect(hours([pattern!])).toEqual(["19–21: 9 of 14"]);
    expect(pattern!.turns.filter((t) => t.happened).map((t) => t.extreme)).toEqual([200, 200, 260, 200, 200, 260, 200, 200, 200]);
    expect(pattern!.turns[3]!.ms).toBe(4 * 60 * MINUTE);
  });

  it("counts one across midnight on the day it starts, however short it is on either side", () => {
    const { wholeDays } = find(14, [{ on: [4], from: 24 - 1 / 6, to: 24 + 1 / 6, value: 220 }]).patterns.high;
    expect(wholeDays.flatMap((t, i) => (t.happened ? [i] : []))).toEqual([4]);
  });

  it("covers every day of the range, even when the readings stop, but none still to come", () => {
    const days = (options: Options) => find(14, [], options).patterns.low.wholeDays;
    expect(days({})).toHaveLength(15);
    const stopped = days({ without: every(5, 10).map((day): [number, number, number] => [day, 0, 24]) });
    expect(stopped.slice(9).map((t) => t.happened)).toEqual([false, null, null, null, null, null]);
    expect(days({ without: every(4).map((day): [number, number, number] => [day, 0, 24]) }).slice(0, 5).map((t) => t.happened)).toEqual([null, null, null, null, false]);
    expect(days({ now: new Date(2026, 9, 9, 8) })).toHaveLength(5);
    // One that ends at midnight has nothing of the next day.
    expect(days({ start: new Date(2026, 9, 5), end: new Date(2026, 9, 19) })).toHaveLength(14);
  });

  it("counts the lows followed by a high within 2 hours", () => {
    const lows = { on: [1, 3, 5, 7], from: 2, to: 3, value: 60 };
    const after = (hour: number, on: number[]) => ({ on, from: hour, to: hour + 1, value: 220 });
    expect(find(14, [lows, after(4.9, [1, 3]), after(5.5, [5]), after(1, [9])]).patterns.rebounds).toEqual({ lows: 4, followed: 2 });
  });

  it("finds nothing without readings", () => {
    const window = { start: "2026-10-05T19:00:00", end: "2026-10-19T19:00:00" };
    expect(findPatterns([], window, TARGETS_DEFAULT)).toBeNull();
    expect(findPatterns([{ systemTime: "2026-10-06T19:00:00Z", value: null }], window, TARGETS_DEFAULT)).toBeNull();
  });

  it("measures how surprising a count is", () => {
    expect(surprise(7, 14, 0.5)).toBe(0);
    expect(surprise(14, 14, 0.5)).toBeCloseTo(14 * Math.log(2));
    expect(surprise(0, 10, 0.5)).toBeCloseTo(10 * Math.log(2));
    expect(surprise(12, 14, 0.5)).toBeGreaterThan(surprise(10, 14, 0.5));
  });
});

describe("the best day", () => {
  /** High for this many hours from noon on each day in turn, except where it's all in range. */
  const highFor = (...lengths: number[]) => lengths.flatMap((length, day) => (length ? [{ on: [day], from: 12, to: 12 + length, value: 220 }] : []));
  const best = (...args: Parameters<typeof find>) => {
    const { best } = find(...args).patterns;
    return best && { ...best, day: new Date(best.day).getDate() };
  };

  it("is the full day with the most time in range", () => {
    const found = best(7, highFor(0, 6, 3, 4, 5, 6, 6, 0));
    expect(found).toMatchObject({ day: 7, inRange: 7 / 8, mean: 132.5, equals: 0 });
    expect(found!.overall).toBeCloseTo(1 - 30 / 168);
  });

  it("isn't today, or a day the range only covers in part, however good so far", () => {
    // From 1 AM on Monday to 11 PM on the next one, with every other day partly high.
    const range = { start: new Date(2026, 9, 5, 1), end: new Date(2026, 9, 12, 23) };
    expect(best(7, highFor(0, 6, 3, 4, 5, 6, 6, 0), range)).toMatchObject({ day: 7 });
    const { inRangeByDay } = find(7, [], range).patterns;
    expect(inRangeByDay.map((d) => d.inRange)).toEqual([null, 1, 1, 1, 1, 1, 1, null]);
    // A range that stops at 11:55 PM has the whole day.
    expect(best(7, highFor(6, 6, 6, 4, 5, 6, 6, 0), { ...range, end: new Date(2026, 9, 12, 23, 55) })).toMatchObject({ day: 12 });
  });

  it("is the steadiest of the ones that are equally good", () => {
    const wobble = [2, 3, 5, 6].map((day) => ({ on: [day], from: 12, to: 18, value: 120 + 10 * (8 - day) }));
    expect(best(7, [...highFor(0, 6, 0, 0, 5, 0, 0, 0), ...wobble])).toMatchObject({ day: 11, inRange: 1, equals: 3 });
  });

  it("needs a day with enough readings", () => {
    expect(best(7, [], { without: every(8).map((day): [number, number, number] => [day, 0, 8]) })).toBeNull();
    expect(best(7, [], { without: every(8).map((day): [number, number, number] => [day, 0, 7]) })).not.toBeNull();
  });
});

describe("the words for them", () => {
  const evenings = (on: number[], value: Stretch["value"] = 220): Stretch => ({ on, from: 19, to: 21, value });

  it("say how often in words and in numbers", () => {
    const often = (days: number, times: number) => say(days, [evenings(every(times))])[1].headline.replace(", 7–9 PM", "");
    expect([14, 12, 8, 7, 6, 5, 3].map((times) => often(14, times))).toEqual([
      "High every evening", "High almost every evening", "High on most evenings", "High on many evenings", "High on many evenings", "High on some evenings", "High on some evenings",
    ]);
    expect(often(30, 5)).toBe("High on a few evenings");
    expect(say(14, [evenings(NINE_OF_14)])[1].text).toBe("Above 180 on 9 of 14 evenings. It usually peaks near 220.");
  });

  it.each<[number, number, string]>([
    [1, 3, "nights, 1–3 AM"],
    [23, 25.5, "nights, 11 PM–1:30 AM"],
    [22, 24, "nights, 10 PM–midnight"],
    [8, 9.5, "mornings, 8–9:30 AM"],
    [11, 12, "mornings, 11 AM–noon"],
    [12, 14, "afternoons, noon–2 PM"],
    [16.5, 20, "evenings, 4:30–8 PM"],
  ])("name the part of the day from %d to %d", (from, to, words) => {
    expect(say(14, [{ on: NINE_OF_14, from, to, value: 220 }])[1].headline).toBe(`High on most ${words}`);
  });

  it("just say days for hours that last much of one", () => {
    const long = (from: number, to: number) => say(14, [{ on: every(14), from, to, value: 220 }])[1].headline;
    expect([long(11, 22), long(14, 22), long(21, 31)]).toEqual(["High every day, 11 AM–10 PM", "High every evening, 2–10 PM", "High every night, 9 PM–7 AM"]);
    // Twelve days high from start to end, and later only in the evenings. No more than a day at a time, or days would count twice.
    const days = [{ on: every(12, 3), from: 0, to: 24, value: 220 }, evenings([16, 17, 19, 20, 22, 23, 24, 26, 27, 28])];
    expect(say(30, days)[1]).toMatchObject({ headline: "High on most days, all day", text: expect.stringContaining("Above 180 on 23 of 30 days.") });
    // With one more, they usually start two days before the evening they're found at.
    const longer = [{ on: every(13, 3), from: 0, to: 24, value: 220 }, evenings([18, 19, 21, 22, 24, 25, 27, 28, 29])];
    expect(say(30, longer)[1]).toMatchObject({ headline: "High on most days, all day", spotlight: { hours: [{ from: 720, to: 1440 }, { from: 0, to: 720 }] } });
  });

  it("give the hours in UTC when the page does, and still call an evening an evening", () => {
    const [low, high] = say(14, [evenings(NINE_OF_14), { on: NINE_OF_14, from: 25, to: 26.5, value: 60 }], { timezone: "utc" });
    expect([low.headline, high.headline]).toEqual(["Low on most nights, 08:00–09:30 UTC", "High on most evenings, 02:00–04:00 UTC"]);
    const [, afternoon] = say(14, [{ on: NINE_OF_14, from: 15.5, to: 18, value: 220 }], { timezone: "utc" });
    expect(afternoon.headline).toBe("High on most afternoons, 22:30–01:00 UTC");
    expect(afternoon.spotlight!.hours).toEqual([{ from: 1350, to: 1440 }, { from: 0, to: 60 }]);
    // The clocks change on the last night, when 1 to 4 AM takes four hours, so the night before shows them best.
    const change = { start: new Date(2026, 9, 18, 12) };
    const lows = [{ on: every(14, 1), from: 1, to: 4, value: 60 }];
    expect(say(14, lows, { ...change, timezone: "utc" })[0].headline).toBe("Low every night, 08:00–11:00 UTC");
    expect(say(14, lows, change)[0].headline).toBe("Low every night, 1–4 AM");
    // In spring, 2 to 3 AM takes no time at all.
    const spring = [{ on: every(14, 1), from: 2, to: 3, value: 60 }];
    expect(say(14, spring, { start: new Date(2026, 1, 22, 12), timezone: "utc" })[0].headline).toBe("Low every night, 10:00–11:00 UTC");
  });

  it("name the limit, or just the target where the hours have two", () => {
    const words = (from: number, to: number) => say(14, [{ on: every(14), from, to, value: 60 }], { targets: NIGHT })[0].text.split(" on ")[0];
    expect([words(1, 3), words(8, 10), words(5, 7)]).toEqual(["Below 90", "Below 80", "Below target"]);
  });

  it("say how far they went", () => {
    const to = (...values: number[]) => say(14, [evenings(NINE_OF_14, (day) => values[NINE_OF_14.indexOf(day) % values.length]!)])[1].text;
    expect(to(200, 210, 251)).toBe("Above 180 on 9 of 14 evenings, 3 times above 250. It usually peaks near 210.");
    expect(to(200, 200, 200, 200, 251)).toContain("evenings, once above 250.");
    expect(to(200, 200, 200, 251)).toContain("evenings, twice above 250.");
    expect(to(300)).toContain("evenings, each time above 250.");
    const nights = { on: NINE_OF_14, from: 2, to: 4, value: (day: number) => (day === 6 ? 53 : 54) };
    expect(say(14, [nights])[0].text).toBe("Below 80 on 8 of 14 nights, once below 54. The lowest was 53.");
  });

  it("mention the other times it happens", () => {
    const mornings = { on: [1, 3, 4, 6, 7, 9, 11, 13], from: 8, to: 9.5, value: 220 };
    expect(say(14, [evenings(every(12)), mornings])[1].text).toContain("Also on most mornings, 8–9:30 AM (8 of 14).");
  });

  it("notice when it has stopped, or keeps happening", () => {
    expect(say(14, [evenings([0, 1, 2, 4, 5, 7])])[1].text).toContain("None in the last 6 evenings.");
    expect(say(14, [evenings([1, 3, 10, 11, 12, 13])])[1].text).toContain("It happened on each of the last 4 evenings.");
    // Three days off is worth a mention for something on most days, but not for something on fewer. Two never is, nor is every day.
    expect(say(14, [evenings([1, 3, 4, 6, 8, 10])])[1].text).not.toContain("last");
    expect(say(14, [evenings([0, 1, 2, 4, 5, 7, 8, 9, 10, 11])])[1].text).not.toContain("last");
    expect(say(14, [evenings([0, 1, 2, 3, 5, 6, 8, 9, 10])])[1].text).toContain("None in the last 3 evenings.");
    expect(say(14, [evenings([0, 1, 2, 3, 5, 6, 8, 9, 11])])[1].text).not.toContain("last");
    expect(say(14, [evenings(every(14))])[1].text).not.toContain("last");
  });

  it("don't take missing readings for days without one", () => {
    const text = (on: number[], ...missing: number[]) => say(14, [evenings(on)], { without: missing.map((day) => [day, 18, 22]) })[1].text;
    const first = [0, 1, 2, 3, 4, 5];
    expect(text(first)).toContain("None in the last 8 evenings.");
    // Nothing is known about the last two, or about the one that ends the run.
    expect(text(first, 12, 13)).not.toContain("last");
    expect(text(first, 9)).toContain("None in the last 4 evenings.");
    expect(text([1, 3, 9, 10, 11, 12, 13], 11)).not.toContain("last");
  });

  it("notice when it's mostly on weekends or on weekdays", () => {
    const weekends = [5, 6, 12, 13];
    expect(say(14, [evenings([...weekends, 8])])[1].text).toContain("Mostly on weekends: 4 of 4, against 1 of 10 on weekdays.");
    expect(say(14, [evenings(every(14).filter((day) => !weekends.includes(day)))])[1].text).toContain("Mostly on weekdays: 10 of 10, against 0 of 4 on weekends.");
    // All four, but on many other days too.
    expect(say(14, [evenings([...weekends, 1, 3, 8, 10])])[1].text).not.toContain("Mostly");
    // At any hour, but only at weekends, or never then.
    const [, high] = say(30, atAnyTime([5, 6, 12, 13, 19, 20, 26, 27]));
    expect(high).toMatchObject({ headline: "High mostly on weekends", text: "Above 180 on 8 of 8 weekend days, against 0 of 21 weekdays. The highest was 220." });
    const [, other] = say(30, atAnyTime(every(30).filter((day) => day % 7 < 5)));
    expect(other).toMatchObject({ headline: "High mostly on weekdays", text: expect.stringMatching(/^Above 180 on 2\d of 2\d weekdays, against 0 of 8 weekend days\./) });
  });

  it("mention lows that turn into highs, from three of them and a third", () => {
    const nights = (n: number) => ({ on: every(n, 1), from: 2, to: 3, value: 60 });
    const after = (n: number) => ({ on: every(n, 1), from: 4, to: 5, value: 220 });
    const text = (lows: number, highs: number) => say(14, [nights(lows), after(highs)])[0].text;
    expect(text(9, 3)).toContain("After 3 of 9 lows, glucose went high within 2 hours.");
    expect(text(10, 3)).not.toContain("After");
    expect(text(4, 2)).not.toContain("After");
    expect(say(14, [nights(9), after(9)])[1].text).not.toContain("After");
  });

  it("stop at two remarks, or at two other times", () => {
    const lows: Stretch[] = [{ on: every(8, 1), from: 2, to: 3, value: 60 }, { on: every(7, 1), from: 14, to: 15, value: 60 }, { on: every(8, 1), from: 4, to: 5, value: 220 }];
    expect(say(14, lows)[0].text).toMatch(/The lowest was 60\. Also on many afternoons, 2–3 PM \(7 of 14\)\. None in the last 6 nights\.$/);
    expect(say(14, [...lows, { on: every(7, 1), from: 19, to: 20, value: 60 }])[0].text).toMatch(/Also on many \w+, [\d–]+ PM \(7 of 14\), and on many \w+, [\d–]+ PM \(7 of 14\)\.$/);
  });

  it("have something true to say when there's no pattern", () => {
    expect(say(14, [])[1]).toMatchObject({ headline: "No highs", text: "Never above 180 for 15 minutes or more. The highest was 120.", spotlight: null });
    expect(say(14, [{ on: [3], from: 9, to: 10, value: 70 }])[0]).toMatchObject({ headline: "Hardly any lows", text: "Below 80 only on Thu, Oct 8. The lowest was 70." });
    expect(say(14, [{ on: [3, 9], from: 9, to: 10, value: 70 }])[0].text).toContain("only on Thu, Oct 8 and Wed, Oct 14.");
    expect(say(14, atAnyTime([1, 2, 3]))[1]).toMatchObject({ headline: "No pattern to the highs", text: "Above 180 on 3 days, at different times. The highest was 220. None in the last 10 days." });
    expect(say(14, atAnyTime(every(14)))[1]).toMatchObject({ headline: "No pattern to the highs", text: "Above 180 on 14 days, at different times. The highest was 220.", spotlight: null });
  });

  it("don't dwell on the time of day when it's most of it", () => {
    const [, high] = say(14, [{ on: every(15), from: 0, to: 24, value: 220 }]);
    expect(high).toMatchObject({ headline: "High for much of the day", text: "Above 180 for 100% of readings, at all hours. The highest was 220." });
    const [, most] = say(14, [{ on: every(15), from: 6, to: 20, value: 220 }]);
    expect(most.headline).toBe("High for much of the day");
    expect(most.text).toMatch(/^Above 180 for 58% of readings, especially 6 AM–8 PM\./);
    expect(most.spotlight).toMatchObject({ label: "High: 6 AM–8 PM", hours: [{ from: 360, to: 1200 }] });
    // The outer bands count too, as they do in the summary.
    expect(say(14, [{ on: every(15), from: 0, to: 24, value: 300 }])[1].text).toContain("Above 180 for 100% of readings");
    expect(say(14, [{ on: every(15), from: 0, to: 24, value: 45 }])[0].text).toContain("Below 80 for 100% of readings, at all hours. The lowest was 45.");
    // The few hours with fewer highs aren't the ones to name.
    expect(say(14, [{ on: every(15), from: 6, to: 26, value: 220 }, { on: [1, 4, 8, 12], from: 3.5, to: 4.5, value: 220 }])[1].text).toContain("at all hours");
    // A week of it, then only evenings: the hours these have in common run right round the clock.
    expect(say(14, [{ on: every(8), from: 0, to: 24, value: 220 }, evenings(every(6, 8))])[1].text).toContain("at all hours");
  });

  it("say what made the best day the best", () => {
    const highs = (...lengths: number[]) => lengths.flatMap((length, day) => (length ? [{ on: [day], from: 12, to: 12 + length, value: 220 }] : []));
    const best = (...args: Parameters<typeof say>) => { const { headline, text } = say(...args)[2]; return `${headline}. ${text}`; };
    expect(best(7, highs(6, 6, 3, 4, 5, 6, 6, 6))).toBe("Best day: Wednesday, October 7. In range for 88% of the day, against 79% overall. It averaged 133.");
    expect(best(7, highs(6, 6, 0.1, 4, 5, 6, 6, 6))).toContain("In range for over 99% of the day");
    expect(best(7, highs(6, 6, 0, 4, 5, 6, 6, 6))).toContain("In range all day. It averaged 120.");
    expect(best(7, highs(6, 6, 0, 0, 5, 6, 6, 6))).toContain("In range all day, the steadier of 2 such days.");
    expect(best(7, highs(6, 6, 0, 0, 0, 6, 6, 6))).toContain("In range all day, the steadiest of 3 such days.");
    expect(best(7, [{ on: every(8), from: 0, to: 24, value: 220 }])).toBe("No best day. No day had any readings in range.");
    expect(best(7, [], { without: every(8).map((day): [number, number, number] => [day, 0, 9]) })).toBe("No best day yet. There isn't a full day of readings to compare.");
  });
});

describe("what the squares and the charts show", () => {
  it("has a square for each day that says what happened on it", () => {
    const { days } = say(14, [{ on: NINE_OF_14, from: 19, to: 21, value: 220 }], { without: [[2, 18, 23]] })[1];
    expect(days.map((d) => ({ yes: "■", no: "·", unknown: "?" })[d.state]).join("")).toBe("■■?■■·■·■■·■■·?");
    expect(days.slice(0, 6).map((d) => d.note)).toEqual([
      "Mon, Oct 5: above 180 for 2h, up to 220", "Tue, Oct 6: above 180 for 2h, up to 220", "Wed, Oct 7: not enough readings",
      "Thu, Oct 8: above 180 for 2h, up to 220", "Fri, Oct 9: above 180 for 2h, up to 220", "Sat, Oct 10: not above 180 for 15 minutes",
    ]);
    const [low, , best] = say(7, [{ on: [2], from: 6, to: 12, value: 60 }]);
    expect(low.days[2]!.note).toBe("Wed, Oct 7: below 80 for 6h, down to 60");
    expect(best.days.map((d) => d.note.split(": ")[1])).toEqual(["not a full day of readings", "100% in range", "75% in range", "100% in range", "100% in range", "100% in range", "100% in range", "not a full day of readings"]);
    expect(best.days.map((d) => d.state).filter((s) => s === "yes")).toHaveLength(1);
  });

  it("points at the hours on the average day, split where they cross midnight", () => {
    const evening = { on: NINE_OF_14, from: 19, to: 21, value: 220 };
    expect(say(14, [evening])[1].spotlight).toMatchObject({ kind: "high", label: "High on most evenings, 7–9 PM", hours: [{ from: 1140, to: 1260 }] });
    expect(say(14, [evening], { timezone: "utc" })[1].spotlight!.hours).toEqual([{ from: 120, to: 240 }]);
    expect(say(14, [{ on: NINE_OF_14, from: 23, to: 25.5, value: 60 }])[0].spotlight!.hours).toEqual([{ from: 1380, to: 1440 }, { from: 0, to: 90 }]);
    const two = say(14, [{ ...evening, on: every(12) }, { on: [1, 3, 4, 6, 7, 9, 11, 13], from: 8, to: 9.5, value: 220 }])[1].spotlight!;
    expect(two).toMatchObject({ label: "High: 7–9 PM and 8–9:30 AM", hours: [{ from: 1140, to: 1260 }, { from: 480, to: 570 }] });
  });

  it("points at each time it happened on the timeline, or at the best day", () => {
    const { spans } = say(14, [{ on: NINE_OF_14, from: 19, to: 21, value: 220 }])[1].spotlight!;
    expect(spans).toHaveLength(9);
    expect(spans[2]).toEqual({ from: new Date(2026, 9, 8, 19).getTime(), to: new Date(2026, 9, 8, 21).getTime() });
    const best = say(7, [{ on: [0, 1, 3, 4, 5, 6, 7], from: 12, to: 14, value: 220 }])[2].spotlight!;
    expect(best).toEqual({ kind: "best", label: "Best day: Wednesday, October 7", hours: [], spans: [{ from: new Date(2026, 9, 7).getTime(), to: new Date(2026, 9, 8).getTime() }] });
  });
});
