// Days start at midnight on this clock, which has two clock changes a year.
process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import type { TimezoneMode } from "../../../shared/const";
import { clockMarks, LABEL_PX, timeMarks, type TimeMark, type TimeScale } from "./timeMarks";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Room beside the plot, in px: the glucose numbers on its left, and a little on its right. */
const [LEFT, RIGHT] = [60, 10];

/** The marks from one time to another, where the plot between them is `plot` px wide. */
function marks(from: Date | number, to: Date | number, { plot = 900, timezone = "local" }: { plot?: number; timezone?: TimezoneMode } = {}) {
  const [start, end] = [Number(from), Number(to)];
  const place = (time: number) => LEFT + (end > start ? (plot * (time - start)) / (end - start) : plot / 2);
  return timeMarks(Object.assign(place, { domain: () => [start, end] }) satisfies TimeScale, LEFT + plot + RIGHT, timezone);
}
/** What each mark says, with a dot for a small one. */
const said = (list: TimeMark[]) => list.map(({ label }) => label?.lines.join(" ").replace(/\u202f/g, " ") ?? "·");
/** Half the width of a line of text. */
const half = (text: string) => (text.length * 0.6 * LABEL_PX) / 2;

/** Tuesday, 6 October 2026, 3:20 PM. */
const END = new Date(2026, 9, 6, 15, 20);
const last = (ms: number, options = {}) => said(marks(END.getTime() - ms, END, options));

describe("the timeline's time marks", () => {
  it("are every 2 hours over a day, at even hours, with the date at midnight", () => {
    expect(last(DAY)).toEqual(["4 PM", "6 PM", "8 PM", "10 PM", "12 AM Oct 6", "2 AM", "4 AM", "6 AM", "8 AM", "10 AM", "12 PM", "2 PM"]);
    expect(last(DAY, { timezone: "utc" })).toEqual(["00:00 Oct 6", "02:00", "04:00", "06:00", "08:00", "10:00", "12:00", "14:00", "16:00", "18:00", "20:00", "22:00"]);
    // So is a range with two midnights.
    const longer = last(1.8 * DAY);
    expect(longer).toHaveLength(21);
    expect(longer.filter((words) => words.includes("Oct"))).toEqual(["12 AM Oct 5", "12 AM Oct 6"]);
  });

  it("are at the start of each day over 3, 7 and 14 days", () => {
    const week = ["Wed Sep 30", "Thu Oct 1", "Fri Oct 2", "Sat Oct 3", "Sun Oct 4", "Mon Oct 5", "Tue Oct 6"];
    expect(last(3 * DAY)).toEqual(week.slice(-3));
    expect(last(7 * DAY)).toEqual(week);
    expect(last(14 * DAY)).toEqual(["Wed Sep 23", "Thu Sep 24", "Fri Sep 25", "Sat Sep 26", "Sun Sep 27", "Mon Sep 28", "Tue Sep 29", ...week]);
    for (const { time } of marks(END.getTime() - 14 * DAY, END)) expect(new Date(time).toTimeString()).toMatch(/^00:00:00/);
    // The day starts at another time on the UTC clock, where it's already 10:20 PM.
    expect(marks(END.getTime() - 3 * DAY, END, { timezone: "utc" }).map(({ time }) => new Date(time).toISOString())).toEqual(["2026-10-04T00:00:00.000Z", "2026-10-05T00:00:00.000Z", "2026-10-06T00:00:00.000Z"]);
  });

  it("are small for each day of a month, but for the start of each week", () => {
    const month = last(30 * DAY);
    expect(month).toHaveLength(30);
    expect(month.map((words, i) => (words === "·" ? null : [i, words])).filter(Boolean)).toEqual([[6, "Sun Sep 13"], [13, "Sun Sep 20"], [20, "Sun Sep 27"], [27, "Sun Oct 4"]]);
  });

  it("say less on a phone, but are all still there", () => {
    const plot = 240;
    expect(last(DAY, { plot })).toEqual(["4 PM", "·", "8 PM", "·", "12 AM Oct 6", "·", "4 AM", "·", "8 AM", "·", "12 PM", "·"]);
    // "10 PM" and "12 AM" next to each other need 41px, which a small tablet doesn't quite have either.
    expect(last(DAY, { plot: 480 })).toEqual(last(DAY, { plot }));
    expect(last(DAY, { plot: 500 })).toEqual(last(DAY));
    expect(last(3 * DAY, { plot })).toEqual(["Sun Oct 4", "Mon Oct 5", "Tue Oct 6"]);
    expect(last(7 * DAY, { plot })).toEqual(["Wed 30", "Thu 1", "Fri 2", "Sat 3", "Sun 4", "Mon 5", "Tue 6"]);
    expect(last(14 * DAY, { plot })).toEqual(["W 23", "T 24", "F 25", "S 26", "S 27", "M 28", "T 29", "W 30", "T 1", "F 2", "S 3", "S 4", "M 5", "T 6"]);
    expect(last(14 * DAY, { plot: 200 })).toEqual(["·", "·", "·", "·", "Sun Sep 27", "·", "·", "·", "·", "·", "·", "Sun Oct 4", "·", "·"]);
    expect(last(30 * DAY, { plot: 170 }).filter((words) => words !== "·")).toEqual(["Sun 13", "Sun 20", "Sun 27", "Sun 4"]);
  });

  it("are closer together over a few hours or minutes", () => {
    expect(last(6 * HOUR)).toEqual(["10 AM", "11 AM", "12 PM", "1 PM", "2 PM", "3 PM"]);
    expect(last(HOUR)).toEqual(["2:30 PM", "2:45 PM", "3:00 PM", "3:15 PM"]);
    expect(last(HOUR / 4)).toEqual(["3:05 PM", "3:10 PM", "3:15 PM", "3:20 PM"]);
    expect(said(marks(new Date(2026, 9, 6, 15, 21), new Date(2026, 9, 6, 15, 24)))).toEqual(["3:21 PM", "3:22 PM", "3:23 PM", "3:24 PM"]);
  });

  it("name the time of a reading on its own, which is in the middle", () => {
    const [mark, ...others] = marks(new Date(2026, 9, 6, 15, 21, 40), new Date(2026, 9, 6, 15, 21, 40));
    expect(others).toEqual([]);
    expect(said([mark!])).toEqual(["3:21 PM"]);
    expect(mark!.x).toBe(LEFT + 450);
  });

  it("keep to the clock on the nights it changes", () => {
    // On 8 March it goes from 2 AM to 3 AM, so there's no 2 AM. On 1 November it goes from 2 AM back to 1 AM.
    expect(said(marks(new Date(2026, 2, 7, 21), new Date(2026, 2, 8, 7)))).toEqual(["10 PM", "12 AM Mar 8", "4 AM", "6 AM"]);
    const longNight = marks(new Date(2026, 9, 31, 21), new Date(2026, 10, 1, 7));
    expect(said(longNight)).toEqual(["10 PM", "12 AM Nov 1", "2 AM", "4 AM", "6 AM"]);
    expect(longNight.slice(1).map(({ time }, i) => (time - longNight[i]!.time) / HOUR)).toEqual([2, 3, 2, 2]);
    expect(marks(new Date(2026, 9, 30, 12), new Date(2026, 10, 3, 12)).map(({ time }) => new Date(time).getHours())).toEqual([0, 0, 0, 0]);
  });

  it("move a label in at the right edge, both lines together, and leave its mark", () => {
    const [mark] = marks(new Date(2026, 9, 1, 12), new Date(2026, 9, 6)).slice(-1);
    expect(mark!.x).toBe(LEFT + 900);
    expect(mark!.label).toEqual({ lines: ["Tue", "Oct 6"], x: LEFT + 900 + RIGHT - (5 * 0.6 * LABEL_PX) / 2 });
  });

  it("never have labels that touch or leave the chart, whatever its width and the time", () => {
    for (const span of [HOUR / 3, HOUR, 5 * HOUR, 11 * HOUR, 22.8 * HOUR, DAY, 1.9 * DAY, 3 * DAY, 7 * DAY, 11 * DAY, 14 * DAY, 17 * DAY, 30 * DAY]) {
      for (const plot of [168, 205, 240, 350, 472, 700, 830]) {
        for (const later of [0, 8.6, 8.7, 10.5, 13.75, 100]) {
          const end = END.getTime() + later * HOUR;
          const list = marks(end - span, end, { plot, timezone: later === 100 ? "utc" : "local" });
          const labels = list.flatMap(({ label }) => label ?? []);
          expect(labels.length).toBeGreaterThan(0);
          for (const line of [0, 1]) {
            let edge = 0;
            for (const { lines, x } of labels) {
              if (!lines[line]) continue;
              expect(x - half(lines[line])).toBeGreaterThanOrEqual(edge);
              edge = x + half(lines[line]) + 2.99;
            }
            expect(edge - 2.99).toBeLessThanOrEqual(LEFT + plot + RIGHT + 1e-6);
          }
        }
      }
    }
  });
});

describe("the marks over one 24-hour clock", () => {
  /** The marks where the plot is `plot` px wide, with these charts' room on its right for half of the last label. */
  const clock = (plot: number, timezone: TimezoneMode = "local") =>
    clockMarks(Object.assign((minute: number) => LEFT + (plot * minute) / 1440, { domain: () => [0, 1440] }), LEFT + plot + 22, timezone);

  it("are every 2 hours from midnight to midnight", () => {
    const list = clock(818);
    expect(list.map(({ time }) => time / 60)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24]);
    expect(said(list)).toEqual(["12 AM", "2 AM", "4 AM", "6 AM", "8 AM", "10 AM", "12 PM", "2 PM", "4 PM", "6 PM", "8 PM", "10 PM", "12 AM"]);
    expect(said(clock(818, "utc"))).toEqual(["00:00", "02:00", "04:00", "06:00", "08:00", "10:00", "12:00", "14:00", "16:00", "18:00", "20:00", "22:00", "00:00"]);
    expect([list[0]!.x, list.at(-1)!.x]).toEqual([LEFT, LEFT + 818]);
  });

  it("name fewer hours on a phone, but are all still there", () => {
    expect(said(clock(258))).toEqual(["12 AM", "·", "4 AM", "·", "8 AM", "·", "12 PM", "·", "4 PM", "·", "8 PM", "·", "12 AM"]);
    expect(said(clock(218))).toEqual(["12 AM", "·", "·", "6 AM", "·", "·", "12 PM", "·", "·", "6 PM", "·", "·", "12 AM"]);
    // "04:00" is wider than "4 AM", so it takes a little more to fit.
    expect(said(clock(240)).filter((words) => words !== "·")).toHaveLength(7);
    expect(said(clock(240, "utc")).filter((words) => words !== "·")).toEqual(["00:00", "06:00", "12:00", "18:00", "00:00"]);
  });

  it("have every label in the middle of its mark, without touching another or leaving the chart", () => {
    for (let plot = 120; plot <= 900; plot++) {
      for (const timezone of ["local", "utc"] as const) {
        const labelled = clock(plot, timezone).filter(({ label }) => label);
        let edge = 0;
        for (const { x, label } of labelled) {
          expect(label!.x).toBe(x);
          expect(x - half(label!.lines[0]!)).toBeGreaterThanOrEqual(edge);
          edge = x + half(label!.lines[0]!) + 7.99;
        }
        expect(edge - 7.99).toBeLessThanOrEqual(LEFT + plot + 22);
        expect([labelled[0]!.time, labelled.at(-1)!.time]).toEqual([0, 1440]);
      }
    }
  });
});
