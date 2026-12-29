import type { TargetRange, TimezoneMode } from "../../../shared/const";
import type { ChartHandle } from "@/hooks/useFinishableChart";
import { parseUtc } from "./glucose";
import type { Picture } from "./pdf";
import { formatDateTime, getLocalTimezoneAbbr } from "./timezone";

interface EgvRecord {
  recordId: string;
  systemTime: string;
  displayTime: string;
  value: number | null;
  status: string | null;
  trend: string | null;
  trendRate: number | null;
  unit: string;
  rateUnit: string;
  displayDevice: string;
  transmitterGeneration: string;
  transmitterId?: string;
  displayApp?: string;
  transmitterTicks?: number;
  /** "share" for live readings spliced in from Dexcom Share; official otherwise. */
  source?: "official" | "share";
}

/**
 * Trigger a file download in the browser.
 */
function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Generate a filename-safe timestamp string.
 */
function fileTimestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

/**
 * Export EGV records as a CSV file.
 */
export function exportCsv(
  records: EgvRecord[],
  timezone: TimezoneMode,
  env: string,
  startDate: string,
  endDate: string
) {
  const headers = [
    "systemTime",
    "displayTime",
    "displayTime_formatted",
    "value",
    "unit",
    "trend",
    "trendRate",
    "rateUnit",
    "status",
    "displayDevice",
    "displayApp",
    "transmitterGeneration",
    "transmitterId",
    "recordId",
    // Last, so tools reading earlier columns by position keep working.
    "source",
  ];

  const rows = records.map((r) => {
    const formatted = formatDateTime(r.systemTime, timezone);
    return [
      r.systemTime,
      r.displayTime,
      formatted,
      r.value ?? "",
      r.unit,
      r.trend ?? "",
      r.trendRate ?? "",
      r.rateUnit,
      r.status ?? "",
      r.displayDevice,
      r.displayApp ?? "",
      r.transmitterGeneration,
      r.transmitterId ?? "",
      r.recordId,
      r.source ?? "official",
    ]
      .map((v) => {
        const str = String(v);
        // Escape fields that contain commas, quotes, or newlines
        if (str.includes(",") || str.includes('"') || str.includes("\n")) {
          return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
      })
      .join(",");
  });

  const csv = [headers.join(","), ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  downloadBlob(blob, `dexcom-egvs_${env}_${fileTimestamp()}.csv`);
}

/**
 * Export a raw API response as a JSON file. `path` is what was asked for, as in "egvs".
 */
export function exportJson(data: unknown, path: string, env: string) {
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: "application/json;charset=utf-8;" });
  downloadBlob(blob, `dexcom-${path}_${env}_${fileTimestamp()}.json`);
}

/**
 * The line and dots that mark the reading under a finger or the mouse. They're
 * left out of the PNG: the box that says what they mean isn't part of the SVG,
 * and a finger leaves them behind, even one that was only scrolling past.
 */
export const TOUCH_MARKS = ".recharts-tooltip-cursor, .recharts-active-dot";

/** Class for parts of a chart that only mean something while it's on screen, like the current time. The PNG leaves them out too. */
export const NOT_IN_PNG = "not-in-png";

/** A piece of the chart's text: where the page put it, and how it looks. */
interface ChartText {
  text: string;
  /** The start of its baseline, in its own coordinates. */
  x: number;
  y: number;
  /** From those coordinates, which may be tilted, to the chart's. */
  matrix: DOMMatrix;
  font: string;
  fill: string;
}

/**
 * Take the text out of a copy of the chart, for the canvas to draw instead. An
 * SVG drawn through an <img> can't use the page's web fonts, so any text left in
 * it would be saved in the browser's default serif. The canvas can use them.
 */
function takeText(svg: SVGSVGElement): ChartText[] {
  const taken = Array.from(svg.querySelectorAll<SVGTextContentElement>("text, tspan"))
    .filter((el) => el.childElementCount === 0 && el.getNumberOfChars() > 0)
    .map((el) => {
      const { x, y } = el.getStartPositionOfChar(0);
      const style = window.getComputedStyle(el);
      return {
        text: el.textContent ?? "",
        x,
        y,
        matrix: el.getCTM()!,
        font: `${style.fontWeight} ${style.fontSize} ${style.fontFamily}, 'Courier New', monospace`,
        fill: style.fill,
      };
    });
  svg.querySelectorAll("text").forEach((el) => el.remove());
  return taken;
}

export interface ChartExportMeta {
  /** The chart's name, as in "Glucose Timeline". */
  title: string;
  startDate: string;
  endDate: string;
  timezone: TimezoneMode;
  avgGlucose: number | null;
  /** What the average is judged by. */
  target: TargetRange;
  recordCount: number;
  /** How many of the records are live Dexcom Share readings. */
  liveCount?: number;
  env: string;
  /** The earlier period, when the chart shows two. Its line is the dashed one. */
  comparedWith?: { startDate: string; endDate: string; avgGlucose: number; recordCount: number };
  /** What the chart's lines are, if its title doesn't say it all. */
  note?: string;
}

/** Between the PNG header's two dates, and between its other facts. Its lines can break at these. */
const ARROW = "  \u2192  ";
export const DOT = "  \u00B7  ";

/**
 * The text lines of the PNG header. The window arrives as UTC without a "Z"
 * ("2026-10-13T00:41:00"), straight from the date inputs. It must be parsed as
 * UTC: JavaScript reads that form as local time, which shifted the printed
 * start and end by the UTC offset (4 hours in EDT).
 */
export function chartHeaderText(meta: ChartExportMeta) {
  const before = meta.comparedWith;
  const window = ({ startDate, endDate }: { startDate: string; endDate: string }) =>
    [startDate, endDate].map((date) => formatDateTime(new Date(parseUtc(date)), meta.timezone)).join(ARROW);
  const diffDays = (parseUtc(meta.endDate) - parseUtc(meta.startDate)) / (1000 * 60 * 60 * 24);
  const rangeLabel = diffDays < 1 ? `${(diffDays * 24).toFixed(1)} hours` : `${diffDays.toFixed(1)} days`;
  const tzLabel = meta.timezone === "utc" ? "UTC" : getLocalTimezoneAbbr();
  return {
    title: `${meta.title} (${tzLabel})`,
    avg: meta.avgGlucose !== null ? `Avg: ${Math.round(meta.avgGlucose)} mg/dL${before ? `, before ${Math.round(before.avgGlucose)}` : ""}` : null,
    // The chart's legend isn't in the image, so these say which line is which.
    window: (before ? "Solid: " : "") + window(meta),
    earlier: before ? "Dashed: " + window(before) : null,
    stats: [
      `Range: ${rangeLabel}${before ? " each" : ""}`,
      `${meta.recordCount.toLocaleString()} ${before ? `and ${before.recordCount.toLocaleString()} ` : ""}records${meta.liveCount ? ` (${meta.liveCount} live)` : ""}`,
      meta.env === "production" ? "Production" : "Sandbox",
    ].join(DOT),
    note: meta.note ?? null,
  };
}

const HEADER_PADDING = 24;
const HEADER_FONTS = {
  title: "bold 16px 'Fira Code', 'Courier New', monospace",
  avg: "bold 15px 'Fira Code', 'Courier New', monospace",
  details: "12px 'Fira Code', 'Courier New', monospace",
};

/**
 * Where each piece of the PNG header goes on a chart `width` wide. With enough
 * room that's three lines: the title, with the average at the far right, then
 * the dates, then the counts, and one more for a note. On a phone the average
 * moves under the title, and the others break between facts, never inside one.
 * Where one fact alone is too wide, as a UTC date is at 320px, `scale` is how
 * much smaller to draw it all.
 */
export function layOutChartHeader(
  meta: ChartExportMeta,
  width: number,
  measure: (text: string, font: string) => number
) {
  const text = chartHeaderText(meta);
  const room = width - 2 * HEADER_PADDING;

  /** Break a line at its separators, where it would be too wide. `mark` stays behind at a break. */
  const wrap = (line: string, separator: string, mark = "") => {
    const [first, ...rest] = line.split(separator);
    const lines = [first];
    for (const fact of rest) {
      const last = lines.length - 1;
      const longer = lines[last] + separator + fact;
      if (measure(longer, HEADER_FONTS.details) <= room) {
        lines[last] = longer;
      } else {
        lines[last] += mark;
        lines.push(fact);
      }
    }
    return lines;
  };

  let y = 28;
  const pieces = [{ text: text.title, x: HEADER_PADDING, y, font: HEADER_FONTS.title, fill: "#c0caf5" }];
  if (meta.avgGlucose !== null && text.avg) {
    const avgWidth = measure(text.avg, HEADER_FONTS.avg);
    const beside = measure(text.title, HEADER_FONTS.title) + HEADER_PADDING + avgWidth <= room;
    if (!beside) y += 22;
    pieces.push({
      text: text.avg,
      x: beside ? width - HEADER_PADDING - avgWidth : HEADER_PADDING,
      y,
      font: HEADER_FONTS.avg,
      fill: meta.avgGlucose < meta.target.low ? "#f7768e" : meta.avgGlucose <= meta.target.high ? "#9ece6a" : "#e0af68",
    });
  }
  y += 22;
  const windows = [text.window, text.earlier].flatMap((line) => (line === null ? [] : wrap(line, ARROW, ARROW.trimEnd())));
  const facts = [text.stats, text.note].flatMap((line) => (line === null ? [] : wrap(line, DOT)));
  for (const line of [...windows, ...facts]) {
    pieces.push({ text: line, x: HEADER_PADDING, y, font: HEADER_FONTS.details, fill: "#565f89" });
    y += 18;
  }

  const widest = Math.max(...pieces.map((piece) => measure(piece.text, piece.font)));
  const scale = Math.min(1, width / (widest + 2 * HEADER_PADDING));
  // It ends 12px below the last line, on a whole pixel so the chart under it stays sharp.
  return { pieces, scale, height: Math.ceil((y - 6) * scale) };
}

/** A copy of a chart, with its text apart for the canvas to draw. */
interface ChartCopy {
  svg: string;
  labels: ChartText[];
  width: number;
  height: number;
}

/**
 * Copy the chart in a box as it's drawn at that moment, on a background. So
 * finish the chart first (`ChartHandle.finish`). `recolor` changes the colours
 * named in some text. Null if the box has no chart.
 */
function copyChart(box: HTMLDivElement, background: string, recolor = (text: string) => text): ChartCopy | null {
  const original = box.querySelector("svg");
  if (!original) return null;
  const { width, height } = original.getBoundingClientRect();
  const copy = original.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));

  copy.querySelectorAll(TOUCH_MARKS).forEach((el) => el.remove());
  copy.querySelectorAll(`.${NOT_IN_PNG}`).forEach((el) => el.remove());

  const backdrop = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  backdrop.setAttribute("width", "100%");
  backdrop.setAttribute("height", "100%");
  backdrop.setAttribute("fill", background);
  copy.insertBefore(backdrop, copy.firstChild);

  // Text is only laid out while it's in the page, so the copy goes in beside
  // the original. It's out again before the browser next paints.
  original.after(copy);
  let labels: ChartText[];
  try {
    labels = takeText(copy).map((label) => ({ ...label, fill: recolor(label.fill) }));
  } finally {
    copy.remove();
  }
  return { svg: recolor(new XMLSerializer().serializeToString(copy)), labels, width, height };
}

/** Load an SVG as an image. */
function loadSvg(svg: string): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("The chart couldn't be drawn")); };
    image.src = url;
  });
}

/** Draw a copied chart `top` down a canvas, and its text back where it was. */
function drawCopy(ctx: CanvasRenderingContext2D, image: HTMLImageElement, { labels, width, height }: ChartCopy, top: number) {
  ctx.drawImage(image, 0, top, width, height);
  for (const { text, x, y, matrix: m, font, fill } of labels) {
    ctx.save();
    ctx.translate(0, top);
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.font = font;
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
    ctx.restore();
  }
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

const PNG_BACKGROUND = "#1a1b26";
const PAPER = "#ffffff";

/**
 * Export the chart in a box as a PNG image, at twice its size on screen so it's
 * sharp, under a header with the date range, average glucose and so on.
 */
export async function exportChartPng(
  chartContainerRef: HTMLDivElement | null,
  env: string,
  meta?: ChartExportMeta
): Promise<boolean> {
  if (!chartContainerRef) return false;
  try {
    const copy = copyChart(chartContainerRef, PNG_BACKGROUND);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!copy || !ctx) return false;
    const image = await loadSvg(copy.svg);

    // Laid out only now, so it's measured in the same font it's drawn in,
    // and before the canvas gets its size, which depends on it
    const header =
      meta &&
      layOutChartHeader(meta, copy.width, (text, font) => {
        ctx.font = font;
        return ctx.measureText(text).width;
      });
    const headerHeight = header ? header.height : 0;
    const totalWidth = copy.width;
    const totalHeight = copy.height + headerHeight;
    const scale = 2;
    canvas.width = totalWidth * scale;
    canvas.height = totalHeight * scale;
    ctx.scale(scale, scale);

    // Draw dark background for entire canvas
    ctx.fillStyle = PNG_BACKGROUND;
    ctx.fillRect(0, 0, totalWidth, totalHeight);

    // Draw header if metadata provided
    if (header) {
      ctx.save();
      ctx.scale(header.scale, header.scale);
      for (const { text, x, y, font, fill } of header.pieces) {
        ctx.font = font;
        ctx.fillStyle = fill;
        ctx.fillText(text, x, y);
      }
      ctx.restore();

      // Separator line
      const padding = HEADER_PADDING * header.scale;
      ctx.strokeStyle = "#2a2b3d";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padding, headerHeight - 4);
      ctx.lineTo(totalWidth - padding, headerHeight - 4);
      ctx.stroke();
    }

    // Draw chart below header
    drawCopy(ctx, image, copy, headerHeight);

    const blob = await toBlob(canvas, "image/png");
    if (blob) downloadBlob(blob, `dexcom-chart_${env}_${fileTimestamp()}.png`);
    return blob !== null;
  } catch (err) {
    console.error("Chart export failed:", err);
    return false;
  }
}

/**
 * Colours chosen for the dark page, as they should be on white paper: greys
 * change sides, so what's nearly white here is nearly black there, and the
 * others only get darker.
 */
export function forPaper(text: string): string {
  return text.replace(/oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/g, (_, lightness: string, chroma: string, hue: string) => {
    const l = Number(lightness);
    const isGrey = Number(chroma) < 0.06;
    const onPaper = !isGrey ? 0.82 * l : l < 0.35 ? 1.2 - 1.1 * l : 0.78 - 0.55 * l;
    return `oklch(${Number(Math.min(1, onPaper).toFixed(3))} ${chroma} ${hue})`;
  });
}

/** Picture dots for each pixel of the chart: over 300 to an inch on paper. */
const PAPER_SCALE = 3;
/** Recharts takes a label at the right edge to be a little narrower than this font draws it, so on paper it gets these px more. */
const LABEL_SPILL_PX = 4;

/** The chart as a picture for white paper, drawn at this size in px whatever its size on screen. Null if there's nothing to draw. */
export async function chartOnPaper(chart: ChartHandle, size: { width: number; height: number }): Promise<Picture | null> {
  const { width, height } = size;
  const copy = chart.copyAt({ width: width - LABEL_SPILL_PX, height }, (box) => copyChart(box, PAPER, forPaper));
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!copy || !ctx) return null;
  const image = await loadSvg(copy.svg);
  canvas.width = Math.round(width * PAPER_SCALE);
  canvas.height = Math.round(height * PAPER_SCALE);
  ctx.scale(PAPER_SCALE, PAPER_SCALE);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);
  drawCopy(ctx, image, copy, 0);
  const blob = await toBlob(canvas, "image/jpeg", 0.92);
  return blob && { bytes: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
}

/** Save a finished page as a PDF file. */
export function exportPdf(file: Uint8Array<ArrayBuffer>, env: string) {
  downloadBlob(new Blob([file], { type: "application/pdf" }), `dexcom-report_${env}_${fileTimestamp()}.pdf`);
}
