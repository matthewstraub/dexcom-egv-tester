import { COOKIE_NAME, type DexcomEnv } from "@shared/const";
import { z } from "zod";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, publicProcedure, router, viewerProcedure } from "./_core/trpc";
import { resolveAuthState } from "./_core/session";
import {
  getDexcomConnectionStatus,
  getValidAccessToken,
  fetchEgvData,
  fetchDataRange,
  fetchAlerts,
  fetchDevices,
  fetchEvents,
  disconnectDexcom,
} from "./dexcom";
import { getLatestShareResult } from "./dexcomShare";
import { chartRangeSchema, getChartRange, getTargets, saveChartRange, saveTargets, targetsSchema } from "./settings";

const dexcomEnvSchema = z.enum(["sandbox", "production"]);
const windowSchema = z.object({ startDate: z.string(), endDate: z.string(), env: dexcomEnvSchema.optional() });

/**
 * All Dexcom tokens are stored under this fixed user ID: there is one Dexcom
 * connection, shared by everyone who signs in. Access is controlled by the
 * site sign-in (see _core/session.ts), not per user.
 */
const SINGLE_USER_ID = 1;

/** Dexcom refuses a window that's backwards or longer than 30 days, so say so before asking it. */
function checkWindow(startDate: string, endDate: string) {
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    throw new Error("Invalid date format. Please use ISO 8601 format (e.g. 2024-01-15T10:30:00).");
  }
  if (start >= end) {
    throw new Error("startDate must be before endDate.");
  }
  const diffDays = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
  if (diffDays > 30) {
    throw new Error(
      `Date range exceeds the Dexcom API maximum of 30 days. Your range is ${diffDays.toFixed(1)} days. Please narrow your query window.`
    );
  }
}

/** Ask Dexcom for something besides the readings. A failure names what couldn't be fetched, never the request. */
async function fromDexcom<T>(what: string, env: DexcomEnv, fetch: (accessToken: string) => Promise<T>): Promise<T> {
  const accessToken = await getValidAccessToken(SINGLE_USER_ID, env);
  if (!accessToken) throw new Error("Not connected to Dexcom. Please authorize first.");
  try {
    return await fetch(accessToken);
  } catch (err: any) {
    throw new Error(err?.response?.data?.message || `Failed to fetch ${what} from Dexcom`);
  }
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    /** Who the client is signed in as, so the UI can lock the admin tabs. */
    me: publicProcedure.query(({ ctx }) => {
      const state = resolveAuthState();
      return {
        role: ctx.role,
        adminEnabled: state.mode === "open" || (state.mode === "enforced" && state.adminEnabled),
        signInRequired: state.mode !== "open",
      };
    }),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  dexcom: router({
    /** Get the current Dexcom connection status for a given environment */
    status: viewerProcedure
      .input(z.object({ env: dexcomEnvSchema }).optional())
      .query(async ({ input }) => {
        const env: DexcomEnv = input?.env ?? "sandbox";
        return getDexcomConnectionStatus(SINGLE_USER_ID, env);
      }),

    /** Disconnect from Dexcom (remove stored tokens) for a given environment */
    disconnect: adminProcedure
      .input(z.object({ env: dexcomEnvSchema }).optional())
      .mutation(async ({ input }) => {
        const env: DexcomEnv = input?.env ?? "sandbox";
        await disconnectDexcom(SINGLE_USER_ID, env);
        return { success: true };
      }),

    /** Fetch the available data range for the connected Dexcom user */
    dataRange: viewerProcedure
      .input(z.object({ env: dexcomEnvSchema }).optional())
      .query(async ({ input }) => {
        const env: DexcomEnv = input?.env ?? "sandbox";
        const accessToken = await getValidAccessToken(SINGLE_USER_ID, env);
        if (!accessToken) {
          throw new Error("Not connected to Dexcom. Please authorize first.");
        }
        try {
          const data = await fetchDataRange(accessToken, env);
          return data;
        } catch (err: any) {
          throw new Error(
            err?.response?.data?.message || "Failed to fetch data range from Dexcom"
          );
        }
      }),

    /**
     * The last 24 hours from Dexcom Share — live, unlike the official API,
     * which runs an hour behind in the US. Never throws; problems come back
     * in `error`, with the last good readings when there are any.
     */
    latest: viewerProcedure.query(() => getLatestShareResult()),

    /** Fetch EGV data for a given date range */
    egvs: viewerProcedure
      .input(windowSchema)
      .query(async ({ input }) => {
        const env: DexcomEnv = input.env ?? "sandbox";

        checkWindow(input.startDate, input.endDate);

        const accessToken = await getValidAccessToken(SINGLE_USER_ID, env);
        if (!accessToken) {
          throw new Error("Not connected to Dexcom. Please authorize first.");
        }
        try {
          const data = await fetchEgvData(
            accessToken,
            input.startDate,
            input.endDate,
            env
          );
          return data;
        } catch (err: any) {
          const errData = err?.response?.data;
          const msg = errData?.message || errData?.error_description || "";
          if (msg.toLowerCase().includes("date range") || msg.toLowerCase().includes("invalid")) {
            throw new Error(
              `Dexcom API error: ${msg}. Note: date range must be \u226430 days, and dates must be ISO 8601 UTC timestamps.`
            );
          }
          throw new Error(msg || "Failed to fetch EGV data from Dexcom");
        }
      }),

    /** The alerts Dexcom raised in a window. An hour behind, like the official readings. */
    alerts: viewerProcedure.input(windowSchema).query(({ input }) => {
      checkWindow(input.startDate, input.endDate);
      const env = input.env ?? "sandbox";
      return fromDexcom("alerts", env, (token) => fetchAlerts(token, input.startDate, input.endDate, env));
    }),

    /** What was logged in the Dexcom app in a window. */
    events: viewerProcedure.input(windowSchema).query(({ input }) => {
      checkWindow(input.startDate, input.endDate);
      const env = input.env ?? "sandbox";
      return fromDexcom("events", env, (token) => fetchEvents(token, input.startDate, input.endDate, env));
    }),

    /** The devices in use, with their alert settings. */
    devices: viewerProcedure.input(z.object({ env: dexcomEnvSchema }).optional()).query(({ input }) => {
      const env = input?.env ?? "sandbox";
      return fromDexcom("devices", env, (token) => fetchDevices(token, env));
    }),
  }),

  settings: router({
    /** Site-wide display settings, for everyone signed in. */
    get: viewerProcedure.query(async () => {
      const [chartRange, targets] = await Promise.all([getChartRange(), getTargets()]);
      return { chartRange, targets };
    }),

    /** Set the EGV chart's vertical range for everyone. Admin only. */
    setChartRange: adminProcedure.input(chartRangeSchema).mutation(({ input }) => saveChartRange(input)),

    /** Set what counts as in range, by day and at night, for everyone. Admin only. */
    setTargets: adminProcedure.input(targetsSchema).mutation(({ input }) => saveTargets(input)),
  }),
});

export type AppRouter = typeof appRouter;
