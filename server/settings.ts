import { eq } from "drizzle-orm";
import { z } from "zod";
import { CHART_RANGE_DEFAULT, CHART_RANGE_LIMITS, TARGET_LIMITS, TARGETS_DEFAULT, type GlucoseTargets } from "@shared/const";
import { appSettings } from "../drizzle/schema";
import { getDb } from "./db";

/**
 * Site-wide settings, stored one row per setting in `app_settings` as JSON.
 * Reads never fail: a missing, unreadable or invalid value falls back to the
 * default, so a settings problem can't break the chart.
 */

export const chartRangeSchema = z
  .object({
    min: z.number().int().min(CHART_RANGE_LIMITS.lowest),
    max: z.number().int().max(CHART_RANGE_LIMITS.highest),
  })
  .refine((r) => r.max - r.min >= CHART_RANGE_LIMITS.minSpan, {
    message: `The maximum must be at least ${CHART_RANGE_LIMITS.minSpan} mg/dL above the minimum.`,
  });

export type ChartRange = z.infer<typeof chartRangeSchema>;

const low = z.number().int().min(TARGET_LIMITS.lowest);
const high = z.number().int().max(TARGET_LIMITS.highest);
const isWideEnough = (t: { low: number; high: number }) => t.high - t.low >= TARGET_LIMITS.minSpan;
const tooNarrow = { message: `The high limit must be at least ${TARGET_LIMITS.minSpan} mg/dL above the low one.` };
const hour = z.number().int().min(0).max(23);

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

export const targetsSchema: z.ZodType<GlucoseTargets> = z.object({
  day: z.object({ low, high }).refine(isWideEnough, tooNarrow),
  night: z
    .object({ low, high, from: hour, to: hour, timeZone: z.string().min(1).max(64).refine(isTimeZone, { message: "Unknown time zone." }) })
    .refine(isWideEnough, tooNarrow)
    .refine((n) => n.from !== n.to, { message: "The night must start and end at different hours." })
    .nullable(),
});

const CHART_RANGE = "chartRange";
const TARGETS = "glucoseTargets";

async function read<T>(name: string, what: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
  try {
    const db = await getDb();
    if (!db) return fallback;
    const [row] = await db.select().from(appSettings).where(eq(appSettings.name, name)).limit(1);
    if (!row) return fallback;
    const parsed = schema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : fallback;
  } catch (err) {
    console.warn(`[Settings] Couldn't read ${what}, using the default: ${(err as Error)?.message ?? err}`);
    return fallback;
  }
}

async function save<T>(name: string, setting: T): Promise<T> {
  const db = await getDb();
  if (!db) throw new Error("Settings can't be saved: the database isn't available.");
  const value = JSON.stringify(setting);
  await db.insert(appSettings).values({ name, value }).onDuplicateKeyUpdate({ set: { value } });
  return setting;
}

export const getChartRange = () => read<ChartRange>(CHART_RANGE, "the chart range", chartRangeSchema, { ...CHART_RANGE_DEFAULT });
export const saveChartRange = ({ min, max }: ChartRange) => save(CHART_RANGE, { min, max });

export const getTargets = () => read(TARGETS, "the targets", targetsSchema, TARGETS_DEFAULT);
export const saveTargets = (targets: GlucoseTargets) => save(TARGETS, targets);
