import { describe, expect, it, vi, beforeEach } from "vitest";

// We need to set up DOM mocks before importing the module
// since the test environment is "node"

let capturedBlobContent: string[] = [];
let capturedBlobType: string = "";
const mockClick = vi.fn();
const mockAppendChild = vi.fn();
const mockRemoveChild = vi.fn();

// Mock DOM APIs. Only URL's two static methods are stubbed: the URL class
// itself must stay real, because the test runner constructs URLs while
// loading modules. Replacing the whole global made `await import` below
// throw "URL is not a constructor" under Vitest 5.
vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:mock-url");
vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

const OriginalBlob = globalThis.Blob;
vi.stubGlobal(
  "Blob",
  class MockBlob extends OriginalBlob {
    constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
      super(parts, options);
      capturedBlobContent = (parts || []).map((p) => String(p));
      capturedBlobType = options?.type || "";
    }
  }
);

vi.stubGlobal("document", {
  createElement: vi.fn(() => ({
    href: "",
    download: "",
    click: mockClick,
    style: {},
  })),
  body: {
    appendChild: mockAppendChild,
    removeChild: mockRemoveChild,
  },
});

// Now import the module after mocks are in place
const { chartOnPaper, exportChartPng, exportCsv, exportJson, exportPdf, forPaper, NOT_IN_PNG, TOUCH_MARKS } = await import("./export");

const sampleRecords = [
  {
    recordId: "abc-123",
    systemTime: "2024-01-15T12:00:00Z",
    displayTime: "2024-01-15T07:00:00-05:00",
    value: 120,
    status: null,
    trend: "flat",
    trendRate: 0.5,
    unit: "mg/dL",
    rateUnit: "mg/dL/min",
    displayDevice: "iOS",
    transmitterGeneration: "g7",
    displayApp: "G7",
    transmitterId: "tx-001",
  },
  {
    recordId: "def-456",
    systemTime: "2024-01-15T12:05:00Z",
    displayTime: "2024-01-15T07:05:00-05:00",
    value: 135,
    status: null,
    trend: "fortyFiveUp",
    trendRate: 1.2,
    unit: "mg/dL",
    rateUnit: "mg/dL/min",
    displayDevice: "iOS",
    transmitterGeneration: "g7",
    displayApp: "G7",
    transmitterId: "tx-001",
  },
];

describe("export utilities", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedBlobContent = [];
    capturedBlobType = "";
  });

  describe("exportCsv", () => {
    it("generates CSV with correct headers", () => {
      exportCsv(sampleRecords, "utc", "sandbox", "2024-01-15T00:00:00", "2024-01-15T23:59:59");

      expect(capturedBlobContent.length).toBe(1);
      const csv = capturedBlobContent[0];
      const lines = csv.split("\n");

      expect(lines[0]).toBe(
        "systemTime,displayTime,displayTime_formatted,value,unit,trend,trendRate,rateUnit,status,displayDevice,displayApp,transmitterGeneration,transmitterId,recordId,source"
      );
    });

    it("labels each row with its source, official by default", () => {
      const live = { ...sampleRecords[0], recordId: "share-1", source: "share" as const };
      exportCsv([...sampleRecords, live], "utc", "production", "2024-01-15T00:00:00", "2024-01-15T23:59:59");
      const rows = capturedBlobContent[0].split("\n").slice(1);
      expect(rows.map((r: string) => r.split(",").at(-1))).toEqual(["official", "official", "share"]);
    });

    it("generates correct number of data rows", () => {
      exportCsv(sampleRecords, "utc", "sandbox", "2024-01-15T00:00:00", "2024-01-15T23:59:59");

      const csv = capturedBlobContent[0];
      const lines = csv.split("\n");
      // 1 header + 2 data rows
      expect(lines.length).toBe(3);
    });

    it("includes correct values in data rows", () => {
      exportCsv(sampleRecords, "utc", "sandbox", "2024-01-15T00:00:00", "2024-01-15T23:59:59");

      const csv = capturedBlobContent[0];
      const lines = csv.split("\n");
      const firstRow = lines[1];

      expect(firstRow).toContain("2024-01-15T12:00:00Z");
      expect(firstRow).toContain("120");
      expect(firstRow).toContain("mg/dL");
      expect(firstRow).toContain("flat");
      expect(firstRow).toContain("abc-123");
    });

    it("creates blob with CSV mime type", () => {
      exportCsv(sampleRecords, "utc", "sandbox", "2024-01-15T00:00:00", "2024-01-15T23:59:59");
      expect(capturedBlobType).toBe("text/csv;charset=utf-8;");
    });

    it("triggers download", () => {
      exportCsv(sampleRecords, "utc", "sandbox", "2024-01-15T00:00:00", "2024-01-15T23:59:59");
      expect(mockClick).toHaveBeenCalledOnce();
      expect(mockAppendChild).toHaveBeenCalledOnce();
      expect(mockRemoveChild).toHaveBeenCalledOnce();
    });

    it("handles null values gracefully", () => {
      const recordsWithNulls = [
        {
          ...sampleRecords[0],
          value: null,
          status: null,
          trend: null,
          trendRate: null,
        },
      ];

      exportCsv(recordsWithNulls, "utc", "sandbox", "2024-01-15T00:00:00", "2024-01-15T23:59:59");

      const csv = capturedBlobContent[0];
      const lines = csv.split("\n");
      expect(lines.length).toBe(2);
    });
  });

  describe("exportJson", () => {
    it("creates blob with JSON content", () => {
      const data = { records: sampleRecords, userId: "test-user" };
      exportJson(data, "egvs", "sandbox");

      const json = capturedBlobContent[0];
      const parsed = JSON.parse(json);
      expect(parsed.records).toHaveLength(2);
      expect(parsed.userId).toBe("test-user");
    });

    it("creates blob with JSON mime type", () => {
      exportJson({ records: [] }, "egvs", "sandbox");
      expect(capturedBlobType).toBe("application/json;charset=utf-8;");
    });

    it("triggers download", () => {
      exportJson({ records: [] }, "egvs", "production");
      expect(mockClick).toHaveBeenCalledOnce();
    });

    it("is named after what was asked for", () => {
      const names: string[] = [];
      const link = { click() { names.push(this.download); }, download: "", href: "" };
      vi.stubGlobal("document", { ...document, createElement: () => link });
      for (const path of ["egvs", "dataRange", "alerts"]) exportJson({}, path, "production");
      exportPdf(new Uint8Array([1]), "sandbox");
      expect(names.map((name) => name.replace(/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d/, "TIME"))).toEqual(["dexcom-egvs_production_TIME.json", "dexcom-dataRange_production_TIME.json", "dexcom-alerts_production_TIME.json", "dexcom-report_sandbox_TIME.pdf"]);
      expect(capturedBlobType).toBe("application/pdf");
    });

    it("formats JSON with indentation", () => {
      exportJson({ key: "value" }, "egvs", "sandbox");
      const json = capturedBlobContent[0];
      expect(json).toContain("\n");
      expect(json).toContain("  ");
    });
  });

  describe("exportChartPng", () => {
    // An SVG drawn through an <img> can't use the page's web fonts, so any text
    // left in it is saved in Times.
    it("leaves no text, touch marks or screen-only parts in the SVG, and draws the text on the canvas in the page's font", async () => {
      const did: string[] = [];
      const text = (textContent: string, x: number) => ({
        textContent,
        childElementCount: 0,
        getNumberOfChars: () => textContent.length,
        getStartPositionOfChar: () => ({ x, y: 300 }),
        getCTM: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
        remove: () => did.push(`take out ${textContent}`),
      });
      const texts = [text("12 AM", 40), text("3 AM", 140)];
      const marks = [{ remove: () => did.push("take out a touch mark") }];
      const screenOnly = [{ remove: () => did.push("take out the Now line") }];
      const copy = { setAttribute() {}, insertBefore() {}, querySelectorAll: (selector: string) => (selector === TOUCH_MARKS ? marks : selector === `.${NOT_IN_PNG}` ? screenOnly : selector.startsWith("text") ? texts : []), remove: () => did.push("copy out of the page") };
      const svg = { cloneNode: () => copy, getBoundingClientRect: () => ({ width: 900, height: 320 }), after: () => did.push("copy into the page") };
      const ctx = {
        font: "", scale() {}, fillRect() {}, save() {}, restore() {}, translate() {}, transform() {},
        drawImage: () => did.push("draw the SVG"),
        fillText: (t: string, x: number, y: number) => did.push(`write ${t} at ${x},${y} in ${ctx.font}`),
      };
      const canvas = { getContext: () => ctx, toBlob: (done: (b: Blob) => void) => done(new Blob()) };
      vi.stubGlobal("document", { ...document, createElementNS: () => ({ setAttribute() {} }), createElement: (tag: string) => (tag === "canvas" ? canvas : { click: mockClick }) });
      vi.stubGlobal("window", { getComputedStyle: () => ({ fontWeight: "400", fontSize: "11px", fontFamily: '"Fira Code"', fill: "gray" }) });
      vi.stubGlobal("XMLSerializer", class { serializeToString() { did.push("save the SVG"); return ""; } });
      vi.stubGlobal("Image", class { onload = () => {}; set src(_: string) { this.onload(); } });

      expect(await exportChartPng({ querySelector: () => svg } as unknown as HTMLDivElement, "sandbox")).toBe(true);
      const font = `400 11px "Fira Code", 'Courier New', monospace`;
      expect(did).toEqual([
        "take out a touch mark", "take out the Now line", "copy into the page", "take out 12 AM", "take out 3 AM", "copy out of the page",
        "save the SVG", "draw the SVG", `write 12 AM at 40,300 in ${font}`, `write 3 AM at 140,300 in ${font}`,
      ]);
      expect(mockClick).toHaveBeenCalledOnce();
    });

    it("makes the image taller for a phone's longer header, and moves the chart and its text down to match", async () => {
      const save = async (width: number) => {
        const label = { textContent: "12 AM", childElementCount: 0, getNumberOfChars: () => 5, getStartPositionOfChar: () => ({ x: 40, y: 300 }), getCTM: () => ({}), remove() {} };
        const copy = { setAttribute() {}, insertBefore() {}, querySelectorAll: () => [label], remove() {} };
        const svg = { cloneNode: () => copy, getBoundingClientRect: () => ({ width, height: 320 }), after() {} };
        const top: Record<string, number> = {};
        const ctx = {
          scale() {}, fillRect() {}, save() {}, restore() {}, transform() {}, fillText() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
          measureText: (t: string) => ({ width: t.length * 8 }),
          drawImage: (_: unknown, _x: number, y: number) => (top.chart = y),
          translate: (_: number, y: number) => (top.text = y),
        };
        const canvas = { width: 0, height: 0, getContext: () => ctx, toBlob: (done: (b: Blob) => void) => done(new Blob()) };
        vi.stubGlobal("document", { ...document, createElementNS: () => ({ setAttribute() {} }), createElement: (tag: string) => (tag === "canvas" ? canvas : { click: mockClick }) });
        vi.stubGlobal("window", { getComputedStyle: () => ({}) });
        vi.stubGlobal("XMLSerializer", class { serializeToString() { return ""; } });
        vi.stubGlobal("Image", class { onload = () => {}; set src(_: string) { this.onload(); } });
        const meta = { title: "Glucose Timeline", startDate: "2026-10-13T00:41:00", endDate: "2026-10-27T00:41:00", target: { low: 80, high: 180 }, timezone: "utc", avgGlucose: 132, recordCount: 4019, liveCount: 13, env: "production" } as const;
        await exportChartPng({ querySelector: () => svg } as unknown as HTMLDivElement, "production", meta);
        return { image: [canvas.width, canvas.height], ...top };
      };
      expect(await save(900)).toEqual({ image: [1800, 800], chart: 80, text: 80 });
      expect(await save(300)).toEqual({ image: [600, 952], chart: 156, text: 156 });
    });
  });

  describe("the chart on paper", () => {
    it("turns greys round and darkens the rest, so all of it shows on white", () => {
      const lightness = (color: string) => Number(/oklch\(([\d.]+)/.exec(forPaper(color))![1]);
      // The card, the grid, then the axis, quiet text and the median.
      expect([0.19, 0.25, 0.45, 0.58, 0.88].map((l) => lightness(`oklch(${l} 0.02 264)`))).toEqual([0.991, 0.925, 0.532, 0.461, 0.296]);
      expect(forPaper("oklch(0.72 0.15 180)")).toBe("oklch(0.59 0.15 180)");
      expect(lightness("oklch(0.1 0.01 264)")).toBe(1);
    });

    it("changes every colour in some text, and nothing else in it", () => {
      expect(forPaper('<path stroke="oklch(0.75 0.15 60)" fill="none"/><path fill="oklch(0.5 0.21 25)" d="M0.75 0.15"/><rect fill="#ffffff"/>')).toBe(
        '<path stroke="oklch(0.615 0.15 60)" fill="none"/><path fill="oklch(0.41 0.21 25)" d="M0.75 0.15"/><rect fill="#ffffff"/>');
    });

    it("is copied at the size of the page, on white, in three times as many dots", async () => {
      const label = { textContent: "12 AM", childElementCount: 0, getNumberOfChars: () => 5, getStartPositionOfChar: () => ({ x: 40, y: 300 }), getCTM: () => ({}), remove() {} };
      const backdrop: Record<string, string> = {};
      const copy = { setAttribute() {}, insertBefore() {}, querySelectorAll: () => [label], remove() {} };
      const svg = { cloneNode: () => copy, getBoundingClientRect: () => size, after() {} };
      let size = { width: 300, height: 320 };
      const written: string[] = [];
      const drawn: unknown[] = [];
      const ctx = {
        scale() {}, save() {}, restore() {}, translate() {}, transform() {}, fillStyle: "", fillText() { written.push(ctx.fillStyle); },
        fillRect: (...at: number[]) => drawn.push([ctx.fillStyle, ...at]), drawImage: (_: unknown, ...at: number[]) => drawn.push(["chart", ...at]),
      };
      const made: unknown[] = [];
      const canvas = { width: 0, height: 0, getContext: () => ctx, toBlob: (done: (b: Blob) => void, ...how: unknown[]) => (made.push(...how), done(new OriginalBlob(["jpeg"]))) };
      vi.stubGlobal("document", { ...document, createElementNS: () => ({ setAttribute: (name: string, value: string) => (backdrop[name] = value) }), createElement: () => canvas });
      vi.stubGlobal("window", { getComputedStyle: () => ({ fill: "oklch(0.45 0.02 264)" }) });
      vi.stubGlobal("XMLSerializer", class { serializeToString() { return ""; } });
      vi.stubGlobal("Image", class { onload = () => {}; set src(_: string) { this.onload(); } });
      const chart = { copyAt: (asked: typeof size, take: (box: unknown) => unknown) => { size = asked; try { return take({ querySelector: () => svg }); } finally { size = { width: 300, height: 320 }; } } };

      const picture = await chartOnPaper(chart as never, { width: 782, height: 460 });
      expect([picture!.width, picture!.height, canvas.width, canvas.height]).toEqual([2346, 1380, 2346, 1380]);
      expect(new TextDecoder().decode(picture!.bytes)).toBe("jpeg");
      expect(made).toEqual(["image/jpeg", 0.92]);
      expect(backdrop.fill).toBe("#ffffff");
      // The chart stops 4px short of the edge, where its last label can run over it.
      expect(drawn).toEqual([["#ffffff", 0, 0, 782, 460], ["chart", 0, 0, 778, 460]]);
      expect(written).toEqual(["oklch(0.532 0.02 264)"]);
      expect(await chartOnPaper({ copyAt: () => null } as never, { width: 782, height: 460 })).toBeNull();
    });
  });
});
