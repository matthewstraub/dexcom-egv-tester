import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Activity, Mark } from "@/lib/activity";
import { ActivityView } from "./ActivityView";

const why: Activity["why"] = {
  rows: { low: ["No low alerts"], high: ["No high alerts"], other: ["No other alerts"], logged: ["Nothing logged in the Dexcom app", "Nothing logged"] },
  kinds: { high: ["Alert set at 250, highest was 240", "Never above 250"], rise: ["Alert is off"] },
};
const high: Mark = { id: "1", kind: "high", row: "high", label: "High", time: Date.UTC(2026, 0, 4, 12), end: null, acknowledged: null, amount: null, value: null };
/** The text of each cell, by the row's name. A name or explanation with a shorter form has that first. */
function counts(activity: Partial<Activity>) {
  const all = { marks: [], glucoseAt: () => null, why, ...activity };
  const markup = renderToStaticMarkup(createElement(ActivityView, { layout: "counts", timezone: "utc", days: 14, activity: all }));
  const cells = Array.from(markup.matchAll(/<tr.*?<\/tr>/gs), ([row]) => Array.from(row.matchAll(/<t[hd].*?<\/t[hd]>/gs), ([cell]) => cell.replace(/<[^>]*>/g, "|").split("|").filter(Boolean).join(" / ")));
  return Object.fromEntries(cells.map(([name, ...rest]) => [name, rest]));
}

describe("the counts", () => {
  it("say why an alert has none, in place of its numbers, where that's known", () => {
    const rows = counts({});
    expect(rows["High / High"]).toEqual(["Never above 250 / Alert set at 250, highest was 240"]);
    expect(rows["Rising fast / Rising fast"]).toEqual(["Alert is off / Alert is off"]);
    expect(rows["Low / Low"]).toEqual(["", "0", "–", "–"]);
    expect(rows).toHaveProperty("Nothing logged in the Dexcom app");
  });

  it("count the ones there are, and don't explain what couldn't be loaded", () => {
    expect(counts({ marks: [high] })["High / High"]).toEqual(["", "1", "&lt;0.1", "–"]);
    const rows = counts({ alertsNote: "Alerts not loaded", eventsNote: "Events not loaded" });
    expect(Object.keys(rows)).toEqual(expect.arrayContaining(["Alerts not loaded", "Events not loaded"]));
    expect(JSON.stringify(rows)).not.toMatch(/250|off|Nothing logged/);
  });
});
