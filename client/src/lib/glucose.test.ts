import { describe, expect, it } from "vitest";
import { TARGETS_DEFAULT } from "../../../shared/const";
import { bandRange, getGlucoseColor, GLUCOSE_BANDS, glucoseBand, parseUtc } from "./glucose";

const { day } = TARGETS_DEFAULT;
const RED = getGlucoseColor(40, day);
const GREEN = getGlucoseColor(120, day);
const AMBER = getGlucoseColor(200, day);

describe("getGlucoseColor", () => {
  it("shows every low in red, urgent or not", () => {
    for (const v of [40, 53, 54, 62, 79]) expect(getGlucoseColor(v, day)).toBe(RED);
  });

  it("shows 80–180 in green and 181–250 in amber", () => {
    for (const v of [80, 120, 180]) expect(getGlucoseColor(v, day)).toBe(GREEN);
    for (const v of [181, 212, 250]) expect(getGlucoseColor(v, day)).toBe(AMBER);
  });

  it("shows very high readings in red", () => {
    expect(getGlucoseColor(251, day)).toBe(RED);
    expect(getGlucoseColor(400, day)).toBe(RED);
  });

  it("follows another target, but keeps the limits for very low and very high", () => {
    const target = { low: 90, high: 150 };
    const values = [53, 54, 89, 90, 150, 151, 250, 251];
    expect(values.map((v) => glucoseBand(v, target))).toEqual(["veryLow", "low", "low", "inRange", "inRange", "high", "high", "veryHigh"]);
    expect(values.map((v) => getGlucoseColor(v, target))).toEqual([RED, RED, RED, GREEN, GREEN, AMBER, AMBER, RED]);
  });

  it("uses a neutral colour for a missing value", () => {
    const missing = getGlucoseColor(null, day);
    expect([RED, GREEN, AMBER]).not.toContain(missing);
  });
});

describe("bandRange", () => {
  it("gives each band's limits, but only for the outer two where day and night differ", () => {
    const target = { low: 70, high: 160 };
    const night = { low: 90, high: 150, from: 22, to: 6, timeZone: "UTC" };
    const ranges = (targets: Parameters<typeof bandRange>[1]) => GLUCOSE_BANDS.map(({ band }) => bandRange(band, targets));
    expect(ranges({ day: target, night: null })).toEqual(["<54", "54–69", "70–160", "161–250", ">250"]);
    expect(ranges({ day: target, night })).toEqual(["<54", null, null, null, ">250"]);
  });
});

describe("parseUtc", () => {
  it("reads a timestamp with no designator as UTC", () => {
    expect(parseUtc("2026-10-13T00:41:00")).toBe(Date.UTC(2026, 9, 13, 0, 41));
  });

  it("respects an explicit Z or offset", () => {
    expect(parseUtc("2026-10-13T00:41:00Z")).toBe(Date.UTC(2026, 9, 13, 0, 41));
    expect(parseUtc("2026-10-12T20:41:00-04:00")).toBe(Date.UTC(2026, 9, 13, 0, 41));
  });
});
