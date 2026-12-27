import type { SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHART_RANGE_DEFAULT, TARGETS_DEFAULT, type GlucoseTargets } from "@shared/const";

// A controllable stand-in for the app_settings table; no real database is used.
const db = vi.hoisted(() => ({
  available: true,
  /** Each saved setting's value, by name. */
  rows: {} as Record<string, string>,
  selectError: null as Error | null,
  upserts: [] as Array<{ values: unknown; update: unknown }>,
}));
vi.mock("./db", () => ({
  getDb: async () =>
    db.available
      ? {
          select: () => ({
            from: () => ({
              where: (condition: SQL) => ({
                limit: async () => {
                  if (db.selectError) throw db.selectError;
                  const name = String(new MySqlDialect().sqlToQuery(condition).params[0]);
                  return name in db.rows ? [{ name, value: db.rows[name] }] : [];
                },
              }),
            }),
          }),
          insert: () => ({
            values: (values: unknown) => ({
              onDuplicateKeyUpdate: async (update: unknown) => void db.upserts.push({ values, update }),
            }),
          }),
        }
      : null,
}));

import { appRouter } from "./routers";
import { chartRangeSchema, getChartRange, getTargets, saveChartRange, saveTargets, targetsSchema } from "./settings";
import { createAdminContext, createMockContext, createViewerContext } from "./testHelpers";
import { targetsProblem } from "../client/src/lib/targets";

beforeEach(() => {
  db.available = true;
  db.rows = {};
  db.selectError = null;
  db.upserts = [];
});

describe("chartRangeSchema", () => {
  it("accepts a sensible range", () => {
    expect(chartRangeSchema.safeParse({ min: 40, max: 350 }).success).toBe(true);
  });

  it.each([
    [{ min: 200, max: 220 }, "too narrow"],
    [{ min: 300, max: 100 }, "upside down"],
    [{ min: -10, max: 300 }, "below zero"],
    [{ min: 40, max: 600 }, "above 500"],
    [{ min: 40.5, max: 350 }, "not whole numbers"],
  ])("rejects %j (%s)", (range) => {
    expect(chartRangeSchema.safeParse(range).success).toBe(false);
  });
});

describe("getChartRange", () => {
  it("uses the default when nothing has been saved", async () => {
    expect(await getChartRange()).toEqual(CHART_RANGE_DEFAULT);
  });

  it("returns the saved range", async () => {
    db.rows.chartRange = JSON.stringify({ min: 50, max: 300 });
    expect(await getChartRange()).toEqual({ min: 50, max: 300 });
  });

  it("falls back to the default for a value that's unreadable or invalid", async () => {
    db.rows.chartRange = "{not json";
    expect(await getChartRange()).toEqual(CHART_RANGE_DEFAULT);
    db.rows.chartRange = JSON.stringify({ min: 300, max: 310 });
    expect(await getChartRange()).toEqual(CHART_RANGE_DEFAULT);
  });

  it("falls back to the default if the table can't be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    db.selectError = new Error("Table 'app_settings' doesn't exist");
    expect(await getChartRange()).toEqual(CHART_RANGE_DEFAULT);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("uses the default without a database", async () => {
    db.available = false;
    expect(await getChartRange()).toEqual(CHART_RANGE_DEFAULT);
  });
});

describe("saveChartRange", () => {
  it("stores the range as JSON, inserting or updating the one row", async () => {
    expect(await saveChartRange({ min: 50, max: 300 })).toEqual({ min: 50, max: 300 });
    expect(db.upserts).toEqual([
      { values: { name: "chartRange", value: '{"min":50,"max":300}' }, update: { set: { value: '{"min":50,"max":300}' } } },
    ]);
  });

  it("refuses without a database", async () => {
    db.available = false;
    await expect(saveChartRange({ min: 50, max: 300 })).rejects.toThrow(/database isn't available/);
  });
});

const night = { low: 90, high: 150, from: 22, to: 6, timeZone: "America/Los_Angeles" };
const TARGETS: GlucoseTargets = { day: { low: 70, high: 170 }, night };

describe("targetsSchema", () => {
  it("accepts one target all day, or another at night on either side of midnight", () => {
    for (const targets of [TARGETS, { ...TARGETS, night: null }, { ...TARGETS, night: { ...night, from: 0, to: 7 } }, TARGETS_DEFAULT]) {
      expect(targetsSchema.safeParse(targets)).toEqual({ success: true, data: targets });
    }
  });

  it.each<[unknown, string]>([
    [{ day: { low: 59, high: 180 }, night: null }, "too near very low"],
    [{ day: { low: 80, high: 241 }, night: null }, "too near very high"],
    [{ day: { low: 120, high: 139 }, night: null }, "too narrow"],
    [{ day: { low: 180, high: 80 }, night: null }, "upside down"],
    [{ day: { low: 80.5, high: 180 }, night: null }, "not whole numbers"],
    [{ day: TARGETS.day }, "nothing about the night"],
    [{ ...TARGETS, night: { ...night, high: 100 } }, "a night too narrow"],
    [{ ...TARGETS, night: { ...night, to: 22 } }, "a night with no length"],
    [{ ...TARGETS, night: { ...night, from: 24 } }, "no such hour"],
    [{ ...TARGETS, night: { ...night, timeZone: "Pacific" } }, "no such time zone"],
  ])("rejects %j (%s)", (targets) => {
    expect(targetsSchema.safeParse(targets).success).toBe(false);
  });

  it("agrees with the control about what can be saved", () => {
    const limits = [59, 60, 79, 80, 80.5, 99, 100, 180, 220, 221, 240, 241];
    for (const low of limits) for (const high of limits) for (const to of [6, 22]) {
      for (const targets of [{ day: { low, high }, night: null }, { day: { low, high }, night: { ...night, to } }, { day: TARGETS.day, night: { ...night, low, high, to } }]) {
        expect([targets, targetsSchema.safeParse(targets).success]).toEqual([targets, targetsProblem(targets) === null]);
      }
    }
  });
});

describe("getTargets and saveTargets", () => {
  it("returns the saved targets, or the default for none, or for ones that are unreadable or invalid", async () => {
    expect(await getTargets()).toEqual(TARGETS_DEFAULT);
    db.rows.glucoseTargets = JSON.stringify(TARGETS);
    expect(await getTargets()).toEqual(TARGETS);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const value of ["{not json", "null", "{}", JSON.stringify({ ...TARGETS, night: { ...night, timeZone: "Pacific" } })]) {
      db.rows.glucoseTargets = value;
      expect(await getTargets()).toEqual(TARGETS_DEFAULT);
    }
    warn.mockRestore();
  });

  it("stores them as JSON in a row of their own", async () => {
    expect(await saveTargets(TARGETS)).toEqual(TARGETS);
    const value = '{"day":{"low":70,"high":170},"night":{"low":90,"high":150,"from":22,"to":6,"timeZone":"America/Los_Angeles"}}';
    expect(db.upserts).toEqual([{ values: { name: "glucoseTargets", value }, update: { set: { value } } }]);
  });
});

describe("settings procedures", () => {
  it("lets anyone signed in read the settings", async () => {
    const result = await appRouter.createCaller(createViewerContext()).settings.get();
    expect(result).toEqual({ chartRange: CHART_RANGE_DEFAULT, targets: TARGETS_DEFAULT });
  });

  it("reads each setting from its own row, whatever state the other is in", async () => {
    const { settings } = appRouter.createCaller(createViewerContext());
    db.rows = { chartRange: '{"min":50,"max":300}', glucoseTargets: JSON.stringify(TARGETS) };
    expect(await settings.get()).toEqual({ chartRange: { min: 50, max: 300 }, targets: TARGETS });
    db.rows.glucoseTargets = "{}";
    expect(await settings.get()).toEqual({ chartRange: { min: 50, max: 300 }, targets: TARGETS_DEFAULT });
    db.rows = { chartRange: "{}", glucoseTargets: JSON.stringify(TARGETS) };
    expect(await settings.get()).toEqual({ chartRange: CHART_RANGE_DEFAULT, targets: TARGETS });
  });

  it("refuses the settings to a signed-out caller", async () => {
    await expect(appRouter.createCaller(createMockContext(null)).settings.get()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("lets only an admin change the chart range", async () => {
    await expect(
      appRouter.createCaller(createViewerContext()).settings.setChartRange({ min: 50, max: 300 })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.upserts).toHaveLength(0);

    await appRouter.createCaller(createAdminContext()).settings.setChartRange({ min: 50, max: 300 });
    expect(db.upserts).toHaveLength(1);
  });

  it("lets only an admin change the targets, and saves nothing invalid", async () => {
    const as = (context: ReturnType<typeof createMockContext>) => appRouter.createCaller(context).settings;
    for (const context of [createMockContext(null), createViewerContext()]) {
      await expect(as(context).setTargets(TARGETS)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(as(createAdminContext()).setTargets({ ...TARGETS, day: { low: 100, high: 110 } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.upserts).toHaveLength(0);

    expect(await as(createAdminContext()).setTargets(TARGETS)).toEqual(TARGETS);
    expect(db.upserts).toHaveLength(1);
  });

  it("rejects an invalid range before saving anything", async () => {
    await expect(
      appRouter.createCaller(createAdminContext()).settings.setChartRange({ min: 300, max: 320 })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.upserts).toHaveLength(0);
  });
});
