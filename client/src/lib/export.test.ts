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
const { exportChartPng, exportCsv, exportJson, NOT_IN_PNG, TOUCH_MARKS } = await import("./export");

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
      exportJson(data, "sandbox");

      const json = capturedBlobContent[0];
      const parsed = JSON.parse(json);
      expect(parsed.records).toHaveLength(2);
      expect(parsed.userId).toBe("test-user");
    });

    it("creates blob with JSON mime type", () => {
      exportJson({ records: [] }, "sandbox");
      expect(capturedBlobType).toBe("application/json;charset=utf-8;");
    });

    it("triggers download", () => {
      exportJson({ records: [] }, "production");
      expect(mockClick).toHaveBeenCalledOnce();
    });

    it("formats JSON with indentation", () => {
      exportJson({ key: "value" }, "sandbox");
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
});
