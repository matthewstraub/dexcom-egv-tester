import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// axios is fully mocked: nothing in this file can reach Dexcom.
const axiosMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("axios", () => ({ default: axiosMock }));

// One stored token row, served through the slice of drizzle's builder that
// getValidAccessToken uses.
const db = vi.hoisted(() => ({ row: null as null | Record<string, unknown>, updates: [] as unknown[] }));
vi.mock("./db", () => ({
  getDb: async () => ({
    select: () => ({ from: () => ({ where: () => ({ limit: async () => (db.row ? [db.row] : []) }) }) }),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          db.updates.push(values);
          Object.assign(db.row!, values);
        },
      }),
    }),
  }),
}));

import {
  DEXCOM_TIMEOUT_MS,
  describeDexcomError,
  exchangeCodeForTokens,
  fetchAlerts,
  fetchDataRange,
  fetchDevices,
  fetchEgvData,
  fetchEvents,
  getValidAccessToken,
  refreshAccessToken,
} from "./dexcom";
import { appRouter } from "./routers";
import { createViewerContext } from "./testHelpers";

// Placeholders only.
const SECRET = "client-secret-PLACEHOLDER";
const REFRESH_TOKEN = "refresh-token-PLACEHOLDER";

/** Shaped like an axios error from the token endpoint: the body rides along in config. */
function tokenError(response?: { status: number; data?: unknown }) {
  return Object.assign(new Error(response ? "Request failed with status code 400" : "connect ETIMEDOUT 104.18.40.46:443"), {
    code: response ? "ERR_BAD_REQUEST" : "ETIMEDOUT",
    config: {
      url: "https://sandbox-api.dexcom.com/v3/oauth2/token",
      data: `client_id=abc&client_secret=${SECRET}&refresh_token=${REFRESH_TOKEN}&grant_type=refresh_token`,
    },
    request: { _header: "POST /v3/oauth2/token HTTP/1.1" },
    response,
  });
}

describe("describeDexcomError", () => {
  it("summarises an HTTP failure from Dexcom's own error body, not the request", () => {
    const line = describeDexcomError(
      tokenError({ status: 400, data: { error: "invalid_grant", error_description: "Refresh token is expired" } })
    );
    expect(line).toBe("HTTP 400: Refresh token is expired");
  });

  it("summarises a network failure by its code", () => {
    expect(describeDexcomError(tokenError())).toBe("ETIMEDOUT: connect ETIMEDOUT 104.18.40.46:443");
  });

  it("never includes the client secret or tokens", () => {
    for (const err of [tokenError(), tokenError({ status: 401 }), tokenError({ status: 500, data: "<html>Bad gateway</html>" })]) {
      const line = describeDexcomError(err);
      expect(line).not.toContain(SECRET);
      expect(line).not.toContain(REFRESH_TOKEN);
    }
  });

  it("copes with values that aren't errors at all", () => {
    expect(describeDexcomError(undefined)).toBe("unknown error");
    expect(describeDexcomError("boom")).toBe("unknown error");
  });
});

describe("a failed token refresh", () => {
  let logged: string[];
  beforeEach(() => {
    db.row = { accessToken: "old-access", refreshToken: REFRESH_TOKEN, expiresAt: new Date(Date.now() - 1000) };
    db.updates = [];
    logged = [];
    // Format arguments the way console.error prints them, nested fields included.
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) =>
      void logged.push(args.map((a) => (typeof a === "string" ? a : inspect(a, { depth: 5 }))).join(" "))
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    axiosMock.post.mockReset();
  });

  it("logs one secret-free line and reports the connection as unusable", async () => {
    axiosMock.post.mockRejectedValue(tokenError({ status: 400, data: { error: "invalid_grant" } }));
    expect(await getValidAccessToken(1, "sandbox")).toBeNull();
    expect(logged).toEqual(["[Dexcom] Failed to refresh token (sandbox): HTTP 400: invalid_grant"]);
    expect(db.updates).toHaveLength(0);
  });

  it("does the same when Dexcom can't be reached", async () => {
    axiosMock.post.mockRejectedValue(tokenError());
    expect(await getValidAccessToken(1, "production")).toBeNull();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("ETIMEDOUT");
    expect(logged[0]).not.toContain(SECRET);
    expect(logged[0]).not.toContain(REFRESH_TOKEN);
  });
});

describe("calls made together when the token has expired", () => {
  /** Dexcom's rule: each refresh token works once, and brings the next one. */
  let current: string;
  let refreshes: number;
  beforeEach(() => {
    current = REFRESH_TOKEN;
    refreshes = 0;
    db.row = { accessToken: "old-access", refreshToken: REFRESH_TOKEN, expiresAt: new Date(Date.now() - 1000) };
    db.updates = [];
    axiosMock.post.mockImplementation(async (_url: string, body: string) => {
      if (new URLSearchParams(body).get("refresh_token") !== current) throw tokenError({ status: 400, data: { error: "invalid_grant" } });
      current = `refresh-${++refreshes}`;
      return { data: { access_token: `access-${refreshes}`, refresh_token: current, expires_in: 7200 } };
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    axiosMock.post.mockReset();
  });

  it("share one refresh, and later ones use what it saved", async () => {
    const together = () => Promise.all([1, 2, 3, 4].map(() => getValidAccessToken(1, "production")));
    expect(await together()).toEqual(["access-1", "access-1", "access-1", "access-1"]);
    expect(await getValidAccessToken(1, "production")).toBe("access-1");
    expect(db.updates).toHaveLength(1);
    db.row!.expiresAt = new Date(Date.now() - 1000);
    expect(await together()).toEqual(["access-2", "access-2", "access-2", "access-2"]);
  });

  it("don't share it across environments, or keep a failure for later", async () => {
    axiosMock.post.mockRejectedValueOnce(tokenError()).mockRejectedValueOnce(tokenError());
    expect(await Promise.all([getValidAccessToken(1, "sandbox"), getValidAccessToken(1, "production")])).toEqual([null, null]);
    expect(axiosMock.post).toHaveBeenCalledTimes(2);
    expect(await getValidAccessToken(1, "production")).toBe("access-1");
  });

  it("don't wait on one that hangs for ever", async () => {
    vi.useFakeTimers();
    axiosMock.post.mockReturnValueOnce(new Promise(() => {}));
    void getValidAccessToken(1, "production");
    await vi.advanceTimersByTimeAsync(DEXCOM_TIMEOUT_MS + 10_000);
    expect(await getValidAccessToken(1, "production")).toBe("access-1");
  });
});

describe("dexcom.alerts, events and devices", () => {
  const range = { startDate: "2026-10-13T00:00:00", endDate: "2026-10-14T00:00:00" };
  const env = "production" as const;
  const call = {
    alerts: () => appRouter.createCaller(createViewerContext()).dexcom.alerts({ ...range, env }),
    events: () => appRouter.createCaller(createViewerContext()).dexcom.events({ ...range, env }),
    devices: () => appRouter.createCaller(createViewerContext()).dexcom.devices({ env }),
  };
  beforeEach(() => {
    db.row = { accessToken: "access-PLACEHOLDER", refreshToken: REFRESH_TOKEN, expiresAt: new Date(Date.now() + 3_600_000) };
  });
  afterEach(() => void axiosMock.get.mockReset());

  it.each([["alerts", range], ["events", range], ["devices", undefined]] as const)("%s hands on Dexcom's answer as it came", async (name, params) => {
    const answer = { recordType: name, recordVersion: "3.0", userId: "u", records: [{ recordId: "r", somethingNew: true }] };
    axiosMock.get.mockResolvedValue({ data: answer });
    expect(await call[name]()).toEqual(answer);
    expect(axiosMock.get).toHaveBeenCalledTimes(1);
    expect(axiosMock.get).toHaveBeenCalledWith(
      `https://api.dexcom.com/v3/users/self/${name}`,
      expect.objectContaining({ params, headers: { Authorization: "Bearer access-PLACEHOLDER" } })
    );
  });

  it.each(["alerts", "events", "devices"] as const)("%s says what couldn't be fetched, without the token", async (name) => {
    axiosMock.get.mockRejectedValue(Object.assign(new Error("timeout"), { config: { headers: { Authorization: "Bearer access-PLACEHOLDER" } } }));
    const failure = await call[name]().catch((err: unknown) => err);
    expect((failure as Error).message).toBe(`Failed to fetch ${name} from Dexcom`);
    expect(inspect(failure, { depth: 8 })).not.toContain("PLACEHOLDER");
  });
});

describe("Dexcom request timeouts", () => {
  afterEach(() => {
    axiosMock.post.mockReset();
    axiosMock.get.mockReset();
  });

  it("puts a timeout on every call to Dexcom", async () => {
    axiosMock.post.mockResolvedValue({ data: {} });
    axiosMock.get.mockResolvedValue({ data: {} });
    await exchangeCodeForTokens("auth-code", "https://example.test/api/dexcom/callback", "sandbox");
    await refreshAccessToken("refresh", "sandbox");
    await fetchEgvData("access", "2026-10-13T00:00:00", "2026-10-14T00:00:00", "sandbox");
    await fetchDataRange("access", "sandbox");
    await fetchAlerts("access", "2026-10-13T00:00:00", "2026-10-14T00:00:00", "sandbox");
    await fetchEvents("access", "2026-10-13T00:00:00", "2026-10-14T00:00:00", "sandbox");
    await fetchDevices("access", "sandbox");

    const configs = [
      ...axiosMock.post.mock.calls.map((call) => call[2]),
      ...axiosMock.get.mock.calls.map((call) => call[1]),
    ];
    expect(configs).toHaveLength(7);
    for (const config of configs) expect(config.timeout).toBe(DEXCOM_TIMEOUT_MS);
  });
});
