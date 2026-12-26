import axios from "axios";
import { eq, and } from "drizzle-orm";
import { dexcomTokens } from "../drizzle/schema";
import { getDb } from "./db";
import { ENV } from "./_core/env";
import { DEXCOM_BASE_URLS, type DexcomEnv } from "@shared/const";
import type { AlertRecord, DeviceRecord, EventRecord, RecordList } from "@shared/dexcomActivity";

/**
 * Every Dexcom request gives up after this long, so a Dexcom outage fails fast
 * instead of holding requests (and their memory) open indefinitely.
 */
export const DEXCOM_TIMEOUT_MS = 20_000;

/**
 * Dexcom requests never follow a redirect. axios would by default, to any site,
 * and a 307 or 308 sends the body on too: the client secret, with the refresh
 * token or authorization code.
 */
const DEXCOM_MAX_REDIRECTS = 0;

/**
 * A one-line description of a failed Dexcom request that is safe to log.
 * Never log the axios error itself: its config holds the request body, and for
 * the token endpoint that body carries the client secret and the refresh token
 * or authorization code.
 */
export function describeDexcomError(err: unknown): string {
  const e = err as { response?: { status?: number; data?: any }; code?: unknown; message?: unknown } | null;
  const status = e?.response?.status;
  if (status) {
    const data = e?.response?.data;
    const detail = typeof data === "string" ? data : data?.error_description ?? data?.error ?? data?.message;
    return detail ? `HTTP ${status}: ${String(detail).slice(0, 200)}` : `HTTP ${status}`;
  }
  const message = typeof e?.message === "string" ? e.message.slice(0, 200) : "";
  if (typeof e?.code === "string") return message ? `${e.code}: ${message}` : e.code;
  return message || "unknown error";
}

/**
 * Get the Dexcom API base URL for a given environment.
 */
export function getDexcomBaseUrl(env: DexcomEnv): string {
  return DEXCOM_BASE_URLS[env];
}

/**
 * Build the Dexcom OAuth2 authorization URL.
 */
export function getDexcomAuthUrl(redirectUri: string, env: DexcomEnv, state?: string): string {
  const base = getDexcomBaseUrl(env);
  const params = new URLSearchParams({
    client_id: ENV.dexcomClientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "offline_access",
  });
  if (state) params.set("state", state);
  return `${base}/v3/oauth2/login?${params.toString()}`;
}

/**
 * Exchange an authorization code for access + refresh tokens.
 */
export async function exchangeCodeForTokens(code: string, redirectUri: string, env: DexcomEnv) {
  const base = getDexcomBaseUrl(env);
  const response = await axios.post(
    `${base}/v3/oauth2/token`,
    new URLSearchParams({
      client_id: ENV.dexcomClientId,
      client_secret: ENV.dexcomClientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    }).toString(),
    {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: DEXCOM_TIMEOUT_MS,
      maxRedirects: DEXCOM_MAX_REDIRECTS,
    }
  );
  return response.data as {
    access_token: string;
    expires_in: number;
    token_type: string;
    refresh_token: string;
  };
}

/**
 * Refresh an expired access token using the refresh token.
 */
export async function refreshAccessToken(refreshToken: string, env: DexcomEnv) {
  const base = getDexcomBaseUrl(env);
  const response = await axios.post(
    `${base}/v3/oauth2/token`,
    new URLSearchParams({
      client_id: ENV.dexcomClientId,
      client_secret: ENV.dexcomClientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }).toString(),
    {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: DEXCOM_TIMEOUT_MS,
      maxRedirects: DEXCOM_MAX_REDIRECTS,
    }
  );
  return response.data as {
    access_token: string;
    expires_in: number;
    token_type: string;
    refresh_token: string;
  };
}

/**
 * Save or update Dexcom tokens for a user in the database.
 * Tokens are stored per-user per-environment.
 */
export async function saveDexcomTokens(
  userId: number,
  accessToken: string,
  refreshToken: string,
  expiresIn: number,
  env: DexcomEnv,
  sandboxUser?: string
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const expiresAt = new Date(Date.now() + expiresIn * 1000);

  // Check if user already has tokens for this environment
  const existing = await db
    .select()
    .from(dexcomTokens)
    .where(and(eq(dexcomTokens.userId, userId), eq(dexcomTokens.environment, env)))
    .limit(1);

  if (existing.length > 0) {
    await db
      .update(dexcomTokens)
      .set({ accessToken, refreshToken, expiresAt, sandboxUser })
      .where(and(eq(dexcomTokens.userId, userId), eq(dexcomTokens.environment, env)));
  } else {
    await db.insert(dexcomTokens).values({
      userId,
      accessToken,
      refreshToken,
      expiresAt,
      sandboxUser,
      environment: env,
    });
  }
}

/** Token lookups under way, by user and environment. */
const tokenLookups = new Map<string, Promise<string | null>>();
/** Longer than a lookup should ever take. One that hangs, on a dead database connection say, is given up on. */
const TOKEN_LOOKUP_MS = DEXCOM_TIMEOUT_MS + 10_000;

/**
 * Get a valid access token for a user in a specific environment, refreshing if expired.
 *
 * Calls made at the same time share one lookup. The page makes several at once,
 * and Dexcom accepts a refresh token only once: if each call refreshed an
 * expired token for itself, one would work and the rest would be refused.
 */
export function getValidAccessToken(userId: number, env: DexcomEnv): Promise<string | null> {
  const key = `${userId}:${env}`;
  const underWay = tokenLookups.get(key);
  if (underWay) return underWay;

  const forget = () => {
    if (tokenLookups.get(key) === lookup) tokenLookups.delete(key);
  };
  const giveUp = setTimeout(forget, TOKEN_LOOKUP_MS);
  const lookup = lookUpAccessToken(userId, env).finally(() => {
    clearTimeout(giveUp);
    forget();
  });
  tokenLookups.set(key, lookup);
  return lookup;
}

async function lookUpAccessToken(userId: number, env: DexcomEnv): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;

  const rows = await db
    .select()
    .from(dexcomTokens)
    .where(and(eq(dexcomTokens.userId, userId), eq(dexcomTokens.environment, env)))
    .limit(1);

  if (rows.length === 0) return null;

  const token = rows[0];

  // If token is still valid (with 60s buffer), return it
  if (token.expiresAt.getTime() > Date.now() + 60_000) {
    return token.accessToken;
  }

  // Token expired, refresh it
  try {
    const refreshed = await refreshAccessToken(token.refreshToken, env);
    const newExpiresAt = new Date(Date.now() + refreshed.expires_in * 1000);

    await db
      .update(dexcomTokens)
      .set({
        accessToken: refreshed.access_token,
        refreshToken: refreshed.refresh_token,
        expiresAt: newExpiresAt,
      })
      .where(and(eq(dexcomTokens.userId, userId), eq(dexcomTokens.environment, env)));

    return refreshed.access_token;
  } catch (err) {
    console.error(`[Dexcom] Failed to refresh token (${env}): ${describeDexcomError(err)}`);
    return null;
  }
}

/**
 * Get the Dexcom connection status for a user in a specific environment.
 */
export async function getDexcomConnectionStatus(userId: number, env: DexcomEnv) {
  const db = await getDb();
  if (!db) return { connected: false, environment: env };

  const rows = await db
    .select()
    .from(dexcomTokens)
    .where(and(eq(dexcomTokens.userId, userId), eq(dexcomTokens.environment, env)))
    .limit(1);

  if (rows.length === 0) return { connected: false, environment: env };

  const token = rows[0];
  return {
    connected: true,
    environment: env,
    sandboxUser: token.sandboxUser,
    expiresAt: token.expiresAt.getTime(),
    isExpired: token.expiresAt.getTime() < Date.now(),
  };
}

/**
 * Disconnect Dexcom for a user in a specific environment (remove tokens).
 */
export async function disconnectDexcom(userId: number, env: DexcomEnv) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(dexcomTokens).where(
    and(eq(dexcomTokens.userId, userId), eq(dexcomTokens.environment, env))
  );
}

/** Read one of the connected user's records from the Dexcom API. */
async function getRecords(path: string, accessToken: string, env: DexcomEnv, params?: { startDate: string; endDate: string }) {
  const response = await axios.get(`${getDexcomBaseUrl(env)}/v3/users/self/${path}`, {
    params,
    headers: { Authorization: `Bearer ${accessToken}` },
    timeout: DEXCOM_TIMEOUT_MS,
    maxRedirects: DEXCOM_MAX_REDIRECTS,
  });
  return response.data;
}

/** Fetch EGV data from the Dexcom API. */
export async function fetchEgvData(accessToken: string, startDate: string, endDate: string, env: DexcomEnv) {
  return getRecords("egvs", accessToken, env, { startDate, endDate });
}

/** Fetch data range from the Dexcom API. */
export async function fetchDataRange(accessToken: string, env: DexcomEnv) {
  return getRecords("dataRange", accessToken, env);
}

/** The alerts a phone or receiver raised in a window. */
export async function fetchAlerts(accessToken: string, startDate: string, endDate: string, env: DexcomEnv): Promise<RecordList<AlertRecord>> {
  return getRecords("alerts", accessToken, env, { startDate, endDate });
}

/** What was logged in the Dexcom app in a window: insulin, carbs, exercise and so on. Which kinds depends on the app. */
export async function fetchEvents(accessToken: string, startDate: string, endDate: string, env: DexcomEnv): Promise<RecordList<EventRecord>> {
  return getRecords("events", accessToken, env, { startDate, endDate });
}

/** The user's devices, each with its alert settings. */
export async function fetchDevices(accessToken: string, env: DexcomEnv): Promise<RecordList<DeviceRecord>> {
  return getRecords("devices", accessToken, env);
}
