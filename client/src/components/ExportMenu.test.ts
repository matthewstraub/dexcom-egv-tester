import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChartHandle } from "@/hooks/useFinishableChart";

/** Each line of the menu that was drawn last, and whether the menu locks the page. */
let lines: Array<{ disabled?: boolean; onSelect: () => void }> = [];
let isModal: boolean | undefined;
const plain = (tag: string) => ({ children }: { children: ReactNode }) => createElement(tag, null, children);
// The real ones draw nothing until they're opened in a browser.
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ modal, children }: { modal?: boolean; children: ReactNode }) => ((isModal = modal), createElement("div", null, children)),
  DropdownMenuTrigger: plain("nav"),
  DropdownMenuContent: plain("ul"),
  DropdownMenuItem: ({ children, disabled, onSelect }: { children: ReactNode; disabled?: boolean; onSelect: () => void }) => (lines.push({ disabled, onSelect }), createElement("li", null, children)),
}));
const { ExportMenu } = await import("./ExportMenu");
const { JsonViewer } = await import("./JsonViewer");

const chart = (extra?: string) => ({ current: { extra } as ChartHandle });
const [onSaveImage, onSaveReadings, onSavePage] = [vi.fn(), vi.fn(), vi.fn()];
const menu = (more: Partial<Parameters<typeof ExportMenu>[0]> = {}) => {
  lines = [];
  return renderToStaticMarkup(createElement(ExportMenu, { chart: chart(), whyNoChart: "Statistics has no chart", hasTable: false, disabled: false, onSaveImage, onSaveReadings, onSavePage, ...more }));
};
/** What each line says. */
const said = (markup: string) => Array.from(markup.matchAll(/<li>.*?<\/li>/g), ([line]) => line.replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());

describe("the download menu", () => {
  beforeEach(() => vi.clearAllMocks());

  it("offers the chart, the readings and a page to print", () => {
    expect(said(menu())).toEqual(["Image of this chart PNG", "All readings in this range CSV, for a spreadsheet", "Page to print PDF, one letter-size page"]);
    expect(lines.map((line) => !!line.disabled)).toEqual([false, false, false]);
  });

  it("saves what was chosen", () => {
    menu();
    const saves = [onSaveImage, onSaveReadings, onSavePage];
    lines.forEach((line, i) => {
      line.onSelect();
      expect(saves.map((save) => save.mock.calls.length)).toEqual(saves.map((_, j) => (j <= i ? 1 : 0)));
    });
  });

  it("says when the image has something it doesn't always have", () => {
    expect(said(menu({ chart: chart("with the day you picked") }))[0]).toBe("Image of this chart PNG, with the day you picked");
  });

  it("says why there's no image in a view without a chart, and still has the rest", () => {
    const markup = menu({ chart: { current: null }, hasTable: true });
    expect(said(markup)[0]).toBe("Image of this chart Statistics has no chart");
    expect(said(markup)[2]).toBe("Page to print PDF, one letter-size page");
    expect(lines.map((line) => !!line.disabled)).toEqual([true, false, false]);
  });

  it("has no page to print when the view has nothing to put on it", () => {
    const markup = menu({ chart: { current: null }, whyNoChart: "There's no chart to save yet" });
    expect(said(markup)[2]).toBe("Page to print There&#x27;s no chart to save yet");
    expect(lines.map((line) => !!line.disabled)).toEqual([true, false, true]);
  });

  it("has a name for screen readers, can be off while readings load, and leaves the page scrolling", () => {
    const button = (markup: string) => /<button[^>]*>/.exec(markup)![0];
    expect(button(menu())).toContain('aria-label="Download"');
    expect(button(menu())).not.toContain("disabled=\"\"");
    expect(button(menu({ disabled: true }))).toContain("disabled=\"\"");
    expect(isModal).toBe(false);
  });
});

describe("a raw response", () => {
  it("says what it is, and can be copied or downloaded", () => {
    const markup = renderToStaticMarkup(createElement(JsonViewer, { data: { records: [] }, path: "alerts", env: "production", startCollapsed: true }));
    const words = markup.replace(/<svg.*?<\/svg>/g, "").replace(/<!-- -->/g, "").replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
    expect(words).toBe("|Response — GET /v3/users/self/alerts (production)|Copy|Download|");
    expect(markup).toContain('aria-label="Copy"');
    expect(markup).toContain('aria-label="Download as JSON"');
  });
});
