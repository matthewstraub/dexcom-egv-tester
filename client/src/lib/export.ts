import type { TargetRange, TimezoneMode } from "../../../shared/const";
import { parseUtc } from "./glucose";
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
 * Export the raw API response as a JSON file.
 */
export function exportJson(data: unknown, env: string) {
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: "application/json;charset=utf-8;" });
  downloadBlob(blob, `dexcom-egvs_${env}_${fileTimestamp()}.json`);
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

/**
 * Export the chart as a PNG image using the SVG inside the chart container.
 * Adds a header with date range, start/end dates, and average glucose.
 *
 * It saves whatever is drawn at that moment, so finish the chart first
 * (`ChartHandle.finish`).
 */
export async function exportChartPng(
  chartContainerRef: HTMLDivElement | null,
  env: string,
  meta?: ChartExportMeta
): Promise<boolean> {
  if (!chartContainerRef) return false;

  const svgElement = chartContainerRef.querySelector("svg");
  if (!svgElement) return false;

  try {
    // Clone the SVG to avoid modifying the original
    const clonedSvg = svgElement.cloneNode(true) as SVGSVGElement;

    // Get the actual rendered dimensions
    const bbox = svgElement.getBoundingClientRect();
    const chartWidth = bbox.width;
    const chartHeight = bbox.height;

    // Set explicit dimensions on the cloned SVG
    clonedSvg.setAttribute("width", String(chartWidth));
    clonedSvg.setAttribute("height", String(chartHeight));

    clonedSvg.querySelectorAll(TOUCH_MARKS).forEach((el) => el.remove());
    clonedSvg.querySelectorAll(`.${NOT_IN_PNG}`).forEach((el) => el.remove());

    // Add a dark background to the SVG
    const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    bgRect.setAttribute("width", "100%");
    bgRect.setAttribute("height", "100%");
    bgRect.setAttribute("fill", "#1a1b26");
    clonedSvg.insertBefore(bgRect, clonedSvg.firstChild);

    // Text is only laid out while it's in the page, so the copy goes in beside
    // the original. It's out again before the browser next paints.
    let labels: ChartText[];
    svgElement.after(clonedSvg);
    try {
      labels = takeText(clonedSvg);
    } finally {
      clonedSvg.remove();
    }

    // Serialize the SVG
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(clonedSvg);
    const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const svgUrl = URL.createObjectURL(svgBlob);

    // Render to canvas at 2x resolution for crisp output
    const scale = 2;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;

    return new Promise<boolean>((resolve) => {
      const img = new Image();
      img.onload = () => {
        // Laid out only now, so it's measured in the same font it's drawn in,
        // and before the canvas gets its size, which depends on it
        const header =
          meta &&
          layOutChartHeader(meta, chartWidth, (text, font) => {
            ctx.font = font;
            return ctx.measureText(text).width;
          });
        const headerHeight = header ? header.height : 0;
        const totalWidth = chartWidth;
        const totalHeight = chartHeight + headerHeight;
        canvas.width = totalWidth * scale;
        canvas.height = totalHeight * scale;
        ctx.scale(scale, scale);

        // Draw dark background for entire canvas
        ctx.fillStyle = "#1a1b26";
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
        ctx.drawImage(img, 0, headerHeight, chartWidth, chartHeight);
        URL.revokeObjectURL(svgUrl);

        // Draw its text back where it was
        for (const { text, x, y, matrix: m, font, fill } of labels) {
          ctx.save();
          ctx.translate(0, headerHeight);
          ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
          ctx.font = font;
          ctx.fillStyle = fill;
          ctx.fillText(text, x, y);
          ctx.restore();
        }

        canvas.toBlob((blob) => {
          if (blob) {
            downloadBlob(blob, `dexcom-chart_${env}_${fileTimestamp()}.png`);
            resolve(true);
          } else {
            resolve(false);
          }
        }, "image/png");
      };
      img.onerror = () => {
        URL.revokeObjectURL(svgUrl);
        resolve(false);
      };
      img.src = svgUrl;
    });
  } catch (err) {
    console.error("Chart export failed:", err);
    return false;
  }
}
