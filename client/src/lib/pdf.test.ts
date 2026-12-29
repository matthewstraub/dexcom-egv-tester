import { describe, expect, it } from "vitest";
import { PAGE_HEIGHT, PAGE_WIDTH, PdfPage, textWidth, wrapText } from "./pdf";

const latin = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");
const file = (draw: (page: PdfPage) => void, title = "A page") => {
  const page = new PdfPage();
  draw(page);
  return latin(page.save(title));
};
/** What's drawn, one step to a line. */
const steps = (pdf: string) => /^4 0 obj\n<<\/Length \d+>>\nstream\n(.*?)\nendstream/ms.exec(pdf)![1]!.split("\n");
const said = (pdf: string) => Array.from(pdf.matchAll(/<([0-9a-f]*)> Tj/g), ([, codes]) => (codes!.match(/../g) ?? []).map((c) => String.fromCharCode(parseInt(c, 16))).join(""));
const picture = { bytes: new Uint8Array([0xff, 0xd8, 0, 10, 13, 255, 62, 62, 0xff, 0xd9]), width: 20, height: 10 };

describe("the file", () => {
  const pdf = file((page) => {
    page.text("Hello", 40, 50, { size: 10 });
    page.picture(picture, 40, 100, 200, 100);
    page.picture(picture, 40, 300, 100, 50);
  });

  it("has its table of contents where it says, with every part where the table says", () => {
    const table = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)![1]);
    expect(pdf.slice(table, table + 5)).toBe("xref\n");
    const [, count, ...entries] = pdf.slice(table).split("trailer")[0]!.split("\n").slice(0, -1);
    expect(entries).toHaveLength(10);
    expect(count).toBe("0 10");
    // A reader counts on each line being 20 bytes.
    expect(new Set(entries.map((line) => line.length + 1))).toEqual(new Set([20]));
    entries.slice(1).forEach((line, i) => expect(pdf.slice(Number(line.slice(0, 10)))).toMatch(new RegExp(`^${i + 1} 0 obj\\n<<`)));
    expect(pdf).toContain("<</Size 10/Root 1 0 R/Info 7 0 R>>");
  });

  it("gives each stream its real length, and pictures come through untouched", () => {
    const streams = Array.from(pdf.matchAll(/\/Length (\d+)>>\nstream\n/g), (m) => ({ length: Number(m[1]), start: m.index + m[0].length }));
    expect(streams).toHaveLength(3);
    for (const { length, start } of streams) expect(pdf.slice(start + length, start + length + 11)).toBe("\nendstream\n");
    for (const { length, start } of streams.slice(1)) expect(pdf.slice(start, start + length)).toBe(latin(picture.bytes));
    expect(pdf).toContain("/Width 20/Height 10/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode");
  });

  it("starts as other programs expect, and finds its fonts and pictures", () => {
    expect(pdf.startsWith("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj")).toBe(true);
    const part = (name: string) => new RegExp(`\\n${new RegExp(`/${name} (\\d+) 0 R`).exec(pdf)![1]} 0 obj\\n<<([^>]*)`).exec(pdf)![1];
    expect(part("Regular")).toContain("/BaseFont/Helvetica/");
    expect(part("Bold")).toContain("/BaseFont/Helvetica-Bold/");
    expect([part("Picture1"), part("Picture2")]).toEqual(Array(2).fill(expect.stringContaining("/Subtype/Image")));
  });

  it("is one letter-size page", () => {
    expect([PAGE_WIDTH / 72, PAGE_HEIGHT / 72]).toEqual([8.5, 11]);
    expect(pdf).toContain("/MediaBox[0 0 612 792]");
    expect(pdf).toContain("/Type/Pages/Count 1/Kids[3 0 R]");
  });

  it("has a title, with any letters", () => {
    expect(file(() => {}, "A–é")).toContain("/Title<feff0041201300e9>");
  });
});

describe("drawing", () => {
  it("measures from the top left, though PDF counts from the bottom", () => {
    expect(steps(file((page) => page.text("Hi", 40, 50, { size: 10, color: "#ff8000" })))).toEqual(["BT /Regular 10 Tf 1 0.5 0 rg 40 742 Td <4869> Tj ET"]);
    expect(steps(file((page) => page.text("Hi", 40, 50, { size: 10, bold: true })))).toEqual(["BT /Bold 10 Tf 0.08 0.09 0.12 rg 40 742 Td <4869> Tj ET"]);
    expect(steps(file((page) => page.box(10, 20, 30, 40, "#000000")))).toEqual(["0 0 0 rg 10 732 30 40 re f"]);
    expect(steps(file((page) => page.box(10, 20, 30, 40, "#000000", { line: 0.5 })))).toEqual(["0 0 0 RG 0.5 w 10 732 30 40 re S"]);
    expect(steps(file((page) => page.shape([[10, 20], [30, 20], [20, 40]], "#ffffff")))).toEqual(["1 1 1 rg 10 772 m 30 772 l 20 752 l h f"]);
    expect(steps(file((page) => page.picture(picture, 40, 100, 200, 100)))).toEqual(["q 200 0 0 100 40 592 cm /Picture1 Do Q"]);
  });

  it("rounds corners inside the box, and closes the shape", () => {
    const [step] = steps(file((page) => page.box(100, 100, 50, 20, "#000000", { radius: 10 })));
    const points = Array.from(step!.matchAll(/([\d.]+) ([\d.]+)(?= [mlc]| [\d.]+ [\d.]+)/g), ([, x, y]) => [Number(x), Number(y)]);
    for (const [x, y] of points) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(150); expect(y).toBeLessThanOrEqual(692); }
    expect(step).toMatch(/^0 0 0 rg 110 692 m 140 692 l .* c 150 682 l .* c 110 672 l .* c 100 682 l .* c h f$/);
  });

  it("cuts off what's drawn inside a box, and only that", () => {
    const drawn = steps(file((page) => { page.inside(10, 10, 20, 20, 0, () => page.box(0, 0, 5, 5, "#000000")); page.box(1, 1, 1, 1, "#000000"); }));
    expect(drawn).toEqual(["q 10 762 20 20 re W n", "0 0 0 rg 0 787 5 5 re f", "Q", "0 0 0 rg 1 790 1 1 re f"]);
  });

  it("puts text on either side of a point, or around it", () => {
    const at = (align: "left" | "center" | "right") => Number(/rg ([\d.]+) /.exec(steps(file((page) => page.text("Hello", 100, 50, { size: 10, align })))[0]!)![1]);
    expect([at("left"), at("center"), at("right")]).toEqual([100, 88.61, 77.22]);
  });
});

describe("text", () => {
  it("is as wide as Helvetica draws it", () => {
    // H 722, e 556, l 222 twice, o 556, and in bold 722, 556, 278 twice, 611.
    expect(textWidth("Hello", 10)).toBeCloseTo(22.78, 10);
    expect(textWidth("Hello", 10, true)).toBeCloseTo(24.45, 10);
    expect(textWidth("", 10)).toBe(0);
    expect(textWidth("~", 1000)).toBe(584);
    expect(textWidth("80–180 · x", 10)).toBeCloseTo((5 * 5.56) + 5.56 + 2 * 2.78 + 2.78 + 5, 10);
  });

  it("writes the app's own signs, and never one the font lacks", () => {
    const write = (text: string) => said(file((page) => page.text(text, 0, 0, { size: 10 })))[0];
    expect(write("80–180 · 14 days’ worth…")).toBe("80\x96180 \xb7 14 days\x92 worth\x85");
    expect(write("7\u2060–\u20609\u00a0PM, 3:15\u202fPM")).toBe("7\x969 PM, 3:15 PM");
    expect(write("goal ≤36%")).toBe("goal at most 36%");
    expect(write("goal ≥ 70%")).toBe("goal at least 70%");
    expect(write("déc. ↑ 日")).toBe("dec. ? ?");
    expect(write("(a) \\ <b>")).toBe("(a) \\ <b>");
  });

  it("breaks between words, and nowhere else", () => {
    const text = "High on most evenings, 7:30–9:30\u00a0PM, and on some mornings";
    for (const width of [70, 90, 120, 400]) {
      const lines = wrapText(text, width, 9, true);
      expect(lines.join(" ")).toBe(text);
      for (const line of lines) if (line.includes(" ")) expect(textWidth(line, 9, true)).toBeLessThanOrEqual(width);
      expect(lines.some((line) => line.includes("7:30–9:30\u00a0PM"))).toBe(true);
    }
    expect(wrapText(text, 400, 9, true)).toEqual([text]);
    expect(wrapText("one", 1, 9)).toEqual(["one"]);
  });
});
