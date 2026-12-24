import { describe, expect, it } from "vitest";
import { bandGradientOffset, DRAW_MS, drawTimings, excursionGradientOffset, yAxisDomain, yAxisTicks } from "./chartAxis";

describe("yAxisDomain", () => {
  it("uses the configured range when every reading fits", () => {
    expect(yAxisDomain({ min: 40, max: 350 }, [72, 140, 301])).toEqual([40, 350]);
  });

  it("widens to fit readings outside it rather than clipping them", () => {
    expect(yAxisDomain({ min: 70, max: 300 }, [55, 140, 384])).toEqual([55, 384]);
  });

  it("copes with no readings", () => {
    expect(yAxisDomain({ min: 40, max: 350 }, [])).toEqual([40, 350]);
  });
});

describe("yAxisTicks", () => {
  it("labels the default range every 50", () => {
    expect(yAxisTicks(40, 350)).toEqual([50, 100, 150, 200, 250, 300, 350]);
  });

  it("uses finer steps for a narrow range and coarser ones for a wide one", () => {
    expect(yAxisTicks(60, 200)).toEqual([75, 100, 125, 150, 175, 200]);
    expect(yAxisTicks(0, 500)).toEqual([0, 100, 200, 300, 400, 500]);
  });

  it("never puts a tick outside the range", () => {
    for (const [lo, hi] of [[40, 400], [55, 384], [12, 163]] as const) {
      for (const t of yAxisTicks(lo, hi)) {
        expect(t).toBeGreaterThanOrEqual(lo);
        expect(t).toBeLessThanOrEqual(hi);
      }
    }
  });
});

describe("excursionGradientOffset", () => {
  it("switches where the threshold falls between the extremes", () => {
    // Area for highs spans 260 (top) to 160 (bottom); 180 is 80% of the way down.
    expect(excursionGradientOffset([160, 220, 260], 180)).toBeCloseTo(0.8, 10);
    // Area for lows spans 220 down to 60; 80 is 0.875 of the way down.
    expect(excursionGradientOffset([60, 140, 220], 80)).toBeCloseTo(0.875, 10);
  });

  it("fills everything when every reading is beyond a high threshold", () => {
    expect(excursionGradientOffset([200, 240], 180)).toBe(1);
  });

  it("fills nothing above a high threshold no reading reaches", () => {
    expect(excursionGradientOffset([100, 150], 180)).toBe(0);
  });

  it("fills everything below a low threshold when every reading is under it", () => {
    // Fill runs from the offset to the bottom, so 0 means all of it.
    expect(excursionGradientOffset([50, 70], 80)).toBe(0);
  });

  it("copes with a flat line on the threshold", () => {
    expect(excursionGradientOffset([180, 180], 180)).toBe(0);
    expect(excursionGradientOffset([], 180)).toBe(0);
  });
});

describe("bandGradientOffset", () => {
  it("changes colour where the limit crosses the band", () => {
    // A band from 220 down to 60: 180 is a quarter of the way down, 80 is seven eighths.
    expect(bandGradientOffset(220, 60, 180)).toBeCloseTo(0.25, 10);
    expect(bandGradientOffset(220, 60, 80)).toBeCloseTo(0.875, 10);
  });

  it("stays on the band's edge when the limit is above or below all of it", () => {
    expect(bandGradientOffset(150, 100, 180)).toBe(0);
    expect(bandGradientOffset(150, 100, 80)).toBe(1);
    expect(bandGradientOffset(260, 200, 180)).toBe(1);
    expect(bandGradientOffset(70, 60, 80)).toBe(0);
  });

  it("copes with a band of no height", () => {
    expect(bandGradientOffset(200, 200, 180)).toBe(1);
    expect(bandGradientOffset(120, 120, 180)).toBe(0);
  });
});

describe("drawTimings", () => {
  const MIN = 60_000;
  const point = (minute: number, kind: "official" | "live" | "seam") => ({
    time: minute * MIN,
    value: kind === "live" ? null : 100,
    liveValue: kind === "official" ? null : 100,
  });

  it("starts the live tail exactly when the official line finishes", () => {
    // 23 hours official, then an hour of live readings.
    const points = [
      ...Array.from({ length: 276 }, (_, i) => point(i * 5, "official")),
      point(1380, "seam"),
      ...Array.from({ length: 12 }, (_, i) => point(1385 + i * 5, "live")),
    ];
    const { official, live } = drawTimings(points);
    expect(official.begin).toBe(0);
    expect(live.begin).toBe(official.duration);
    expect(official.duration + live.duration).toBe(DRAW_MS);
    // The official line covers most of the chart, so it gets most of the time.
    expect(official.duration).toBeGreaterThan(live.duration * 5);
    expect(official.easing).toBe("linear");
  });

  it("sweeps the shading in once the whole line is drawn", () => {
    const both = [point(0, "official"), point(5, "seam"), point(10, "live")];
    const officialOnly = [point(0, "official"), point(5, "official")];
    for (const points of [both, officialOnly]) {
      const { official, live, shading } = drawTimings(points);
      expect(shading.begin).toBe(Math.max(official.begin + official.duration, live.begin + live.duration));
      expect(shading.duration).toBeGreaterThan(0);
    }
  });

  it("keeps the default animation when there's only one series", () => {
    const officialOnly = [point(0, "official"), point(5, "official")];
    expect(drawTimings(officialOnly).official).toEqual({ begin: 0, duration: DRAW_MS, easing: "ease" });
    const liveOnly = [point(0, "live"), point(5, "live")];
    expect(drawTimings(liveOnly).live).toEqual({ begin: 0, duration: DRAW_MS, easing: "ease" });
  });

  it("gives each series a visible share however lopsided the split", () => {
    const tinyOfficial = [point(0, "official"), point(1, "seam"), point(600, "live")];
    const { official, live } = drawTimings(tinyOfficial);
    expect(official.duration).toBeGreaterThanOrEqual(300);
    expect(live.duration).toBeGreaterThanOrEqual(150);
  });
});
