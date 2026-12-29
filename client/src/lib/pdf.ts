/**
 * A one-page PDF, letter size, with text, plain shapes and pictures. It's written
 * by hand because that's all the report needs (report.ts), and the libraries for
 * it are many times the size of this.
 *
 * Sizes are in points, 72 to an inch, and measured from the top left. PDF itself
 * counts up from the bottom, which `PdfPage` takes care of.
 */

export const PAGE_WIDTH = 612;
export const PAGE_HEIGHT = 792;

/** How wide " " to "~" are in Helvetica, in thousandths of the text's size. Every PDF reader has that font, so it isn't in the file. */
const REGULAR = "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584".split(" ").map(Number);
const BOLD = "278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584".split(" ").map(Number);
/** The other characters the app's words have: their codes in PDF's Latin alphabet, and how wide they are in both weights. */
const OTHERS: Record<string, [code: number, regular: number, bold: number]> = {
  "\u2013": [150, 556, 556], "\u2014": [151, 1000, 1000], "\u00b7": [183, 278, 278], "\u2019": [146, 222, 278], "\u2026": [133, 1000, 1000],
};

/** Text as this font can write it: without accents, special spaces or signs it lacks. */
function plain(text: string): string {
  return text
    .replace(/[\u00a0\u202f]/g, " ").replace(/\u2060/g, "").replace(/\u2264 ?/g, "at most ").replace(/\u2265 ?/g, "at least ")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^ -~\u2013\u2014\u00b7\u2019\u2026]/g, "?");
}

export function textWidth(text: string, size: number, bold = false): number {
  let sum = 0;
  for (const c of plain(text)) sum += OTHERS[c]?.[bold ? 2 : 1] ?? (bold ? BOLD : REGULAR)[c.charCodeAt(0) - 32]!;
  return (sum * size) / 1000;
}

/** Break text between words so no line is wider than `width`. A no-break space stays unbroken. */
export function wrapText(text: string, width: number, size: number, bold = false): string[] {
  const lines: string[] = [];
  for (const word of text.replace(/\u2060/g, "").split(" ")) {
    const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && textWidth(longer, size, bold) <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

export interface TextStyle {
  size: number;
  bold?: boolean;
  /** "#rrggbb" */
  color?: string;
  /** Which end of the text `x` is. */
  align?: "left" | "center" | "right";
}

/** A JPEG. */
export interface Picture {
  bytes: Uint8Array;
  width: number;
  height: number;
}

const INK = "#14181f";
const round = (n: number) => String(Math.round(n * 100) / 100);
const rgb = (hex: string) => [1, 3, 5].map((i) => round(parseInt(hex.slice(i, i + 2), 16) / 255)).join(" ");
const hex = (codes: number[]) => codes.map((c) => c.toString(16).padStart(2, "0")).join("");

export class PdfPage {
  private readonly drawing: string[] = [];
  private readonly pictures: Picture[] = [];

  /** One line of text, with its letters standing on `y`. */
  text(text: string, x: number, y: number, { size, bold = false, color = INK, align = "left" }: TextStyle) {
    const left = x - (align === "left" ? 0 : textWidth(text, size, bold) / (align === "center" ? 2 : 1));
    const codes = Array.from(plain(text), (c) => OTHERS[c]?.[0] ?? c.charCodeAt(0));
    this.drawing.push(`BT /${bold ? "Bold" : "Regular"} ${round(size)} Tf ${rgb(color)} rg ${round(left)} ${round(PAGE_HEIGHT - y)} Td <${hex(codes)}> Tj ET`);
  }

  private outline(x: number, y: number, width: number, height: number, radius: number): string {
    const [left, right, top, bottom] = [x, x + width, PAGE_HEIGHT - y, PAGE_HEIGHT - y - height];
    if (!radius) return `${round(left)} ${round(bottom)} ${round(width)} ${round(height)} re`;
    // A quarter circle as a curve: its handles are this far from the corner.
    const near = radius * 0.4477;
    const curve = (...points: number[]) => `${points.map(round).join(" ")} c`;
    return [
      `${round(left + radius)} ${round(top)} m ${round(right - radius)} ${round(top)} l`, curve(right - near, top, right, top - near, right, top - radius),
      `${round(right)} ${round(bottom + radius)} l`, curve(right, bottom + near, right - near, bottom, right - radius, bottom),
      `${round(left + radius)} ${round(bottom)} l`, curve(left + near, bottom, left, bottom + near, left, bottom + radius),
      `${round(left)} ${round(top - radius)} l`, curve(left, top - near, left + near, top, left + radius, top), "h",
    ].join(" ");
  }

  /** A filled box, or with `line`, only its edge. */
  box(x: number, y: number, width: number, height: number, color: string, { radius = 0, line = 0 } = {}) {
    this.drawing.push(line
      ? `${rgb(color)} RG ${round(line)} w ${this.outline(x, y, width, height, radius)} S`
      : `${rgb(color)} rg ${this.outline(x, y, width, height, radius)} f`);
  }

  /** A filled shape. */
  shape(points: ReadonlyArray<readonly [x: number, y: number]>, color: string) {
    this.drawing.push(`${rgb(color)} rg ${points.map(([x, y], i) => `${round(x)} ${round(PAGE_HEIGHT - y)} ${i ? "l" : "m"}`).join(" ")} h f`);
  }

  /** Whatever `draw` draws, cut off at the edges of a rounded box. */
  inside(x: number, y: number, width: number, height: number, radius: number, draw: () => void) {
    this.drawing.push(`q ${this.outline(x, y, width, height, radius)} W n`);
    draw();
    this.drawing.push("Q");
  }

  picture(picture: Picture, x: number, y: number, width: number, height: number) {
    this.pictures.push(picture);
    this.drawing.push(`q ${round(width)} 0 0 ${round(height)} ${round(x)} ${round(PAGE_HEIGHT - y - height)} cm /Picture${this.pictures.length} Do Q`);
  }

  /** The finished file. */
  save(title: string): Uint8Array<ArrayBuffer> {
    const parts: Uint8Array[] = [];
    const starts: number[] = [];
    let length = 0;
    const add = (part: string | Uint8Array) => {
      const bytes = typeof part === "string" ? Uint8Array.from(part, (c) => c.charCodeAt(0)) : part;
      parts.push(bytes);
      length += bytes.length;
    };
    const object = (entries: string, stream?: string | Uint8Array) => {
      starts.push(length);
      add(`${starts.length} 0 obj\n<<${entries}${stream === undefined ? "" : `/Length ${stream.length}`}>>\n`);
      if (stream !== undefined) { add("stream\n"); add(stream); add("\nendstream\n"); }
      add("endobj\n");
    };

    // The second line tells other programs that this isn't a text file.
    add("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
    object("/Type/Catalog/Pages 2 0 R/Lang(en-US)/ViewerPreferences<</DisplayDocTitle true>>");
    object("/Type/Pages/Count 1/Kids[3 0 R]");
    object(`/Type/Page/Parent 2 0 R/MediaBox[0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}]/Contents 4 0 R/Resources<</Font<</Regular 5 0 R/Bold 6 0 R>>/XObject<<${this.pictures.map((_, i) => `/Picture${i + 1} ${8 + i} 0 R`).join("")}>>>>`);
    object("", this.drawing.join("\n"));
    for (const font of ["Helvetica", "Helvetica-Bold"]) object(`/Type/Font/Subtype/Type1/BaseFont/${font}/Encoding/WinAnsiEncoding`);
    object(`/Title<${hex([0xfe, 0xff, ...Array.from(title, (c) => c.charCodeAt(0)).flatMap((c) => [c >> 8, c & 255])])}>/Creator(Dexcom EGV Tester)`);
    for (const { bytes, width, height } of this.pictures) object(`/Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode`, bytes);

    const table = length;
    add(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n${starts.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`);
    add(`trailer\n<</Size ${starts.length + 1}/Root 1 0 R/Info 7 0 R>>\nstartxref\n${table}\n%%EOF\n`);

    const file = new Uint8Array(length);
    let at = 0;
    for (const part of parts) { file.set(part, at); at += part.length; }
    return file;
  }
}
