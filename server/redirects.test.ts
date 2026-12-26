import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import axios from "axios";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { exchangeCodeForTokens, fetchAlerts, fetchDataRange, fetchDevices, fetchEgvData, fetchEvents, refreshAccessToken } from "./dexcom";
import { getLatestShareResult } from "./dexcomShare";

// The real axios, between two servers on this machine. One stands in for Dexcom
// and redirects everything to the other, which should never hear a thing.
let asked: string[];
let leaked: string[];
const dexcom = createServer((req, res) => {
  asked.push(req.url!);
  // The worst kind: the request's body goes along too.
  res.writeHead(307, { Location: address(elsewhere) }).end();
});
const elsewhere = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  leaked.push(`${req.method} ${body}`);
  res.end("{}");
});
const address = (server: Server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

beforeAll(async () => {
  for (const server of [dexcom, elsewhere]) await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  // Every request goes to the stand-in, so none can reach Dexcom.
  axios.interceptors.request.use((config) => ({ ...config, proxy: false, url: config.url!.replace(/^https:\/\/[^/]+\//, address(dexcom)) }));
});
beforeEach(() => { asked = []; leaked = []; });
afterAll(() => {
  axios.interceptors.request.clear();
  dexcom.close();
  elsewhere.close();
});

describe("when Dexcom answers with a redirect", () => {
  // Placeholders only.
  it.each([
    ["exchanging a code", "/v3/oauth2/token", () => exchangeCodeForTokens("code-PLACEHOLDER", "https://example.test/callback", "sandbox")],
    ["refreshing a token", "/v3/oauth2/token", () => refreshAccessToken("refresh-PLACEHOLDER", "sandbox")],
    ["fetching readings", "/v3/users/self/egvs?startDate=a&endDate=b", () => fetchEgvData("access-PLACEHOLDER", "a", "b", "sandbox")],
    ["fetching the data range", "/v3/users/self/dataRange", () => fetchDataRange("access-PLACEHOLDER", "sandbox")],
    ["fetching alerts", "/v3/users/self/alerts?startDate=a&endDate=b", () => fetchAlerts("access-PLACEHOLDER", "a", "b", "sandbox")],
    ["fetching events", "/v3/users/self/events?startDate=a&endDate=b", () => fetchEvents("access-PLACEHOLDER", "a", "b", "sandbox")],
    ["fetching devices", "/v3/users/self/devices", () => fetchDevices("access-PLACEHOLDER", "sandbox")],
  ])("%s fails, and nothing is sent on", async (_, url, request) => {
    await expect(request()).rejects.toMatchObject({ response: { status: 307 } });
    expect({ asked, leaked }).toEqual({ asked: [url], leaked: [] });
  });

  it("the Share sign-in stops there, and pauses like any other failed one", async () => {
    vi.stubEnv("DEXCOM_SHARE_USERNAME", "username-PLACEHOLDER");
    vi.stubEnv("DEXCOM_SHARE_PASSWORD", "password-PLACEHOLDER");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await getLatestShareResult()).toMatchObject({ readings: [], error: "Couldn't sign in to Dexcom Share.", retryAt: expect.any(String) });
      expect({ asked, leaked }).toEqual({ asked: ["/ShareWebServices/Services/General/AuthenticatePublisherAccount"], leaked: [] });
      expect(warn.mock.calls).toEqual([["[Share] Sign-in failed (HTTP 307); pausing sign-in attempts for 15 minutes"]]);
    } finally {
      warn.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
