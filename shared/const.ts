export const COOKIE_NAME = "app_session_id";

export type DexcomEnv = "sandbox" | "production";
export type TimezoneMode = "utc" | "local";

export const DEXCOM_BASE_URLS: Record<DexcomEnv, string> = {
  sandbox: "https://sandbox-api.dexcom.com",
  production: "https://api.dexcom.com",
};

/**
 * The EGV chart's vertical range in mg/dL when no admin has set one. Admins
 * can change it (settings.setChartRange); the chart still widens to fit any
 * reading outside it.
 */
export const CHART_RANGE_DEFAULT = { min: 40, max: 350 } as const;
/** Bounds an admin's chart range must stay within. */
export const CHART_RANGE_LIMITS = { lowest: 0, highest: 500, minSpan: 50 } as const;

/** A target in mg/dL: readings from `low` to `high`, both included, are in range. */
export interface TargetRange {
  low: number;
  high: number;
}
/** What counts as in range. The night's target applies from one hour to another on the clock of `timeZone`, wherever the page is opened. */
export interface GlucoseTargets {
  day: TargetRange;
  night: (TargetRange & { from: number; to: number; timeZone: string }) | null;
}
/** The targets when no admin has set any (settings.setTargets). */
export const TARGETS_DEFAULT: GlucoseTargets = { day: { low: 80, high: 180 }, night: null };
/** Bounds a target must stay within, which keep it clear of very low (below 54) and very high (above 250). */
export const TARGET_LIMITS = { lowest: 60, highest: 240, minSpan: 20 } as const;
