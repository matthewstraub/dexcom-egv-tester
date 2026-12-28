// Days are the ones on this clock, which has two clock changes a year.
process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import { TARGETS_DEFAULT, type GlucoseTargets, type TimezoneMode } from "../../../shared/const";
import { afterKey, afterPress, choices, closestDay, eachDay, everyDate, isIn, together, type DayLine } from "./eachDay";
import { usableReadings, valueStats } from "./glucoseStats";

const MINUTE = 60_000;
const DAY = 86_400_000;
const NIGHT: GlucoseTargets = { day: { low: 80, high: 180 }, night: { low: 90, high: 150, from: 22, to: 6, timeZone: "America/Los_Angeles" } };

/** A reading every 5 minutes from one time up to another, newest first, as Dexcom sends them. */
function readings(from: Date, to: Date, value: (time: number) => number | null = () => 120) {
  const records: Array<{ systemTime: string; value: number | null }> = [];
  for (let time = from.getTime(); time < to.getTime(); time += 5 * MINUTE) records.unshift({ systemTime: new Date(time).toISOString(), value: value(time) });
  return records;
}
const lines = (records: ReturnType<typeof readings>, timezone: TimezoneMode = "local", targets = TARGETS_DEFAULT) => eachDay(records, timezone, targets);
/** Where each stretch of a line begins and ends, in hours. */
const stretches = ({ runs }: DayLine) => runs.map((run) => [run[0]!.minute / 60, run.at(-1)!.minute / 60]);
const names = (days: ReadonlyArray<{ day: number }>) => days.map(({ day }) => new Date(day).toDateString());
const FIVE = 5 / 60;

/** Wednesday, 7 October 2026, 3 PM, to Monday the 12th, 3 PM. */
const [FROM, TO] = [new Date(2026, 9, 7, 15), new Date(2026, 9, 12, 15)];

describe("each day's line", () => {
  it("has the days on this computer's clock, oldest first, with every reading at its time of day", () => {
    const days = lines(readings(FROM, TO, (time) => 100 + new Date(time).getHours()));
    expect(names(days)).toEqual(["Wed Oct 07 2026", "Thu Oct 08 2026", "Fri Oct 09 2026", "Sat Oct 10 2026", "Sun Oct 11 2026", "Mon Oct 12 2026"]);
    expect(days.map((d) => d.isWeekend)).toEqual([false, false, false, true, true, false]);
    expect(days.map(stretches)).toEqual([[[15, 24 - FIVE]], [[0, 24 - FIVE]], [[0, 24 - FIVE]], [[0, 24 - FIVE]], [[0, 24 - FIVE]], [[0, 15 - FIVE]]]);
    for (const { minute, value, time } of days.flatMap((d) => d.runs.flat())) {
      expect(value).toBe(100 + Math.floor(minute / 60));
      expect(new Date(time).getHours() * 60 + new Date(time).getMinutes()).toBe(minute);
    }
  });

  it("goes off the right edge and on from the left in UTC, and is still the same day", () => {
    const [local, utc] = (["local", "utc"] as const).map((timezone) => lines(readings(FROM, TO), timezone)) as [DayLine[], DayLine[]];
    expect(utc.map(({ day, isWeekend, isWhole, stats }) => ({ day, isWeekend, isWhole, stats }))).toEqual(local.map(({ day, isWeekend, isWhole, stats }) => ({ day, isWeekend, isWhole, stats })));
    // Los Angeles is 7 hours behind.
    expect(stretches(utc[1]!)).toEqual([[7, 24 - FIVE], [0, 7 - FIVE]]);
    expect(utc[1]!.runs.flat().map((r) => r.time)).toEqual(local[1]!.runs.flat().map((r) => r.time));
  });

  it("stops where readings are missing for longer than 17½ minutes", () => {
    const without = (minutes: number[]) => stretches(lines(readings(new Date(2026, 9, 8), new Date(2026, 9, 9)).filter((_, i, all) => !minutes.includes((all.length - 1 - i) * 5)))[0]!);
    // Two in a row leave 15 minutes between their neighbours, and three leave 20.
    expect(without([600, 605])).toEqual([[0, 24 - FIVE]]);
    expect(without([600, 605, 610])).toEqual([[0, 10 - FIVE], [10.25, 24 - FIVE]]);
  });

  it("leaves out readings without a value, and has nothing to draw without any", () => {
    const records = readings(new Date(2026, 9, 8), new Date(2026, 9, 9), (time) => (new Date(time).getHours() === 9 ? null : 120));
    expect(stretches(lines(records)[0]!)).toEqual([[0, 9 - FIVE], [10, 24 - FIVE]]);
    expect(lines(records)[0]!.stats.count).toBe(23 * 12);
    expect(lines([])).toEqual([]);
    expect(lines([{ systemTime: new Date(2026, 9, 8).toISOString(), value: null }])).toEqual([]);
  });

  it("goes back an hour on the night the clocks do, and skips one on the night they jump", () => {
    const back = lines(readings(new Date(2026, 10, 1), new Date(2026, 10, 2)));
    expect(back.map(stretches)).toEqual([[[0, 2 - FIVE], [1, 24 - FIVE]]]);
    const jump = lines(readings(new Date(2027, 2, 14), new Date(2027, 2, 15)));
    expect(jump.map(stretches)).toEqual([[[0, 24 - FIVE]]]);
    expect(jump[0]!.runs.flat().filter(({ minute }) => minute >= 120 && minute < 180)).toEqual([]);
    // Neither is any less of a whole day.
    expect([back, jump].map(([d]) => [d!.isWhole, d!.stats.count])).toEqual([[true, 25 * 12], [true, 23 * 12]]);
  });

  it("judges each reading by the target at its time", () => {
    const [day] = lines(readings(new Date(2026, 9, 8), new Date(2026, 9, 9), () => 160), "utc", NIGHT);
    // 160 is above the night's limit for its 8 hours.
    expect([day!.stats.bands.high, day!.stats.bands.inRange]).toEqual([8 / 24, 16 / 24]);
  });

  it("knows a whole day from part of one", () => {
    const whole = (from: Date, to: Date, keep: (index: number) => boolean = () => true) => lines(readings(from, to).filter((_, i) => keep(i))).map((d) => d.isWhole);
    expect(whole(FROM, TO)).toEqual([false, true, true, true, true, false]);
    // Up to 10 minutes can be missing at either end.
    const [start, end] = [new Date(2026, 9, 8), new Date(2026, 9, 9)];
    const after = (minutes: number) => new Date(start.getTime() + minutes * MINUTE);
    const before = (minutes: number) => new Date(end.getTime() - minutes * MINUTE);
    expect([whole(after(10), end), whole(after(15), end)]).toEqual([[true], [false]]);
    expect([whole(start, before(5)), whole(start, before(10))]).toEqual([[true], [false]]);
    // And no more than 30% of the readings.
    expect([whole(start, end, (i) => i < 6 || i >= 90), whole(start, end, (i) => i < 6 || i >= 96)]).toEqual([[true], [false]]);
  });
});

describe("a gap at midnight", () => {
  it("doesn't make either day any less whole", () => {
    // From 11:30 PM on Thursday to 12:30 AM on Friday.
    const [from, to] = [new Date(2026, 9, 8, 23, 30).getTime(), new Date(2026, 9, 9, 0, 30).getTime()];
    const days = lines(readings(FROM, TO).filter(({ systemTime }) => Date.parse(systemTime) < from || Date.parse(systemTime) >= to));
    expect(days.map((d) => d.isWhole)).toEqual([false, true, true, true, true, false]);
    expect(stretches(days[1]!)).toEqual([[0, 23.5 - FIVE]]);
  });
});

describe("the days as a row", () => {
  it("has every date from the first to the last, across a clock change and the end of a month", () => {
    const [first, last] = [new Date(2026, 9, 30, 12), new Date(2026, 10, 3, 12)];
    const days = lines(readings(first, last).filter(({ systemTime }) => new Date(systemTime).getDate() !== 31 && new Date(systemTime).getDate() !== 1));
    expect(names(everyDate(days))).toEqual(["Fri Oct 30 2026", "Sat Oct 31 2026", "Sun Nov 01 2026", "Mon Nov 02 2026", "Tue Nov 03 2026"]);
    expect(everyDate(days).map(({ line }) => line)).toEqual([days[0], null, null, days[1], days[2]]);
    expect(everyDate([])).toEqual([]);
  });
});

describe("some days together", () => {
  it("are what all of their readings come to, not the average of the days", () => {
    // Half of the first day is high, all of the others in range.
    const records = readings(FROM, TO, (time) => (time < FROM.getTime() + DAY / 4 ? 240 : 110 + new Date(time).getDate()));
    const days = lines(records);
    const all = valueStats(usableReadings(records), TARGETS_DEFAULT)!;
    expect(together(days).inRange).toBeCloseTo(all.bands.inRange, 10);
    expect(together(days).mean).toBeCloseTo(all.mean, 10);
    expect(together(days.slice(1, 3)).mean).toBeCloseTo((118 + 119) / 2, 10);
  });

  it("are weekdays, weekends or all of them", () => {
    const days = lines(readings(FROM, TO));
    expect(names(days.filter((d) => isIn("weekends", d)))).toEqual(["Sat Oct 10 2026", "Sun Oct 11 2026"]);
    expect(names(days.filter((d) => isIn("weekdays", d)))).toEqual(["Wed Oct 07 2026", "Thu Oct 08 2026", "Fri Oct 09 2026", "Mon Oct 12 2026"]);
    expect(days.filter((d) => isIn("all", d))).toEqual(days);
  });
});

describe("the closest day to a point", () => {
  // The first day at 120, the second at 160. One px for every 2 minutes, and 2 for every mg/dL.
  const days = lines(readings(new Date(2026, 9, 8), new Date(2026, 9, 10), (time) => (new Date(time).getDate() === 8 ? 120 : 160)));
  const scale = { x: (minute: number) => 60 + minute / 2, y: (value: number) => 700 - 2 * value };
  const at = (minute: number, value: number, reach = 14) => closestDay(days, { x: scale.x(minute), y: scale.y(value) }, scale, reach);

  it("is the one whose line is nearest, with its nearest reading", () => {
    expect(at(601, 124)).toMatchObject({ day: days[0]!.day, reading: { minute: 600, value: 120, time: new Date(2026, 9, 8, 10).getTime() } });
    expect(at(603, 156)).toMatchObject({ day: days[1]!.day, reading: { minute: 605, value: 160, time: new Date(2026, 9, 9, 10, 5).getTime() } });
  });

  it("is none beyond reach", () => {
    expect([at(600, 127), at(600, 127.5), at(600, 127.5, 28)]).toMatchObject([{ day: days[0]!.day }, null, { day: days[0]!.day }]);
    expect(closestDay([], { x: 0, y: 0 }, scale, 28)).toBeNull();
  });
});

describe("picking a day", () => {
  const time = new Date(2026, 9, 8, 10).getTime();
  const [a, b] = [new Date(2026, 9, 8).getTime(), new Date(2026, 9, 9).getTime()];

  it("moves to whatever is pressed next, and lets go where there's nothing", () => {
    expect(afterPress(null, { day: a })).toEqual({ day: a });
    expect(afterPress({ day: a }, { day: b, time })).toEqual({ day: b, time });
    expect(afterPress({ day: a, time }, null)).toBeNull();
  });

  it("lets go of a day whose bar is pressed again, however it was picked", () => {
    expect(afterPress({ day: a }, { day: a })).toBeNull();
    expect(afterPress({ day: a, time }, { day: a })).toBeNull();
  });

  it("lets go at the same spot on its line, and moves the reading at another", () => {
    const near = { day: a, time: time + 15 * MINUTE };
    const far = { day: a, time: time - 20 * MINUTE };
    expect(afterPress({ day: a, time }, near)).toBeNull();
    expect(afterPress({ day: a, time }, far)).toBe(far);
    expect(afterPress({ day: a }, near)).toBe(near);
  });
});

describe("the keys", () => {
  // Wednesday to Monday, with the weekend in the middle.
  const days = lines(readings(FROM, TO));
  const [wed, thu, fri, sat, sun, mon] = days.map((d) => d.day) as [number, number, number, number, number, number];

  it("step from day to day, and stay at the ends", () => {
    for (const [back, on] of [["ArrowLeft", "ArrowRight"], ["ArrowDown", "ArrowUp"]] as const) {
      expect([afterKey(back, days, "all", thu), afterKey(on, days, "all", thu)]).toEqual([wed, fri]);
      expect([afterKey(back, days, "all", wed), afterKey(on, days, "all", mon)]).toEqual([wed, mon]);
      expect([afterKey(back, days, "all", null), afterKey(on, days, "all", null)]).toEqual([mon, wed]);
    }
    expect([afterKey("Home", days, "all", fri), afterKey("End", days, "all", fri)]).toEqual([wed, mon]);
  });

  it("skip the days that aren't in the group", () => {
    expect([afterKey("ArrowRight", days, "weekdays", fri), afterKey("ArrowLeft", days, "weekdays", mon)]).toEqual([mon, fri]);
    expect([afterKey("Home", days, "weekends", null), afterKey("End", days, "weekends", null)]).toEqual([sat, sun]);
    // Even from one that isn't, as a press can pick any day.
    expect([afterKey("ArrowLeft", days, "weekends", fri), afterKey("ArrowRight", days, "weekends", fri)]).toEqual([fri, sat]);
    expect(names(choices(days, "weekends", fri))).toEqual(["Fri Oct 09 2026", "Sat Oct 10 2026", "Sun Oct 11 2026"]);
  });

  it("let go with Escape, and leave the rest to the page", () => {
    expect(afterKey("Escape", days, "all", fri)).toBeNull();
    expect([afterKey("Tab", days, "all", fri), afterKey("a", days, "all", fri)]).toEqual([undefined, undefined]);
  });
});
