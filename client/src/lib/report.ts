/**
 * One letter-size page to print or send: the summary, whatever the chart's card
 * is showing, and the patterns. It says what the page says, in the same words, but
 * on white paper. It's made in the browser, so no reading leaves it.
 */
import type { GlucoseTargets, TimezoneMode } from "../../../shared/const";
import { ALERT_KINDS, countMarks, EVENT_KINDS, type Activity, type AlertKind, type LaneRow, type MarkCount } from "./activity";
import type { Comparison } from "./compare";
import { changeRows, describeComparison, laterName, periodNames, type ChangeRow } from "./compareWords";
import { statsByHour, statsByWeekday } from "./dayProfile";
import { bandRange, GLUCOSE_BANDS, parseUtc, type GlucoseBand } from "./glucose";
import { bandTime, describeWindow, formatDuration, formatShare, summaryStats, usableReadings, valueStats, type GlucoseRecord, type GlucoseSummary, type ValueStats } from "./glucoseStats";
import type { Finding } from "./patternWords";
import { PAGE_WIDTH, PdfPage, textWidth, wrapText, type Picture } from "./pdf";
import { describeHours, targetsOverDay } from "./targets";
import { formatHour, formatWeekday, getLocalTimezoneAbbr } from "./timezone";

/** What the chart's card is showing. */
export type ReportView =
  | {
      kind: "chart";
      title: string;
      /** What its lines and colours are. */
      caption: string;
      /** Draw it at this size in px, on white. */
      draw: (size: { width: number; height: number }) => Promise<Picture | null>;
      /** For two periods: what changed since the one before. */
      compared?: { comparison: Comparison; before: Report["window"] };
    }
  | { kind: "stats"; by: "hour" | "weekday" }
  | { kind: "alerts"; activity: Activity; days: number };

export interface Report {
  summary: GlucoseSummary;
  records: ReadonlyArray<GlucoseRecord>;
  liveCount: number;
  /** As asked for: in UTC, without a zone. */
  window: { start: string; end: string };
  timezone: TimezoneMode;
  targets: GlucoseTargets;
  env: string;
  view: ReportView;
  /** Null for a range that's too short to have any. */
  findings: Finding[] | null;
}

const LEFT = 40;
const RIGHT = PAGE_WIDTH - LEFT;
const WIDTH = RIGHT - LEFT;
/** Where the content ends. The footer is under it. */
const BOTTOM = 752;
/** Between one part of the page and the next. */
const GAP = 16;

const GREY = "#5d6675";
const RULE = "#d9dde4";
const PANEL = "#f4f5f7";
/** The bands' own colours, darker for paper as in the charts (`forPaper`), but for in range. That's pale, to stand apart from the others in black and white too. */
const BANDS: Record<GlucoseBand, string> = { veryLow: "#9e0000", low: "#d80002", inRange: "#7cc686", high: "#c46a00", veryHigh: "#d80002" };
/** The best day, and a change for the better. */
const GOOD = "#36943f";
const BEST_PALE = "#c5dfc7";
const ROWS: Record<LaneRow, string> = { low: BANDS.low, high: BANDS.high, other: GREY, logged: "#327cc2" };
const KINDS = { low: BANDS.low, high: BANDS.high, best: GOOD } as const;

/** Points for each pixel of a chart, which makes its text 7.5 points. */
const CHART_SCALE = 0.68;

const small = { size: 7.5, color: GREY } as const;
/** Keeps hours such as "9–10:30 AM" on one line. */
const unbroken = (text: string) => text.replace(/ (?=[AP]M\b)/g, "\u00a0");

/** A heading, with a note at the other end of its line or, if there's no room, under it. Returns where what it's about can start. */
function heading(page: PdfPage, title: string, note: string, y: number): number {
  page.text(title, LEFT, y + 9, { size: 11, bold: true });
  if (textWidth(title, 11, true) + 14 + textWidth(note, 7.5) <= WIDTH) {
    page.text(note, RIGHT, y + 9, { ...small, align: "right" });
    return y + 17;
  }
  const lines = wrapText(note, WIDTH, 7.5);
  lines.forEach((line, i) => page.text(line, LEFT, y + 20 + i * 9.5, small));
  return y + 18 + lines.length * 9.5;
}

/** Time in range as one bar, with a little white between the bands. */
function bandBar(page: PdfPage, bands: Record<GlucoseBand, number>, x: number, y: number, width: number, height: number) {
  page.inside(x, y, width, height, height / 2, () => {
    let left = x;
    for (const { band } of GLUCOSE_BANDS) {
      const full = bands[band] * width;
      // A band that's hardly there keeps at least half of itself.
      const gap = left > x ? Math.min(0.75, full / 2) : 0;
      if (full) page.box(left + gap, y, full - gap, height, BANDS[band]);
      left += full;
    }
  });
}

function header(page: PdfPage, { window, timezone, summary, liveCount, env }: Report, dates: string): number {
  page.text("Glucose report", LEFT, 56, { size: 20, bold: true });
  page.text(dates, RIGHT, 47, { size: 11, bold: true, align: "right" });
  const facts = [
    describeWindow(parseUtc(window.end) - parseUtc(window.start)),
    `${summary.count.toLocaleString("en-US")} readings${liveCount ? ` (${liveCount} live)` : ""}`,
    `times in ${timezone === "utc" ? "UTC" : getLocalTimezoneAbbr()}`,
    ...(env === "production" ? [] : ["Dexcom's test data"]),
  ];
  page.text(facts.join(" · "), RIGHT, 60, { size: 8.5, color: GREY, align: "right" });
  page.box(LEFT, 70, WIDTH, 0.75, RULE);
  return 84;
}

function summarySection(page: PdfPage, { summary, targets }: Report, y: number): number {
  const stats = summaryStats(summary);
  const gap = 7;
  const width = (WIDTH - gap * (stats.length - 1)) / stats.length;
  stats.forEach(({ label, value, unit, notes }, i) => {
    const x = LEFT + i * (width + gap);
    page.box(x, y, width, 56, PANEL, { radius: 4 });
    page.text(label, x + 8, y + 13, small);
    page.text(value!, x + 8, y + 32, { size: 17, bold: true });
    if (unit) page.text(unit, x + 11 + textWidth(value!, 17, true), y + 32, small);
    notes.forEach((note, line) => page.text(note, x + 8, y + 42 + line * 8.5, { size: 6.5, color: GREY }));
  });

  const { day, night } = targets;
  let at = heading(page, "Time in range", night ? "Share of readings, by the target at the time" : `Share of readings · in range is ${day.low}–${day.high} mg/dL`, y + 56 + GAP);
  bandBar(page, summary.bands, LEFT, at, WIDTH, 11);
  at += 11;
  GLUCOSE_BANDS.forEach(({ band, label }, i) => {
    const x = LEFT + (i * WIDTH) / GLUCOSE_BANDS.length;
    const share = summary.bands[band];
    const time = bandTime(share, summary.windowMs);
    page.box(x, at + 8, 6.5, 6.5, BANDS[band], { radius: 1.5 });
    page.text(label, x + 10, at + 14, { size: 8.5 });
    page.text(bandRange(band, targets) ?? "", x + 13 + textWidth(label, 8.5), at + 14, { size: 7, color: GREY });
    page.text(formatShare(share), x + 10, at + 25, { size: 8.5, bold: true });
    if (share > 0) page.text(`${formatDuration(time.ms)}${time.perDay ? " a day" : ""}`, x + 14 + textWidth(formatShare(share), 8.5, true), at + 25, small);
  });
  at += 28;
  if (!night) return at;

  const { from, to, timeZone } = night;
  const parts = [
    { name: `Day ${day.low}–${day.high}`, hours: describeHours(to, from, timeZone), stats: summary.dayAndNight?.day },
    { name: `Night ${night.low}–${night.high}`, hours: describeHours(from, to, timeZone), stats: summary.dayAndNight?.night },
  ];
  for (const { name, hours, stats } of parts) {
    at += 14;
    page.text(name, LEFT, at, { size: 8.5 });
    page.text(hours, LEFT + 78, at, small);
    if (stats) bandBar(page, stats.bands, LEFT + 170, at - 7, WIDTH - 205, 8);
    page.text(stats ? formatShare(stats.bands.inRange) : "no readings", RIGHT, at, { size: 8.5, bold: !!stats, align: "right" });
  }
  return at + 3;
}

interface Column {
  title: string;
  x: number;
  align?: "right";
}

/** A table's heading row, and the rule under it. */
function columnTitles(page: PdfPage, columns: Column[], y: number, from = LEFT, to = RIGHT): number {
  for (const { title, x, align } of columns) page.text(title, x, y + 8, { size: 7, color: GREY, align });
  page.box(from, y + 12, to - from, 0.75, RULE);
  return y + 12.75;
}

function statsSection(page: PdfPage, { records, timezone, targets }: Report, by: "hour" | "weekday", y: number, room: number): number {
  const rows = (by === "hour" ? statsByHour : statsByWeekday)(records, timezone, targets).map((stats, i) => ({ label: by === "hour" ? formatHour(i, timezone) : formatWeekday(i), stats }));
  const titles = ["In range", "Low", "High", "Average", "SD", "Lowest", "Highest", "Readings"];
  const columns: Column[] = [{ title: by === "hour" ? "Hour" : "Day", x: LEFT }, { title: "Time in range", x: LEFT + 58 }, ...titles.map((title, i): Column => ({ title, x: RIGHT - (titles.length - 1 - i) * 39, align: "right" }))];
  const spans = targetsOverDay(targets, timezone, usableReadings(records));
  /** Whether an hour has the night's target, judged by its middle as on the page. */
  const isNight = (hour: number) => by === "hour" && spans.find((s) => hour * 60 + 30 < s.to)!.isNight;
  const top = heading(page, by === "hour" ? "Statistics by hour" : "Statistics by weekday", `Averages, SD, lowest and highest in mg/dL${by === "hour" && targets.night ? " · shaded: the night's target" : ""}`, y);
  let at = columnTitles(page, columns, top);
  const height = Math.min(15, (y + room - at) / (rows.length + 1));
  const size = Math.min(8, height - 2.5);
  const draw = (label: string, stats: ValueStats | null, bold = false) => {
    const line = at + height / 2 + size * 0.36;
    page.text(label, LEFT, line, { size, bold });
    if (!stats) page.text("no readings", columns[1]!.x, line, { size, color: GREY });
    else {
      bandBar(page, stats.bands, columns[1]!.x, at + height / 2 - 2.5, 162, 5);
      const { bands, mean, sd, min, max, count } = stats;
      const values = [formatShare(bands.inRange), formatShare(bands.veryLow + bands.low), formatShare(bands.high + bands.veryHigh), Math.round(mean), Math.round(sd), min, max, count.toLocaleString("en-US")];
      values.forEach((value, i) => page.text(String(value), columns[i + 2]!.x, line, { size, bold: bold || i === 0 || i === 3, align: "right" }));
    }
    at += height;
  };
  rows.forEach(({ label, stats }, i) => {
    if (isNight(i)) page.box(LEFT - 4, at, WIDTH + 8, height, PANEL);
    draw(label, stats);
    // Every six hours, as on the page: night, morning, afternoon and evening.
    if (by === "weekday" || i % 6 === 5) page.box(LEFT, at - 0.25, WIDTH, 0.5, RULE);
  });
  draw("All", valueStats(usableReadings(records), targets), true);
  return at;
}

function alertsSection(page: PdfPage, { timezone }: Report, { marks, alertsNote, eventsNote, why }: Activity, days: number, y: number, room: number): number {
  const alerts = countMarks(marks, ALERT_KINDS, timezone).filter((r) => r.kind !== "otherAlert" || r.count);
  const events = countMarks(marks, EVENT_KINDS, timezone).filter((r) => r.count);
  const [strip, width] = [LEFT + 132, 262];
  const columns: Column[] = [{ title: "Times", x: RIGHT - 84, align: "right" }, { title: "A day", x: RIGHT - 46, align: "right" }, { title: "Typical", x: RIGHT, align: "right" }];
  const top = heading(page, "Alerts and logged events", "The marks show when in the day each one came, midnight to midnight", y);
  let at = columnTitles(page, columns, top);
  const groups = [
    { title: "Dexcom alerts", rows: alertsNote ? [] : alerts, empty: alertsNote ?? "" },
    { title: "Logged in the Dexcom app", rows: events, empty: eventsNote ?? why.rows.logged[0]! },
  ];
  const height = Math.min(15, (y + room - at) / groups.reduce((sum, { rows }) => sum + 1 + Math.max(1, rows.length), 0));
  const size = Math.min(8, height - 2.5);
  const draw = ({ kind, row, label, count, times, typical }: MarkCount) => {
    const line = at + height / 2 + size * 0.36;
    const reason = count === 0 ? why.kinds[kind as AlertKind]?.[0] : undefined;
    page.text(label, LEFT + 8, line, { size, color: count ? undefined : GREY });
    if (reason) page.text(reason, strip, line, { size, color: GREY });
    else {
      page.box(strip, at + height / 2 - 3.5, width, 7, PANEL, { radius: 1.5 });
      for (const minute of times) page.box(strip + (minute / 1440) * (width - 1.5), at + height / 2 - 3, 1.5, 6, ROWS[row]);
      const aDay = count === 0 || days < 2 ? "–" : count / days < 0.1 ? "<0.1" : (count / days).toFixed(1);
      [String(count), aDay, typical ?? "–"].forEach((value, i) => page.text(value, columns[i]!.x, line, { size, bold: i === 0, align: "right" }));
    }
    at += height;
  };
  for (const { title, rows, empty } of groups) {
    page.text(title, LEFT, at + height / 2 + 3, { size: 7, color: GREY });
    at += height;
    rows.forEach(draw);
    if (rows.length === 0) { page.text(empty, LEFT + 8, at + height / 2 + size * 0.36, { size, color: GREY }); at += height; }
    page.box(LEFT, at - 0.25, WIDTH, 0.5, RULE);
  }
  return at;
}

/** Both periods' numbers and how far apart they are, beside the chart. */
function changesTable(page: PdfPage, rows: ChangeRow[], later: string, x: number, y: number): number {
  const columns: Column[] = [{ title: "Before", x: RIGHT - 96, align: "right" }, { title: later, x: RIGHT - 66, align: "right" }, { title: "Change", x: RIGHT, align: "right" }];
  let at = columnTitles(page, columns, y, x);
  for (const { label, unit, change, format, apart, better } of rows) {
    at += 15;
    const isMore = change.now > change.before;
    page.text(label, x, at - 4.5, { size: 8 });
    if (unit) page.text(unit, x + 3 + textWidth(label, 8), at - 4.5, { size: 6, color: GREY });
    page.text(format(change.before), columns[0]!.x, at - 4.5, { size: 8, color: GREY, align: "right" });
    page.text(format(change.now), columns[1]!.x, at - 4.5, { size: 8, bold: true, align: "right" });
    const shown = apart ?? "same";
    page.text(shown, RIGHT, at - 4.5, { size: 8, bold: !!apart && change.isClear, color: apart && change.isClear ? undefined : GREY, align: "right" });
    if (apart) arrow(page, RIGHT - textWidth(shown, 8, change.isClear) - 6, at - 7.2, isMore, change.isClear && better ? ((better === "more") === isMore ? GOOD : BANDS.high) : GREY, 2.4);
    page.box(x, at - 0.25, RIGHT - x, 0.5, RULE);
  }
  page.text("Changes in grey could be chance.", x, at + 9, { size: 6.5, color: GREY });
  return at + 9;
}

async function chartSection(page: PdfPage, { records, timezone, window }: Report, view: Extract<ReportView, { kind: "chart" }>, y: number, room: number): Promise<number> {
  const { compared } = view;
  let at = y;
  if (compared) {
    const newest = usableReadings(records).reduce((latest, { time }) => Math.max(latest, time), 0);
    const { headline, details } = describeComparison(compared.comparison, timezone, newest, periodNames(compared.before, window));
    page.text(headline, LEFT, at + 9, { size: 11, bold: true });
    at += 14;
    for (const line of wrapText(unbroken(details.join(" ")), WIDTH, 8.5)) page.text(line, LEFT, (at += 11), { size: 8.5 });
    at += 14;
  }
  at = heading(page, view.title, view.caption, at);
  const width = compared ? 346 : WIDTH;
  // It takes the room there is, up to a shape that still looks like a chart.
  const height = Math.min(y + room - at, width * 0.64);
  const picture = await view.draw({ width: Math.round(width / CHART_SCALE), height: Math.round(height / CHART_SCALE) });
  if (!picture) throw new Error("The chart couldn't be drawn");
  page.picture(picture, LEFT, at, width, height);
  return Math.max(at + height, compared ? changesTable(page, changeRows(compared.comparison), laterName(window), LEFT + width + 14, at) : 0);
}

/** A little triangle, pointing up or down. */
function arrow(page: PdfPage, x: number, y: number, isUp: boolean, color: string, size: number) {
  const tip = isUp ? -size : size;
  page.shape([[x - size, y - tip * 0.8], [x + size, y - tip * 0.8], [x, y + tip * 0.8]], color);
}

function star(page: PdfPage, x: number, y: number, color: string, size: number) {
  page.shape(Array.from({ length: 10 }, (_, i) => {
    const [angle, reach] = [(i * Math.PI) / 5, i % 2 ? size * 0.42 : size];
    return [x + reach * Math.sin(angle), y - reach * Math.cos(angle)] as const;
  }), color);
}

const shortDay = (day: number) => new Date(day).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** A square for each day, as on the card: filled when it happened, and for the best day, how much of each was in range. */
function dayStrip(page: PdfPage, { kind, days }: Finding, x: number, y: number, width: number): number {
  const isWeekStart = (i: number) => i > 0 && new Date(days[i]!.day).getDay() === 0;
  const [between, height] = [days.length > 16 ? 1 : 1.5, 8];
  const each = (width - between * (days.length - 1) - 2 * days.filter((_, i) => isWeekStart(i)).length) / days.length;
  let left = x;
  days.forEach(({ state, inRange }, i) => {
    if (i > 0) left += between + (isWeekStart(i) ? 2 : 0);
    if (state === "unknown") page.box(left + 0.25, y + 0.25, each - 0.5, height - 0.5, "#b9c0cb", { radius: 1, line: 0.5 });
    else {
      page.box(left, y, each, height, kind !== "best" && state === "yes" ? KINDS[kind] : "#dde1e7", { radius: 1 });
      if (inRange) page.box(left, y + height * (1 - inRange), each, height * inRange, state === "yes" ? KINDS.best : BEST_PALE, { radius: 1 });
    }
    left += each;
  });
  page.text(shortDay(days[0]!.day), x, y + height + 7.5, { size: 6.5, color: GREY });
  page.text(shortDay(days.at(-1)!.day), x + width, y + height + 7.5, { size: 6.5, color: GREY, align: "right" });
  return y + height + 9;
}

function patternsSection(page: PdfPage, findings: Finding[], y: number): number {
  const top = heading(page, "Patterns", "A square for each day · highs and lows count from 15 minutes", y);
  const gap = 8;
  const width = (WIDTH - gap * (findings.length - 1)) / findings.length;
  const [pad, inner] = [8, width - 16];
  const tiles = findings.map((finding) => ({ finding, headline: wrapText(unbroken(finding.headline), inner - 12, 9, true), details: wrapText(unbroken(finding.details.join(" ")), inner, 8) }));
  const lines = Math.max(...tiles.map(({ headline }) => headline.length));
  const height = 2 * pad + lines * 11 + 21 + Math.max(...tiles.map(({ details }) => details.length)) * 10.5;
  tiles.forEach(({ finding, headline, details }, i) => {
    const x = LEFT + i * (width + gap);
    page.box(x, top, width, height, PANEL, { radius: 4 });
    const color = finding.days.some((d) => d.state === "yes") ? KINDS[finding.kind] : "#a4acb8";
    if (finding.kind === "best") star(page, x + pad + 4, top + pad + 5, color, 4.6);
    else arrow(page, x + pad + 4, top + pad + 5, finding.kind === "high", color, 4);
    headline.forEach((line, n) => page.text(line, x + pad + 12, top + pad + 8 + n * 11, { size: 9, bold: true }));
    const at = dayStrip(page, finding, x + pad, top + pad + lines * 11 + 3, inner);
    details.forEach((line, n) => page.text(line, x + pad, at + 9.5 + n * 10.5, { size: 8 }));
  });
  return top + height;
}

/** The range's dates: "Dec 14 – Dec 28, 2026", with both years when they differ. */
export function reportDates({ start, end }: Report["window"], timezone: TimezoneMode): string {
  const [from, to] = [start, end].map((date) => new Date(parseUtc(date))) as [Date, Date];
  const zone = timezone === "utc" ? { timeZone: "UTC" } : {};
  const year = (d: Date) => d.toLocaleDateString("en-US", { year: "numeric", ...zone });
  const day = (d: Date, hasYear: boolean) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: hasYear ? "numeric" : undefined, ...zone });
  return `${day(from, year(from) !== year(to))} – ${day(to, true)}`;
}

/** Lay the page out and return it as a PDF file. */
export async function makeReport(report: Report): Promise<Uint8Array<ArrayBuffer>> {
  const { view, findings, window, timezone } = report;
  const page = new PdfPage();
  const dates = reportDates(window, timezone);
  const top = summarySection(page, report, header(page, report, dates)) + GAP;
  // The patterns get the room they need, measured on a page that's thrown away, and what's on screen gets the rest.
  const below = findings ? patternsSection(new PdfPage(), findings, 0) + GAP : 0;
  const room = BOTTOM - top - below;
  const end = view.kind === "chart" ? await chartSection(page, report, view, top, room)
    : view.kind === "stats" ? statsSection(page, report, view.by, top, room)
    : alertsSection(page, report, view.activity, view.days, top, room);
  if (findings) patternsSection(page, findings, end + GAP);

  const saved = new Date().toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  page.box(LEFT, 760, WIDTH, 0.75, RULE);
  page.text(`Dexcom EGV Tester · saved ${saved}`, LEFT, 771, { size: 7, color: GREY });
  return page.save(`Glucose report, ${dates}`);
}
