# Dexcom EGV Tester — Technical Documentation

**Version**: 2.29  
**Last Updated**: December 29, 2026

---

## 1. Overview

The Dexcom EGV Tester is a full-stack web application designed to authenticate with the Dexcom CGM (Continuous Glucose Monitor) API via OAuth2 and retrieve Estimated Glucose Values (EGVs). It provides a developer-focused interface for testing both the Dexcom Sandbox and Production API environments, visualizing glucose data as a timeline, an average day, a line for each day and statistics by hour or weekday, saying in words what keeps happening and what changed since an earlier period, showing the alerts and logged events that go with it, and exporting results in multiple formats.

The whole application sits behind a sign-in with two roles (§7.8): a **viewer** password opens the EGV Data tab and the live reading, and an **admin** password also opens Connect and API Info. It remains single-tenant: one set of OAuth tokens is stored per environment (Sandbox and Production), so the last admin to authenticate "owns" the active connection.

The official API delays data by an hour. In Production the app can also read the CGM wearer's **Dexcom Share** feed — the service behind the Dexcom Follow app — to show the current reading and extend the chart to the present (§3.4, §7.7).

---

## 2. Architecture

The application follows a standard three-tier architecture with a React frontend, a Node.js/Express backend, and a MySQL-compatible database.

```
┌─────────────────────────────────────────────────────────┐
│                     Browser (Client)                    │
│  React 19 + Tailwind CSS 4 + Recharts + tRPC Client     │
└──────────────────────┬──────────────────────────────────┘
                       │  HTTP: /login, tRPC over /api/trpc,
                       │  Express routes (/api/dexcom/*)
                       ▼
┌─────────────────────────────────────────────────────────┐
│                  Node.js Server (Backend)               │
│  Express 4 + tRPC 11 + Axios + Drizzle ORM              │
│                                                         │
│  ┌───────────────────────────────────────────────────┐  │
│  │ Sign-in gate (_core/session.ts), every request    │  │
│  └───────────────────────────────────────────────────┘  │
│  ┌─────────────┐  ┌──────────────┐  ┌────────────────┐  │
│  │ tRPC Router │  │ Dexcom OAuth │  │ Share client   │  │
│  │ (procedures)│  │ (Express)    │  │ (dexcomShare)  │  │
│  └──────┬──────┘  └──────┬───────┘  └────────┬───────┘  │
│         │                │                   │          │
│         ▼                ▼                   │          │
│  ┌────────────────────────────────────┐      │          │
│  │ Dexcom Service Layer (dexcom.ts)   │      │          │
│  │ Tokens, refresh, official API      │      │          │
│  └─────────────────┬──────────────────┘      │          │
└────────────────────┼─────────────────────────┼──────────┘
                     │                         │
          ┌──────────┴──────────┐              │
          ▼                     ▼              ▼
┌─────────────────┐ ┌───────────────────────┐ ┌──────────────────┐
│ TiDB Cloud      │ │ Dexcom API            │ │ Dexcom Share     │
│ OAuth tokens,   │ │ api.dexcom.com        │ │ share2.dexcom.com│
│ site settings   │ │ sandbox-api.dexcom.com│ │ (unofficial)     │
└─────────────────┘ └───────────────────────┘ └──────────────────┘
```

### Request Flow Summary

Every request first passes the sign-in gate (`requireSession`, §7.8); only `/login` itself is exempt. Past the gate, all frontend-to-backend communication uses **tRPC** (type-safe RPC over HTTP), except for the Dexcom OAuth redirect flow which uses standard Express GET routes. The backend proxies all Dexcom API calls, ensuring the Client Secret never reaches the browser. Tokens are stored in the database and automatically refreshed when they expire (with a 60-second buffer). Live readings come from Dexcom Share through `dexcom.latest`; the Share credentials, like the Client Secret, never leave the server.

---

## 3. External Services

The application depends on three external services, plus an optional fourth for live data. The table below summarizes each service, its role, and the credentials required.

| Service | Purpose | Credentials Required | Free Tier |
|---------|---------|---------------------|-----------|
| **Dexcom API** | OAuth2 authentication and EGV data retrieval | `DEXCOM_CLIENT_ID`, `DEXCOM_CLIENT_SECRET` | Yes (Sandbox is free; Production requires approval) |
| **TiDB Cloud** | MySQL-compatible database for storing OAuth tokens and site settings | `DATABASE_URL` (connection string) | Yes (Serverless Starter: 5 GiB storage, 50M Request Units/month) |
| **Render** | Web hosting and deployment | GitHub connection | Yes (Free tier: 750 hours/month, auto-sleep after 15 min inactivity) |
| **Dexcom Share** (optional) | Near-real-time readings for the live card and chart (§3.4) | `DEXCOM_SHARE_USERNAME`, `DEXCOM_SHARE_PASSWORD` — the CGM wearer's own Dexcom login | Free; unofficial, no developer account |

### 3.1 Dexcom API

The Dexcom API [1] provides programmatic access to CGM data. The application uses two environments:

| Environment | Base URL | Purpose |
|-------------|----------|---------|
| **Sandbox** | `https://sandbox-api.dexcom.com` | Testing with simulated data from predefined test users |
| **Production** | `https://api.dexcom.com` | Real patient data (requires Dexcom approval) |

The following Dexcom API endpoints are used:

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/v3/oauth2/login` | GET | Initiates the OAuth2 authorization flow (user redirect) |
| `/v3/oauth2/token` | POST | Exchanges authorization codes for tokens, and refreshes expired tokens |
| `/v3/users/self/egvs` | GET | Retrieves Estimated Glucose Values for a date range (max 30 days) |
| `/v3/users/self/dataRange` | GET | Returns the available date range for the connected user's data |
| `/v3/users/self/alerts` | GET | Retrieves the alerts a phone or receiver raised in a date range (max 30 days) |
| `/v3/users/self/events` | GET | Retrieves what was logged in the Dexcom app in a date range (max 30 days) |
| `/v3/users/self/devices` | GET | Lists every device the account has had, each with its alert settings |

The Dexcom API enforces a **maximum 30-day query window** per request. Dates must be in ISO 8601 format. The application validates this constraint on both the frontend and backend before making API calls.

Alerts and events run an hour behind, like the readings, and none of the endpoints needs more permission than the readings do. Dexcom doesn't pass on everything that can be logged. It depends on where it was logged:

| Logged in | Dexcom passes on |
|-----------|------------------|
| G7 phone app | Insulin and fingersticks |
| G7 receiver | Insulin, fingersticks and carbs, after its next upload to Clarity |
| G6 phone app or receiver | Insulin, carbs, exercise and health, a receiver's after its next upload |
| Dexcom ONE | Nothing |

### 3.2 TiDB Cloud

TiDB Cloud [2] provides a MySQL-compatible serverless database. The application uses it to persist Dexcom OAuth tokens (access token, refresh token, expiration time) so that users do not need to re-authenticate on every visit, and the site-wide settings: the chart range and the target range (§4.4). The connection requires TLS/SSL, which is enforced by appending `?ssl={"rejectUnauthorized":true}` to the connection string.

### 3.3 Render

Render [3] hosts the application as a Node.js web service. The `render.yaml` file in the repository root provides a declarative deployment configuration (Infrastructure as Code). On the free tier, the service will spin down after 15 minutes of inactivity and cold-start on the next request (which may take 30–60 seconds).

### 3.4 Dexcom Share (optional)

The official API delays data from the Dexcom mobile apps by one hour in the US and three hours elsewhere [4]; only data uploaded from a receiver over USB arrives sooner. Dexcom's real-time partner APIs are limited to commercial partners. **Dexcom Share**, the service the Dexcom Follow app reads from, has no delay, and it is what third-party live views such as Nightscout's Share bridge and xDrip use. It is **unofficial and undocumented**: the endpoints and application ID below come from the open-source pydexcom project [5], and Dexcom can change or block them at any time.

`server/dexcomShare.ts` signs in with the CGM wearer's own Dexcom username and password. A follower's login does not work, and Share must be on in the wearer's app with at least one follower. There are three requests, all `POST` with JSON, under `https://share2.dexcom.com/ShareWebServices/Services/`:

| Step | Endpoint | Sends | Returns |
|------|----------|-------|---------|
| 1 | `General/AuthenticatePublisherAccount` | `accountName`, `password`, `applicationId` | Account ID |
| 2 | `General/LoginPublisherAccountById` | `accountId`, `password`, `applicationId` | Session ID |
| 3 | `Publisher/ReadPublisherLatestGlucoseValues` | `sessionId`, `minutes`, `maxCount` as query parameters, with an empty body | Readings, newest first |

Share reaches back 24 hours at most (`minutes` ≤ 1440, `maxCount` ≤ 288), and the client always asks for all of it. Each reading has `WT`, `ST` and `DT` timestamps such as `Date(1691455258000)` — epoch milliseconds, with `DT` adding the phone's UTC offset — plus `Value` and a PascalCase `Trend`. `parseShareReadings()` converts them to the official record shape: `WT` becomes `systemTime`, `DT` becomes `displayTime`, `FortyFiveUp` becomes `fortyFiveUp`, and each record gets `source: "share"`. Share has no rate of change, so `trendRate` is `null`.

Four rules protect the wearer's account:

- **No retrying a failed sign-in.** Dexcom locks an account after repeated failed sign-ins. A rejected sign-in therefore pauses all attempts for 15 minutes, doubling with each further rejection in a row up to 4 hours, and starting over after a success. If Dexcom couldn't be reached at all, the pause is 2 minutes. The live card shows the reason and when the next attempt will be. An expired session gets exactly one fresh sign-in and one retry.
- **At most one Share read per minute per server.** Results are cached in memory for 60 seconds, and concurrent callers share one request however many tabs are open. The session is held in memory too, so a cold start signs in once.
- **Credentials stay in the environment.** They are never logged, stored in the database, or sent to the browser.
- **No following redirects.** One could send the username and password on to another site (§5). A redirected sign-in counts as a rejected one, since there's no telling what Dexcom did with it.

`dexcom.latest` never throws. A Share problem comes back as data — `{ configured: true, readings, fetchedAt, error, retryAt? }`, with the last good readings if there are any — so it cannot take the EGV page down. With the variables unset it returns `{ configured: false }`, and the live card doesn't render.

---

## 4. Database Schema

The database contains three tables managed by Drizzle ORM. Migrations are applied via `pnpm db:push` (which runs `drizzle-kit generate && drizzle-kit migrate`).

### 4.1 `users` Table

Vestigial. It came from the template's authentication scaffolding, which has since been removed — no application code reads or writes this table any more. It is retained only because `dexcom_tokens.userId` is pinned to `1`, and because dropping it would mean a destructive migration against the live database.

| Column | Type | Description |
|--------|------|-------------|
| `id` | INT (auto-increment, PK) | Surrogate primary key |
| `openId` | VARCHAR(64), UNIQUE | OAuth identifier (set to `single-user` in this mode) |
| `name` | TEXT | Display name |
| `email` | VARCHAR(320) | Email address |
| `loginMethod` | VARCHAR(64) | Authentication method used |
| `role` | ENUM(`user`, `admin`) | User role (defaults to `user`) |
| `createdAt` | TIMESTAMP | Record creation time |
| `updatedAt` | TIMESTAMP | Last update time (auto-updated) |
| `lastSignedIn` | TIMESTAMP | Last sign-in time |

### 4.2 `dexcom_tokens` Table

Stores Dexcom OAuth tokens per environment. In single-user mode, `userId` is always `1`.

| Column | Type | Description |
|--------|------|-------------|
| `id` | INT (auto-increment, PK) | Surrogate primary key |
| `userId` | INT | References `users.id` (always `1` in single-user mode) |
| `accessToken` | TEXT | Dexcom OAuth access token |
| `refreshToken` | TEXT | Dexcom OAuth refresh token (used to obtain new access tokens) |
| `expiresAt` | TIMESTAMP | When the current access token expires |
| `sandboxUser` | VARCHAR(64) | Which sandbox test user was selected (sandbox only) |
| `environment` | ENUM(`sandbox`, `production`) | Which Dexcom environment this token belongs to |
| `createdAt` | TIMESTAMP | Record creation time |
| `updatedAt` | TIMESTAMP | Last update time (auto-updated) |

The combination of `userId` + `environment` is unique in practice — each environment stores exactly one set of tokens.

### 4.3 Apple Health Tables (deleted)

The three tables that held the last Apple Health import — `health_upload_jobs`, `health_buckets` and `health_workouts` — were dropped in October 2026 by migration `drizzle/0005_jittery_warhawk.sql`, after Health Correlations was removed (§7.5). They held only summaries of an Apple Health export, which can be exported again from the iPhone's Health app.

### 4.4 `app_settings` Table

Site-wide settings that admins change in the app, one row per setting. Added in October 2026; its migration (`drizzle/0004_amused_betty_brant.sql`) is applied by `pnpm db:push` during the Render build.

| Column | Type | Description |
|--------|------|-------------|
| `name` | VARCHAR(64), PK | Setting key: `chartRange` or `glucoseTargets` (§7.3) |
| `value` | TEXT | The value as JSON, e.g. `{"min":40,"max":350}` |
| `updatedAt` | TIMESTAMP | Last change (auto-updated) |

`glucoseTargets` holds the target by day and at night, such as `{"day":{"low":80,"high":180},"night":{"low":90,"high":150,"from":22,"to":6,"timeZone":"America/New_York"}}`. The night's hours are whole ones on the clock of `timeZone`, and `night` is `null` when the day's target applies all the time.

Values are validated where they're read (`server/settings.ts`), so a new setting needs no migration. A missing, unreadable or invalid value falls back to its default rather than failing.

---

## 5. OAuth2 Authentication Flow

The Dexcom OAuth2 flow follows the standard Authorization Code Grant pattern. The application implements this across two Express routes and the Dexcom service layer.

**Step 1 — Authorization Request**: The frontend calls `GET /api/dexcom/authorize?origin=<app_url>&env=<sandbox|production>`. Both OAuth routes require an **admin** session (§7.8) — there is one stored connection, and completing this flow replaces it — so a viewer gets a `403`. The backend generates a random nonce, sets it in a short-lived HttpOnly cookie (`dexcom_oauth_nonce`, scoped to `/api/dexcom/callback`, 10 minutes), and constructs the Dexcom authorization URL with the Client ID, redirect URI, and a Base64-encoded `state` parameter containing the origin URL, environment and nonce. The frontend then redirects the user's browser to this URL.

**Step 2 — User Authorization**: The user signs in on Dexcom's website. In sandbox mode, they select a test user from a dropdown. In production mode, they enter their real Dexcom account credentials.

**Step 3 — Callback**: Dexcom redirects back to `GET /api/dexcom/callback?code=<auth_code>&state=<state>`. The backend decodes the state and compares its nonce with the cookie in constant time, clearing the cookie either way so each nonce works once. A callback without an admin session, or whose nonce doesn't match — a link someone else started, say — is refused before any code is exchanged. Otherwise the backend exchanges the authorization code for an access token and refresh token via a POST to Dexcom's token endpoint.

**Step 4 — Token Storage**: The tokens are saved to the `dexcom_tokens` table in the database, keyed by `userId` (always `1`) and `environment`.

**Step 5 — Redirect**: The user is redirected back to the app with `?dexcom_connected=true&env=<env>` in the URL. Every redirect from the callback is relative, so nothing in the echoed `state` can send the browser to another site. The frontend detects this, shows a success toast, and switches to the correct environment tab.

**Token Refresh**: When a tRPC procedure needs an access token, it calls `getValidAccessToken()`. If the stored token expires within 60 seconds, the function automatically refreshes it using the refresh token and updates the database. This is transparent to the user. Dexcom accepts each refresh token only once, and the page makes several calls at the same time, so calls that overlap share one lookup and with it one refresh. If each refreshed for itself, one would succeed and the others would fail with "Not connected to Dexcom".

**Timeouts**: every request to Dexcom gives up after 20 seconds (`DEXCOM_TIMEOUT_MS` in `server/dexcom.ts`), so an outage fails fast instead of holding requests and their memory open.

**Redirects**: no request to Dexcom, Share's included, follows a redirect (`maxRedirects: 0`). By default axios follows one to any site, and a 307 or 308 takes the request's body along: the client secret and tokens, or the Share username and password. Dexcom answers these requests directly, so a redirect counts as a failure, and the log shows its status, such as `HTTP 307`. If Dexcom ever moves its API, change the address in `shared/const.ts`, or `server/dexcomShare.ts` for Share.

**Error Handling**: If the token exchange fails (e.g., "max user count exceeded"), the backend extracts a human-readable error from Dexcom's response (which can come in multiple formats) and redirects with `?dexcom_error=<message>&env=<env>`. The frontend displays this as a toast notification.

---

## 6. Key File Reference

The table below maps each significant file to its responsibility in the application.

| File Path | Responsibility |
|-----------|---------------|
| `server/dexcom.ts` | Core Dexcom service layer — OAuth URL generation, token exchange, token refresh, token storage/retrieval, and the API calls for readings, data range, alerts, events and devices. Every request has a 20-second timeout and refuses redirects (§5), and `describeDexcomError()` turns failures into secret-free log lines |
| `server/dexcomRoutes.ts` | Express routes for the OAuth flow (`/api/dexcom/authorize`, `/api/dexcom/callback`) — admin only, with the `state` nonce check (§5) |
| `server/routers.ts` | tRPC router definitions — `auth.me` / `auth.logout`, and the `dexcom.*` procedures (`status`, `disconnect`, `dataRange`, `egvs`, `alerts`, `events`, `devices`, `latest`), each declared as viewer or admin; plus `settings.get` (viewer), and `settings.setChartRange` and `settings.setTargets` (admin) |
| `server/settings.ts` | Site-wide settings in `app_settings` (§4.4): reading and saving the chart range and the targets, and the validation of each (`chartRangeSchema`, `targetsSchema`) |
| `server/dexcomShare.ts` | Dexcom Share client (§3.4) — sign-in sequence, 60-second cache, sign-in back-off, and the reading parser. `getLatestShareResult()` backs `dexcom.latest` |
| `server/db.ts` | Lazy Drizzle connection helper (`getDb()`). Returns `null` when `DATABASE_URL` is unset, so local tooling runs without a database |
| `server/_core/index.ts` | Express server entry point — registers the HSTS header, then the sign-in routes and gate, then tRPC middleware, Dexcom routes, and Vite dev middleware |
| `server/_core/securityHeaders.ts` | The `Strict-Transport-Security` (HSTS) header on HTTPS responses (§7.8) |
| `server/_core/session.ts` | Site sign-in (§7.8) — password-to-role check, signed session cookies, the `requireSession` gate, the failed-attempt limiter, and the self-contained sign-in page |
| `server/_core/trpc.ts` | tRPC setup and the `viewerProcedure` / `adminProcedure` guards |
| `server/_core/env.ts` | Reads `DEXCOM_CLIENT_ID`, `DEXCOM_CLIENT_SECRET` and the Dexcom Share credentials from the environment (the sign-in variables are read in `session.ts`) |
| `drizzle/schema.ts` | Database table definitions (`users`, `dexcom_tokens`, `app_settings`) using Drizzle ORM |
| `shared/const.ts` | Shared constants — Dexcom base URLs, environment types, timezone mode type, and the default chart range and targets with the bounds each must stay within |
| `shared/dexcomActivity.ts` | The shape of Dexcom's alert, event and device records, as its documentation describes them |
| `client/src/main.tsx` | tRPC client — sends the calls the page works without outside the request batch (§7.7), and sends the browser to sign-in on a `401` |
| `client/src/pages/Home.tsx` | Main UI — live card, tabbed interface (Connect, EGV Data, API Info) with the admin-only tabs locked for viewers, environment and timezone toggles, quick ranges and date inputs, the card that switches between the timeline, average day, statistics, alerts and comparison, with its loading placeholder and what the patterns card points at on it (§7.3), what the download button saves (§7.4), sign-out |
| `client/src/components/LiveGlucoseCard.tsx` | Current-reading card above the tabs (§7.7) |
| `client/src/components/GlucoseSummaryCard.tsx` | Summary of the fetched range — average, GMI, variability, sensor coverage and the time-in-range bar, with day and night on their own when the night has its own target — and its own loading placeholder (§7.3) |
| `client/src/components/PatternsCard.tsx` | What repeats in the range, in words: a tile each for lows, highs and the best day, with a square for each day, and its loading placeholder (§7.3) |
| `client/src/components/SpotlightFrames.tsx` | The frames that point at a pattern on the timeline and the average day, or at what changed in the comparison, their entry in the legend, and the colours they share with the patterns card (§7.3) |
| `client/src/components/CompareView.tsx` | The range against an earlier period: what changed in words, a time-in-range bar for each, both averages on one 24-hour clock and a table of the differences, with its loading placeholder; and the box that picks the earlier period's day (§7.3) |
| `client/src/components/ExportMenu.tsx` | The download button in the corner of the chart's card, and the menu it opens: an image, the readings or a page to print (§7.4) |
| `client/src/components/EmptyView.tsx` | Why a view has nothing to show, at the height of a chart, with a button that helps |
| `client/src/components/EgvChart.tsx` | Recharts-based glucose timeline chart with target range highlighting, shaded highs and lows, and trend tooltips; live readings are a dashed second series; takes the vertical range as a prop, and the alerts and logged events for the lane under it (§7.3) |
| `client/src/components/TargetBand.tsx` | The target range behind the timeline, the average day and the comparison, stepping to the night's where it has its own, and the shapes their shading is clipped to (§7.3) |
| `client/src/components/TimeAxis.tsx` | The charts' time marks: their lines, labels and small marks (§7.3) |
| `client/src/components/ActivityLane.tsx` | The lane of alerts and logged events under the timeline, drawn inside the chart, and the details shown for the mark pointed at (§7.3) |
| `client/src/components/AverageDayChart.tsx` | Recharts-based average day: the median and two shaded bands over one 24-hour clock, with a line at the current time (§7.3) |
| `client/src/components/EachDayChart.tsx` | The average day view's other drawing: a line for each day over the same clock, the row of days to pick one from, and what it says about that day or about weekdays and weekends (§7.3) |
| `client/src/components/clockParts.tsx` | What the charts over one 24-hour clock share: their axes, hours, grid, very low line and "Now" line, and the colours of a line above, in and below the target |
| `client/src/components/GlucoseStatsTable.tsx` | Time in range, average and spread for each hour of the day or each weekday (§7.3) |
| `client/src/components/ActivityView.tsx` | The Alerts view: how often each alert and logged event comes and when in the day, or a list of them all (§7.3) |
| `client/src/components/AlertSettingsCard.tsx` | The alert limits set in the Dexcom app, opening to every setting (§7.3) |
| `client/src/components/SegmentedControl.tsx` | A row of buttons with one chosen — the view switch, the average day's "Bands" / "Each day" and its weekdays and weekends, the statistics' "By hour" / "By weekday", and the alerts' "Counts" / "List" |
| `client/src/lib/mergeLiveReadings.ts` | Splices live readings onto official EGV records, with the consistency guard (§7.7) |
| `client/src/lib/glucose.ts` | `glucoseBand()`, which puts a reading in its band given the target, the bands' names and colours, the fixed limits for very low and very high (`GLUCOSE_LIMITS`), trend arrows and `parseUtc()`, shared by the charts, the summary, the statistics and the live card |
| `client/src/lib/targets.ts` | Which target applies when (§7.3): `targetFinder()` for a reading, `targetSpans()` for a range, `targetsOverDay()` for a 24-hour clock, and `targetsProblem()`, which says why one can't be saved |
| `client/src/lib/glucoseStats.ts` | The summary's numbers: `summarizeGlucose()`, the goals shown beside them, and how they're formatted; `summaryStats()` puts them in words, for the summary card and the page to print; `valueStats()` works out any group of readings, for the summary and the statistics alike (§7.3) |
| `client/src/lib/dayProfile.ts` | Readings grouped by time of day or weekday: `averageDay()` for the chart, `statsByHour()` and `statsByWeekday()` for the table, and the number of days they need (§7.3) |
| `client/src/lib/eachDay.ts` | `eachDay()`: each day's readings by their time of day, in stretches without a gap, with the day's numbers; what weekdays and weekends come to; the day closest to a pointer; and what a press or a key picks (§7.3) |
| `client/src/lib/patterns.ts` | `findPatterns()`: the hours at which highs and lows keep coming back, the best day, and how many lows were followed by a high; `countDays()` counts a pattern's days in another period (§7.3) |
| `client/src/lib/patternWords.ts` | `describePatterns()`: the same as sentences, with a note for each day and what to point at on the charts (§7.3) |
| `client/src/lib/compare.ts` | `comparePeriods()`: what changed from one period to another, and whether that's more than chance (§7.3) |
| `client/src/lib/compareWords.ts` | `describeComparison()`: the same as sentences, with the hours to frame on the chart; `changeRows()`: every number before and after (§7.3) |
| `client/src/lib/activity.ts` | Turns Dexcom's alert and event records into what's shown: `alertMarks()` and `eventMarks()`, the counts, and which marks a pointer is on (§7.3) |
| `client/src/lib/alertSettings.ts` | `deviceSettings()`: which devices are in use, and their alert settings in words (§7.3) |
| `client/src/lib/whyEmpty.ts` | `whyEmpty()`: why the lane's rows, and the alerts in the counts, have nothing in them (§7.3) |
| `client/src/components/JsonViewer.tsx` | Syntax-highlighted JSON viewer for raw API responses, with a size cap, to copy or download them (§7.6) |
| `client/src/lib/timezone.ts` | Timezone conversion utilities — UTC/local formatting, including times of day, days and weekday names, and input-to-API date conversion |
| `client/src/components/ChartRangeControl.tsx` | Admin-only popover for setting the charts' vertical range (§7.3) |
| `client/src/components/TargetControl.tsx` | Admin-only popover for setting the target range, by day and at night (§7.3) |
| `client/src/lib/chartAxis.ts` | The charts' vertical range and ticks, and the timings that draw the timeline's official and live series as one stroke, then the shading |
| `client/src/lib/timeMarks.ts` | Where the charts' time marks go and what they say at any width: `timeMarks()` for any range on the timeline, `clockMarks()` for one 24-hour clock (§7.3) |
| `client/src/lib/queryWindow.ts` | The query windows: the last 24 hours by default, the quick ranges (`RANGE_PRESETS`), Dexcom's 30-day limit, and the earlier period a range is compared with (`earlierWindow()`, §7.3) |
| `client/src/lib/report.ts` | `makeReport()`: lays out the page to print, with the summary, what the chart's card is showing and the patterns (§7.4) |
| `client/src/lib/pdf.ts` | `PdfPage`: writes a one-page PDF with text, shapes and pictures, and measures and wraps its text (§7.4) |
| `client/src/lib/export.ts` | Export utilities — CSV (with a `source` column), JSON, and PNG (SVG-to-Canvas) export of the chart on screen, its text drawn by the canvas, and the same chart in colours for white paper (§7.4). `chartHeaderText()` builds the PNG header's text, reading the query window as UTC, and `layOutChartHeader()` fits it to the chart's width |
| `client/src/hooks/useFinishableChart.ts` | Has a chart finish drawing at once, for the PNG export, or draws it for a moment at the size the page to print has room for, and passes on what to say about its lines where the legend isn't; used by every chart (§7.4) |
| `client/src/hooks/useNow.ts` | The current time, refreshed on a timer, for the live card's "3 min ago" and the average day's "Now" line |
| `render.yaml` | Render deployment configuration (Infrastructure as Code) |
| `DEPLOY.md` | Step-by-step deployment guide for Render + TiDB Cloud |

---

## 7. Frontend Features

**Top bar**: on screens 1024px and wider, the title, toggles, connection badge and sign-out button share one row. On narrower screens the controls wrap below the title, so the bar never makes the page scroll sideways. One row needs about 860px for an admin with "Disconnected" showing, and about 900px with the longest timezone labels, but the page's `container` is no wider than 768px until the screen reaches 1024px, so a one-row layout at any breakpoint below `lg` would overflow.

### 7.1 Environment Toggle

A toggle in the header switches between **Sandbox** and **Production** environments. The application **defaults to Production** on page load. Each environment maintains independent OAuth tokens and connection state. Production mode displays a warning banner reminding users that real patient data is being accessed. The live card and live data (§7.7) appear only in Production.

### 7.2 Timezone Selector

A UTC/Local toggle in the header controls how all dates and times are displayed throughout the application. In UTC mode, all timestamps are shown in ISO 8601 UTC format. In Local mode, timestamps are converted to the user's browser timezone (e.g., EST). The date input fields, chart X-axis labels and chart tooltips all respect this setting, and the average day and the statistics (§7.3) group readings by hour and weekday on the same clock. The patterns, the comparison and each day's line keep to local days in either mode and only show their hours in UTC (§7.3). Regardless of display mode, all dates are converted to UTC before being sent to the Dexcom API.

### 7.3 EGV Data Visualization

**Quick ranges**: buttons above the date inputs fetch the last 24 hours or the last 3, 7, 14 or 30 days in one click (`RANGE_PRESETS` in `client/src/lib/queryWindow.ts`). Thirty days is the most Dexcom allows per request. In Production each range ends now; in Sandbox, whose data isn't live, it ends at the newest reading. Editing a date clears the selection and labels the range "custom dates". What Fetch does while a quick range is selected is covered under "Default range" in §7.7.

**Date boxes**: iPhone and iPad Safari add a date box's padding and border on top of its full width. Left alone, `startDate` and `endDate` reach the edge of their card on a phone, and overlap each other and the Fetch button on wider screens, where they sit side by side. A rule in `client/src/index.css` gives them the size they have in other browsers, which skip it. The comparison's date box needs it too.

The two boxes and the Fetch button share a row from 768px and are stacked below that, where the card has at most 542px of room and Chrome needs 577px for two whole dates and the button. Letting the boxes shrink doesn't help: a box narrower than its date cuts off the end, which is the AM or PM. In Sandbox the dates end at the newest reading, so they include seconds and are wider, and in Chrome the button wraps below them from 768 to 1023px.

The tests run without a browser and can't cover any of this. After changing these inputs, look at them in Safari on an iPhone or in the iOS Simulator, and in Chrome from 640 to 1024px, in Sandbox as well as Production.

**Fetching again**: Fetch and the quick ranges always send a request, even for the window already on the page, so pressing one again retries after an error or picks up readings that have synced since. React Query fetches by itself only when the window changes or the query is switched on, so for an unchanged window `runQuery` (in `client/src/pages/Home.tsx`) calls `refetch()`, for the readings, alerts and events alike. It must not do that when the dates are changing: until the next render the query still holds the old window, and would fetch that one. The last error is hidden while a new attempt runs. If the attempt fails, any readings already loaded for that window stay on the page, below the error.

**Summary**: a card describing the fetched range. It is computed in the browser from the records already on the page, live readings included (`summarizeGlucose` in `client/src/lib/glucoseStats.ts`), so it makes no extra requests.

| Number | How it's worked out | Goal shown |
|--------|--------------------|------------|
| Average | Mean of the readings, coloured as a reading by day would be | <154 mg/dL |
| GMI | Glucose Management Indicator, an estimated A1C: `3.31 + 0.02392 × average`. Shown only when the range is at least 14 days; otherwise "N/A" | <7% |
| Std deviation | Population standard deviation of the readings | — |
| CV | Coefficient of variation: the standard deviation as a percentage of the average | ≤36% |
| CGM active | Readings received as a percentage of those expected at one every 5 minutes, with the longest gap. It counts from the start of the range to the newest reading, so time that simply hasn't synced yet isn't treated as missing | ≥70% |
| Time in range | The share of readings in each of five bands — below 54, from there to the target, in the target, above it up to 250, and above 250 — and the time per day that comes to. When the night has its own target, day and night get a line each as well | — |

The goals are those of the standard AGP report. Time in range is **not** directly comparable with that report or with Dexcom Clarity: it uses this app's own target (below), the same as the chart, where the clinical consensus uses 70–180 and Clarity uses the targets set in the account. The average, standard deviation, CV and GMI don't depend on a target, so those should agree with Clarity over the same dates.

The summary sits above the chart and the patterns below it. On a phone (under 640px) the summary would push the chart a full screen further down, so there it comes last, after both.

**Target range**: what counts as in range, 80–180 mg/dL unless an admin has set another, using the target button in the corner of the chart's card. The night can have a target of its own, between two whole hours. Like the vertical range below, it's stored on the server (§4.4) and applies to everyone; a page that's already open picks it up when it's reloaded. The live reading can arrive before the target does, and has no colour until then. It only changes what this app counts as in range, not the alerts in the Dexcom app.

Each reading is judged by the target in force at its own time (`targetFinder` in `client/src/lib/targets.ts`). That decides its colour, the band behind the charts and every percentage, so they can't disagree. The night's hours are saved with the time zone they were set in and stay on its clock, so the numbers are the same wherever the page is opened and whichever clock it shows, and a night when the clocks change is an hour longer or shorter. A target must be within 60–240 mg/dL with at least 20 between its ends, which keeps it clear of the fixed limits for very low (54) and very high (250).

With a target at night, a band no longer has one set of limits, so the summary and the statistics leave them off the bands and give both targets instead.

**Views**: one card shows the fetched range as a **Timeline**, an **Average day**, **Statistics** or **Alerts**, or against an earlier period (**Compare**), and always opens on the timeline. Switching makes no request, except for the earlier period: the others all come from the records already on the page, live readings included. The average day and the statistics compare days with each other, so a range under 3 days (`PROFILE_MIN_DAYS` in `client/src/lib/dayProfile.ts`) shows a message and a "Load 14 days" button in their place. The comparison needs 7 (`COMPARE_MIN_DAYS` in `client/src/lib/compare.ts`). Five buttons have to fit where four did, so they keep their short labels until 1024px and are a little smaller on phones (`SegmentedControl`). Under 344px they take two lines.

**Timeline**: every reading in order, drawn with Recharts, with the following visual elements:

| Element | Description |
|---------|-------------|
| Green shaded area | The target range |
| Amber dashed lines | The target's low and high limits |
| Faint violet columns with a moon | The night, when it has its own target. The green area and its limits step to it and back. Over long ranges on a phone the steps would blur into stripes, so both targets' limits go straight across instead, the night's dotted (`client/src/components/TargetBand.tsx`) |
| Red dashed line (54) | Urgent low threshold |
| Amber and red shading | Highs and lows: filled between the line and the target when above or below it |
| Teal line | Glucose readings over time |
| Dashed teal line | Live readings from Dexcom Share, continuing from the last official reading (§7.7) |
| Reading colours | Tooltip values, the live card and the summary's average share one set of bands (`getGlucoseColor` in `client/src/lib/glucose.ts`): red below the target, low and urgent low alike; green in it; amber above it, up to 250 mg/dL; red above 250 |
| Hover tooltip | Shows exact value, time, trend arrow, and rate of change, with any alert or logged event around that time. Live readings are labelled "Live · Dexcom Share" and have no rate of change |
| Lane under the plot | Alerts and logged events, on the same time axis (below) |

**Alerts and logged events**: what the Dexcom app raised, and what was logged in it (§3.1). On the timeline they fill a lane of four rows between the plot and its time labels (`client/src/components/ActivityLane.tsx`):

| Row | What's in it |
|-----|--------------|
| Low | Urgent low, urgent low soon and low alerts. A bar marks when one sounded, darker and taller for an urgent low, and a fainter bar shows how long it lasted |
| High | High alerts, drawn the same way |
| Other | Rising fast, falling fast and signal loss, each with its icon, and any alert Dexcom adds later |
| Logged | Insulin, carbs, exercise, fingersticks, health and notes, each with its icon |

Pointing at a mark, or touching it, shows what it was, the reading at the time, how long it lasted, how soon it was acknowledged, and what else happened within half an hour. The lane stops at the last official reading, since alerts are an hour behind too. Where a row has too many icons to keep each near its time, they become plain ticks. The lane is drawn inside the chart's SVG, so it lines up at any width and is in the PNG (§7.4).

**Empty rows**: a row with nothing in it says why. Otherwise an empty High row looks like a fault, since the chart shades everything above the target and the alert may be set well above that. `whyEmpty` in `client/src/lib/whyEmpty.ts` works it out from the alert settings and the readings in the range. For high alerts set at 250, say:

| The row says | When |
|--------------|------|
| Alert is off | The alert is switched off |
| Alert set at 250, highest was 240 | No reading went above the limit. If a timed schedule or a second device has another limit, it's the one that would be reached first |
| Alert waits for 1h above 250, none lasted that long | Readings did, but for less time than the alert is set to wait |
| None yet: alerts run an hour behind | Only live readings did, and their alerts haven't come through |
| None yet: fetch again to check | The same, 90 minutes or more ago. Live readings keep coming on an open page, but alerts only load with Fetch |
| Went above 250, no alert on record | Readings did, and Dexcom has no alert for it |
| No high alerts | The reason isn't clear |

It isn't clear when the settings couldn't be loaded or aren't in mg/dL, when readings passed the limit and the schedules differ, when a high was already under way as the range began (its alert would have come before then), or when a gap in the readings hides how long one lasted. The Low row works the same way, and covers the urgent low as well if only the low alert is off. The Other row names which of its alerts are off. For the G7 phone app, the Logged row says there was no insulin or fingerstick, which is all that app shares.

The settings are the ones the device last sent, and Fetch asks for them again. A change partway through the range still doesn't show, which is why a row says there's no alert on record and not that none sounded. The lane shows the longest wording that fits, and nothing is explained while the alerts are loading or if they couldn't be loaded.

One alert comes from Dexcom as several records: when it sounds, when it's acknowledged or repeats, and when it clears. `alertMarks` in `client/src/lib/activity.ts` puts them back together, taking more than 5 hours without a report as the start of a new alert (one can be set to wait 4 before it repeats). The documentation doesn't promise that every clearing is reported, so an alert without one is shown with no end or length. In the logged events, an edited entry counts once and a deleted one not at all (`eventMarks`).

These are extras, and the page never depends on them. They are fetched outside the readings' batch (§7.7), so a slow one doesn't hold up the chart. If one fails, or comes back in a shape the page can't read (`readRecords`), the lane and the Alerts view say it couldn't be loaded and everything else carries on. If fetching the same dates again fails, what was loaded before stays, with a warning that the newest may be missing.

**Alerts view**: the same alerts and logged events, two ways (`client/src/components/ActivityView.tsx`). **Counts** has a row for each kind: how many times, how many a day, where in the day they fall, and the median length or amount. An alert that didn't come says why instead, where that's clear, in a shorter form on phones. **List** has every one, latest day first. For the G7 phone app, a note says that it shares insulin and fingersticks but not meals or exercise, so that those aren't taken for missing.

**Alert settings**: a card below the views with the limits set in the Dexcom app, which opens to every setting in the everyday schedule and in any timed one that's switched on (`client/src/lib/alertSettings.ts`). Dexcom lists every device the account has had, so the card leaves out any that stopped sending more than 30 days before the latest one did. It shows what the device last sent, and can't change it.

**Vertical range**: 40–350 mg/dL unless an admin has set another, using the range button (with a sliders icon) in the corner of the chart's card. It applies to the timeline, the average day and the comparison. The setting is stored on the server (§4.4), so it applies to everyone, and is limited to 0–500 mg/dL with at least 50 between the ends. The axis still widens to fit any reading or band outside the range, so nothing is ever clipped. Ticks fall on round numbers: every 25, 50 or 100 mg/dL, depending on the span.

**Draw-in**: the timeline animates in left to right as one stroke. The solid official line takes its share of the 1.5 seconds, and the dashed live tail starts where it ends (`drawTimings` in `client/src/lib/chartAxis.ts`). Left to Recharts' defaults, each series would animate along its own path at once, so the short live tail at the right edge appeared before the rest. The shading then sweeps in over another half second. That happens once: when a new live reading arrives later, the shading follows the line straight away. Exporting a PNG finishes the drawing at once (§7.4).

**Shading**: each fill is drawn once per colour and clipped to one of three shapes that `TargetBand` makes: everything above the target, the target itself, and everything below it. The colour therefore changes exactly at the limits, steps included. On the timeline, the areas for highs and lows run from the line to the far edge of the plot, so what's left after clipping follows the line's own curve.

**Time marks**: the charts are marked at round times on the clock being shown. Each has a line up through the plot, and through the timeline's lane, and a label underneath:

| Chart | Where the marks are |
|-------|---------------------|
| Timeline, up to 2 days | Every 2 hours, on even hours, with the date at midnight. A custom range of up to 8 hours has them every hour, and a shorter one closer still |
| Timeline, up to 16 days | The start of each day, with its weekday and date |
| Timeline, longer | The start of each week, on Sunday as in the patterns, with a small mark for each day between |
| Average day, each day and the comparison | Every 2 hours, on even hours, from midnight to midnight |

On a narrower screen the labels say less, or some marks are small ones without a label, but none are left out: over a day, a phone names every fourth or sixth hour, and over 14 days it says "T 15" for "Tue Dec 15". `timeMarks` and `clockMarks` in `client/src/lib/timeMarks.ts` take the most detailed labels that have room, measured as they'll be drawn, and move one in at the right edge if it would be cut off. `client/src/components/TimeAxis.tsx` draws them, because Recharts' own axis can't have two kinds of mark, and on the timeline has only a few, wherever they fall. The lane draws its own part of the lines, which stops short of the words in an empty row.

**Average day**: every day in the range on one 24-hour clock, to show what glucose is usually like at each time of day and how much it varies (`averageDay` in `client/src/lib/dayProfile.ts`). There is a point every 15 minutes, worked out from all the readings up to half an hour either side. The clock wraps, so 11:50 PM counts towards midnight.

| Element | Description |
|---------|-------------|
| Near-white line | The median: half the readings around that time are higher, half lower |
| Stronger band | The middle half of the readings (25th to 75th percentile) |
| Fainter band | 9 in 10 readings (5th to 95th percentile), so highs and lows that only happen on some days still show |
| Band colours | Teal in the target, amber above and red below, changing exactly at the limits, which step to the night's target as on the timeline |
| Dashed pale line, labelled "Now" | The current time of day on the clock being shown, to find what's usual around now. It moves by itself, checking the time every 30 seconds (`useNow` in `client/src/hooks/useNow.ts`) |
| Hover tooltip | The median, both bands and the number of readings around that time |

Times of day with no readings stay blank. When the range is under 14 days (`PROFILE_STEADY_DAYS`), a note says that a longer one gives a steadier picture; 14 days is what the clinical consensus asks for in this kind of report. Recharts 2 doesn't see chart parts inside a React fragment under React 19 and silently draws nothing, so each band and line has to sit directly inside the chart.

**Each day**: the same view with a line for each day in place of the bands, to see which days made the average and pick one out. The Bands / Each day buttons in the card's corner switch between the two (`client/src/components/EachDayChart.tsx`).

| Element | Description |
|---------|-------------|
| Thin lines | One for each day: teal in the target, amber above, red below. The more there are, the fainter they are. A line stops where readings are missing for longer than 17½ minutes |
| Near-white line | The median of all days, as with the bands. It's dashed while a day is picked |
| Row under the chart | A bar for each date with its time low, in range and high, from the bottom up, and an outline for a date without readings |
| Thick line | The day that's picked, while the others step back. Under the row are its share in range, average, lowest and highest reading |

*Picking a day.* Pointing at a line or a bar picks a day for as long as the mouse is there, and pressing one keeps it until it's pressed again. A finger can also slide along the bars, and once they have the focus, the arrow keys, Home, End and Escape work too. Picked by its line, a day also shows the reading there and the usual one at that time: in a box over the reading, or on a phone in the text below. Today is marked "so far", and a day that's only covered in part, or with more than 30% of its readings missing, "part of the day".

*Weekdays and weekends.* When the range has both, buttons bring one or the other forward, leave the rest faint, and compare their time in range and average.

*Days are local, even in UTC*, so that a day here is the same one as in the patterns (below). In UTC its line goes off the right edge and on from the left, and the box gives the reading's own date and time in UTC.

Each line is drawn three times, once per colour, and clipped to where that colour applies (see Shading above). The lines aren't Recharts' own but one part inside its chart (`DayLines`), which hears what's picked through a React context. That way picking a day only draws the lines again, not the whole chart.

**Statistics**: a row for each hour of the day, or each weekday from Sunday, with a time-in-range bar, the share of readings in range, low and high, the average, standard deviation, lowest and highest reading, and the number of readings (`statsByHour` and `statsByWeekday`). The last row covers the whole range and matches the summary, since both use `valueStats` in `client/src/lib/glucoseStats.ts`. Low and high appear from 640px and the last four columns from 768px, so the table fits a phone without scrolling sideways. In range is this app's own target here too, so the percentages aren't comparable with Clarity's. A moon marks the hours with the night's target.

**Patterns**: for a range of 7 days or more (`PATTERNS_MIN_DAYS`), a card below the chart says in words what keeps happening. It always answers the same three questions, with a tile each: when there are lows, when there are highs, and which day was best (`client/src/components/PatternsCard.tsx`). For highs, a tile can say:

| The tile says | When |
|---------------|------|
| High on most evenings, 7–9 PM | Highs keep coming at those hours, and more than at others (below). "Every", "almost every" (from 80%), "most" (over half), "many" (from 40%), "some" (from 20%) and "a few" sum up the count, which is always given: "Above 180 on 9 of 14 evenings" |
| High for much of the day | Half of all readings or more are high |
| High mostly on weekends | At no particular hour, but on a much larger share of weekend days than of weekdays, or the other way round |
| No pattern to the highs | On three days or more, at different times |
| Hardly any highs | On one or two days, which it names |
| No highs | Never for 15 minutes or more |

Under that come up to two remarks: other times of day it keeps happening at, whether it's mostly on weekends or weekdays, whether it has stopped or has happened every day lately (a day with too few readings ends such a run), and how many lows were followed by a high within 2 hours. A row of squares has one for each day, with a gap between weeks: filled when it happened, hollow when too many readings are missing to tell. Every number can be checked against the chart. `patterns.ts` works them out and `patternWords.ts` puts them into sentences, both in `client/src/lib/`.

*How a pattern is found.* A high or low counts from 15 minutes and ends after 15 minutes back in range, as in the international consensus. `findPatterns` tries every stretch of 1 to 4 hours, starting on each half hour, and counts the days with a high in it. The one that stands out the most from other stretches of its length wins, if it stands out enough (a scan statistic, scored as a log-likelihood ratio: 4 for highs and 3 for lows). It takes 3 days with one, out of 5 or more with at least 70% of their readings at those hours. The hours shown are then when those highs usually start and end, to the half hour. Highs within 2 hours of those hours belong to that pattern, coming early or late. What's left is searched again on its own for another, up to three in all.

*Chance.* Where to set that bar is a compromise, settled by trying it on made-up ranges of 14 and 30 days. With highs at random times it still sees a pattern in up to 1 range in 10. For lows it's up to 1 in 4: they matter more, so they need less. A high on half the evenings is found about 9 times in 10 over 14 days when there are few others, and less often among many. When nothing gets past it, the tile still says how many days had one, but names no time.

*The best day* is the full day with the most time in range and, between equals, the smallest standard deviation. Today doesn't count until it's over, nor does a first or last day that the range only covers in part.

*Days are local, even in UTC.* An evening is still an evening when the page shows UTC, so the days and parts of the day always go by this computer's clock, and only the hours are converted: "High on most evenings, 02:00–04:00 UTC".

*Show on chart* puts a frame around a pattern's hours on the average day, or around the best day on the timeline, and says what it is in the chart's legend. The timeline marks each time a pattern happened. The frames go when another range is fetched, and aren't in the PNG (§7.4). `SpotlightFrames` stays in both charts even with nothing to point at: adding a part to a Recharts chart makes it draw every line after it again from the start.

*What it can't say is why.* The G7 phone app doesn't share meals or exercise, so the card says "evenings" and never "after dinner". Like the live card, it says it's not for treatment decisions.

**Compare**: the range on the page against an earlier period just as long. That starts out as the one just before the range, and a date box moves it to start on any earlier day. It starts at the range's own time of day, so that both have every hour as often, and never runs into the range, which can take starting an hour sooner when the clocks changed in between (`earlierWindow` in `client/src/lib/queryWindow.ts`). Periods about a year apart are named with their year. It's fetched when the view is first opened, after the range itself so that the server handles one long range at a time, and only once for the same dates, since it's history. The view has (`client/src/components/CompareView.tsx`):

| Element | Description |
|---------|-------------|
| Headline and sentences | How time in range changed, then what else clearly did: "In range more of the time: 71%, up from 62%" |
| Two bars | Time in range in each period, as in the summary |
| Solid and dashed line | The average at each time of day in the range, and in the earlier period, on one 24-hour clock. They're averages, not the average day's medians, so that the gaps between them add up to the change in the average. In UTC both are moved by the same amount, or a clock change between the periods would look like a change in glucose |
| Shade between them | Teal where it's lower than before, amber where it's higher |
| Frames | The hours the sentences name, in the colours of the patterns card, with an entry in the legend |
| Table | Each number before and after, and the difference, which for a share of readings is given as time a day. A green arrow is a clear change for the better and an amber one for the worse. The average and the GMI have neither, since a lower one can come from lows. Grey could be chance |

*What counts as a change.* Days differ a lot, so two periods always differ a little. To tell, the days of both are dealt out again at random 1,000 times, and a number only clearly changed if at most 1 deal in 50 makes it differ by as much (`comparePeriods` in `client/src/lib/compare.ts`). Dealing takes each day to be separate, but a day is often like the one before it, so luck gets further than that. On made-up periods of 14 days with no real change, time in range still got past the bar about 1 time in 20, and the average, which carries over the most from day to day, about 1 in 10. A real change of 18 percentage points did 8 times in 10, and one of 10 points 1 time in 3, or 7 in 10 over 30 days. When it doesn't get past it, the headline says "About the same" for a difference under 5 points, the step that the international consensus links to better health, and "it could be chance" from there on.

*When in the day.* The averages can miss lows: they're short, so even one on most nights hardly moves the average. So the hours of every pattern in either period, found as for the patterns card, are counted in both (`countDays` in `client/src/lib/patterns.ts`): "They came on 5 of 14 evenings, 7:30–10 PM, down from 14 of 14". The counts have to differ by a score of 3.5 (a log-likelihood ratio), such as 4 of 14 against 11. With no real change, highs get past that about 1 time in 20, and so do lows. Days without enough readings at those hours don't count, so a range that starts at 1 PM can have 13 afternoons in 14 days. When neither highs nor lows come at other times than they did, the sentences name the hours whose average changed the most instead, even if it stayed in range, or say that glucose is higher or lower all day.

*Bad news goes last.* Fewer highs at the price of more lows is easily read as good news, since time in range can still go up. So then the sentence about the lows comes last and starts with "But".

Both periods are measured against the target in force now. If Dexcom has nothing that far back, or doesn't answer, the view says so.

**Loading state**: while a query is in flight, the summary, the selected view and the patterns are each replaced by a placeholder of the same height, in the same order. The summary's keeps its tiles, bar, legend and any lines for day and night. The view's card keeps its header, so the view can be changed during the wait, above a block the size of the chart, its lane included, or of the table or list (`STATS_TABLE_HEIGHT`, `ACTIVITY_VIEW_HEIGHT`), and a status line naming the range being fetched ("Fetching 28 days of EGV data..."). The comparison has a placeholder of its own, which fits all but its longest texts on a phone. It also reserves the lines below each view (`BELOW_VIEW` in `client/src/pages/Home.tsx`), whose legends and notes wrap to more rows on smaller screens (`BELOW_EACH_DAY` in `client/src/components/EachDayChart.tsx` for each day's); the statistics' placeholder holds its own legend, hidden, so it always matches. The patterns' tiles are tall enough for nearly all of their texts from 390px up (`TILE` in `client/src/components/PatternsCard.tsx`). A longer one, or a narrower phone, only moves what's below them. Reserving the space keeps the page from jumping when the real content arrives; change a legend, and check those heights still match.

The placeholders' animations are deliberately restricted to `opacity` and `transform` — `animate-pulse` on the placeholders, `animate-spin` on the status icon. This is a constraint, not a style choice. A wide query spends a substantial part of its wait with the main thread blocked (on a 28-day fetch, around 8,000 records, the longest single block measured was ~1.8s), and only compositor-driven properties keep animating through that. An indicator driven by JavaScript, or one animating a property that triggers layout or paint, would freeze during precisely the stretch where feedback matters most. Anything replacing these placeholders should preserve that restriction.

### 7.4 Export Options

Each export is next to what it saves. A download button in the top right corner of the chart's card opens a menu with the image, the readings and the page to print (`client/src/components/ExportMenu.tsx`). A raw response has its own Download button, beside Copy (§7.6).

| Format | Contents | Filename Pattern |
|--------|----------|-----------------|
| **CSV** | All EGV record fields plus a formatted display time column, and a final `source` column (`official` or `share`) | `dexcom-egvs_<env>_<timestamp>.csv` |
| **PDF** | One letter-size page to print or send: the summary, what the card is showing, and the patterns (below) | `dexcom-report_<env>_<timestamp>.pdf` |
| **JSON** | A raw Dexcom API response with pretty-print indentation. For the readings that's official data only, without live ones | `dexcom-<what was asked for>_<env>_<timestamp>.json` |
| **PNG** | The chart on screen, timeline, average day, each day or comparison, with a metadata header (date range, average glucose, record count) rendered at 2x resolution via SVG-to-Canvas. The statistics and alerts have no chart to export | `dexcom-chart_<env>_<timestamp>.png` |

The download button is an icon without a word, because with one the card's controls would need another line on some tablets and laptops. On a phone it stays at the card's right edge in every view. It's off while readings load. In a view without a chart the image is greyed out, with the reason, and the page to print has the view's table instead.

**Page to print**: `makeReport()` in `client/src/lib/report.ts` lays out 8.5 × 11 inches in the words the page uses, on white. In the middle is what the card is showing:

| View | What the page has |
|------|-------------------|
| Timeline, average day, each day | The chart, with a caption in place of its legend. A day that's picked stays picked |
| Compare | What changed in words, both averages on one chart, and the table of differences |
| Statistics | The table by hour or by weekday, with the hours that have the night's target shaded |
| Alerts | How often each alert and logged event came and when in the day, or why it didn't. The list can be any length, so the counts stand in for it |

The summary and the patterns get the room they need, and the chart takes what's left between them, up to a shape that still looks like a chart. So everything always fits on one page. The page is the same whatever screen it's saved from: the chart is drawn again at the size the page has room for, copied, and put back before the browser next paints (`copyAt()` in `client/src/hooks/useFinishableChart.ts`). Its colours are chosen for a dark page, so on paper the greys change sides and the others get darker (`forPaper()` in `client/src/lib/export.ts`). It has to work on a black and white printer as well, where a green and an amber that are equally dark come out as the same grey. So in the time-in-range bars, in range is paler than the rest and there's a little white between the bands, and the captions say more than a colour's name ("Shaded band: the target").

The file is written by `PdfPage` in `client/src/lib/pdf.ts`, since a library for it would be several times the size of what's needed. The text is real, so it can be searched and copied and is sharp at any size. It's in Helvetica, which every PDF reader has, and only the chart is a picture. Helvetica here has the letters of Western Europe: accents are left off, and any other sign becomes a question mark. Nothing is sent anywhere, since the page is made in the browser.

The PNG export includes a header above the chart containing: the chart's name ("Glucose Timeline", "Average Day", "Each Day" or "Two Periods Compared") with the timezone label, the average glucose value (color-coded by range), formatted start and end dates, the date range duration (hours or days), the total record count (and how many are live), and the environment label (Production or Sandbox).

The chart's legend isn't in the image, so for a comparison the header has a line of dates for each period, "Solid" and "Dashed", and both averages and record counts. For each day's lines it ends with what stands out: "Thick: Thu, Dec 24, 2026 · Dashed: median of all days". A day that's picked is in the image too, without the dot on its line.

Alerts and logged events are in the timeline's PNG, as its lane. The CSV has the readings only, and only those of the range on the page.

**Header layout**: the image is as wide as the chart, so the header is fitted to that width (`layOutChartHeader` in `client/src/lib/export.ts`). On a chart about 475px or wider, which means a screen of about 565px, it takes three lines: the title with the average at the far right, the dates, and everything else, and a fourth for each day's lines. On a phone the average goes under the title, the other lines break between facts, and the image gets taller to make room. A date is never split: where one is wider than the chart, as UTC dates are on a 320px screen, the whole header is drawn slightly smaller instead. The text is measured at the moment it's drawn, so the widths are always those of the font in use, even if a web font has only just loaded or hasn't loaded at all.

**Always the finished chart**: the image shows the whole chart, even when PNG is pressed while it's still drawing in. Recharts also glides a chart from its old shape to its new one whenever the data or its size changes, such as on switching between UTC and local time, so a copy taken then would show the old curve on the new axes. Nothing in that copy says where the glide will end, so it can't be put right afterwards. The export has the chart finish first instead (`finish()` in `client/src/hooks/useFinishableChart.ts`), which redraws it at once with animation off, on the page as well. This only works if every series has `isAnimationActive={animate}`, or isn't animated at all, like each day's lines; `finishedChart.test.ts` fails if one doesn't.

**Chart text**: an SVG drawn through an `<img>` can't use the page's web fonts, so any text left in it would be saved in the browser's default serif. The export takes the text out of its copy of the chart and draws it on the canvas, which can use them, in the same place, size and colour as on the page (`takeText` in `client/src/lib/export.ts`).

**Touch marks**: touching a chart, or pointing at it, marks the nearest reading with a vertical line and a dot. They go when the mouse leaves the chart, but a finger leaves them behind, even one that was only scrolling past. The box that explains them isn't part of the SVG, so in the image they'd look like part of the data. The export takes them out of its copy, and the page keeps them (`TOUCH_MARKS` in `client/src/lib/export.ts`). It finds them by Recharts' own class names, so `finishedChart.test.ts` checks that they still cover everything a touch adds.

**"Now" line**: the line at the current time, on the average day and each day's lines, is left out as well, since it only means something while the page is open. The export drops any part of a chart that has the `NOT_IN_PNG` class, before it takes the text, so the label goes with the line. The frames around a pattern or a change (§7.3) are left out the same way, as nothing in the image would say what they are.

### 7.5 Apple Health Correlations (removed)

Removed in October 2026. Opening the tab made the server load the entire stored import in one response, and on Render's free instance that ran out of memory: replayed on ~284,000 synthetic rows, the `appleHealth.buckets` response alone needed ~430MB at its peak, most of it in superjson serialization. The feature wasn't being used, so it went rather than being rebuilt.

The code is in git history, last present at commit `7fd94e1` (the page, chart, Web Worker, ZIP/XML parser, server procedures and their tests). Anyone restoring it should load buckets for the selected date range only, and keep large payloads out of superjson. The stored data was deleted along with its tables (§4.3).

### 7.6 Raw Response Viewer

Every API response is shown in a collapsible, syntax-highlighted viewer (`client/src/components/JsonViewer.tsx`). Those for alerts, events and devices start closed.

Highlighting injects roughly one `<span>` per token, so its cost scales with the size of the payload rather than with how much of it is on screen. A 28-day EGV response is around 8,000 records — about 4 MB of pretty-printed JSON, which previously became ~261,000 DOM nodes and blocked the main thread for roughly nine seconds, long enough that the chart below it never got a chance to paint.

The viewer therefore highlights at most 60 KB, snapped to a line boundary, and shows a `Showing first N of M lines` notice. Two escape hatches keep the full payload reachable:

- **Show all (plain text)** renders the entire response unhighlighted. A multi-megabyte payload stays a single text node instead of hundreds of thousands of elements, which costs a few hundred milliseconds rather than seconds.
- **Copy** and **Download** always take the complete response, regardless of what is displayed. On a phone they're icons only, so the title keeps its room.

Responses under the cap are unaffected — they render fully highlighted with no notice and no toggle.

### 7.7 Live Data (Dexcom Share)

In Production, with the Share variables set (§3.4), two things change.

**Current-glucose card.** `LiveGlucoseCard` sits above the tabs, so it stays visible even if the OAuth connection lapses. It shows the newest reading, colour-coded with the chart's bands, with its trend arrow and age ("3 min ago"), and always carries the line "For reference only — not for treatment decisions." A reading more than 15 minutes old is dimmed, with a "check the phone and sensor" notice; a paused or failed Share sign-in shows the reason and when it will try again. The card polls `dexcom.latest` every 60 seconds, **only while the tab is visible**, so a background tab neither spends Share reads nor keeps Render's free instance awake. `dexcom.latest` is sent outside the tRPC batch (`splitLink` in `client/src/main.tsx`): a batch is answered only when every call in it finishes, and a Share sign-in on a cold start must not hold up the rest of the page. The calls for alerts, events and devices are sent the same way (`EXTRAS`), so a slow one never delays the readings.

**Chart gap-fill.** `mergeLiveReadings()` appends Share readings to the official records, which end about an hour ago:

- It adds only readings more than 2.5 minutes after the last official one, so nothing is duplicated or replaced. The two sources stamp the same reading a few seconds apart, which is why the seam is a window rather than an instant.
- It stays inside the query window. A window that ended within 15 minutes of when it was fetched counts as "up to now", and keeps growing as new readings arrive for as long as the page is open.
- **Consistency guard.** Share signs in with its own credentials, separate from the OAuth connection, so a misconfiguration could stitch two people's data together. Before merging, each Share reading in the overlap is paired with the official reading within ±2.5 minutes of it; given at least 3 pairs, their median difference must be no more than 3 mg/dL. Otherwise nothing is merged, and a warning appears under whichever view (§7.3) is showing. The default 24-hour window has about 23 hours of overlap, so the guard normally has plenty to compare.
- Never in Sandbox, whose data is synthetic: live data is real and must not be mixed into it.

On the timeline, live points are drawn as a dashed line continuing from the last official point, and their tooltip says "Live · Dexcom Share". The record badge ("36 records · 12 live"), the summary, the average day, the statistics, the CSV export and the PNG header include them; the JSON export and the raw-response viewer remain the untouched official response.

**Default range.** In Production the date inputs default to the last 24 hours, ending at the current minute (`lastHoursWindow` in `client/src/lib/queryWindow.ts`). While that or another quick range (§7.3) is selected, Fetch re-measures it from the moment it's clicked, so a page left open still fetches the true last 24 hours. The window ends at the current minute, so pressing Fetch twice within a minute asks for the same window again (§7.3). Edited dates are left alone, and switching environment goes back to 24 hours. Sandbox data isn't live, so there the default is the last 24 hours of its data, applied once its data range arrives. The "Available range" line notes how far live data reaches.

### 7.8 Sign-in and Roles

The site's address isn't secret and its data is real, so the whole application sits behind a password. `server/_core/session.ts` enforces it on the server, ahead of tRPC, the Dexcom routes, Vite and the static files, so no page, bundle or API response reaches a signed-out browser.

| Role | Password | Opens | Session lasts |
|------|----------|-------|---------------|
| **Viewer** | `VIEWER_PASSWORD` | EGV Data tab and the live card | 90 days |
| **Admin** | `ADMIN_PASSWORD` | Everything, including Connect and API Info | 30 days |

- **One sign-in page, one password box** (`/login`). Whichever password matches decides the role, and both comparisons always run, in constant time. The page is self-contained HTML with no scripts, served with `noindex` and `no-store` headers.
- **Admin tabs** show a viewer an "Admin only" card, with a password box that upgrades the session in place. The server enforces the same split independently of the UI: `dexcom.disconnect`, `settings.setChartRange` and `settings.setTargets` are `adminProcedure`s (`server/_core/trpc.ts`), and both OAuth routes check for admin too, so a viewer can neither change nor take over the Dexcom connection.
- **Sessions** are a signed cookie, `app_session_id`, holding the role and issue time with an HMAC-SHA256 under `SESSION_SECRET`. It is HttpOnly, `SameSite=Lax`, and Secure over HTTPS. The key is random rather than derived from a password, so a cookie reveals nothing about either password. Changing `SESSION_SECRET` signs everyone out; removing `ADMIN_PASSWORD` turns admin sessions into viewer sessions.
- **Rate limits**: after 10 failed sign-ins from one address within 15 minutes, further attempts from it are refused until the window passes. Behind Render's proxy the address comes from `X-Forwarded-For`, and a client can add its own entries to that header, so there is also an overall cap: 30 failed sign-ins from anywhere within 15 minutes pause all new sign-ins for the rest of that window. That bounds guessing however the header is forged, and existing sessions are unaffected. Both counts are held in memory.
- **Signed-out requests**: pages redirect to `/login?next=…`, where `next` must be a same-site path, so the redirect can't be used to send someone elsewhere. API calls get a `401`, and the client sends the browser to sign-in when it sees one.
- **HTTPS only.** Every HTTPS response carries `Strict-Transport-Security: max-age=31536000` (`server/_core/securityHeaders.ts`), registered before everything else. After one visit, the browser uses HTTPS for the site for a year, even when it follows an `http://` link, so there is no unencrypted first request to intercept. The header is sent only over HTTPS (Render's proxy reports that in `X-Forwarded-Proto`), so local development on `http://localhost` doesn't get it.
- **Fail closed.** In production, a missing `VIEWER_PASSWORD` or `SESSION_SECRET` shows a "not configured" page (HTTP 503) rather than serving the site openly. In development, an unset `VIEWER_PASSWORD` disables sign-in with a warning at startup, and every visitor is treated as admin.

---

## 8. Environment Variables

The application requires the following environment variables in production. These are configured in Render's Environment settings.

| Variable | Required | Description | Where to Obtain |
|----------|----------|-------------|-----------------|
| `DATABASE_URL` | Yes | MySQL connection string with TLS | TiDB Cloud dashboard > Connect > Connection String |
| `DEXCOM_CLIENT_ID` | Yes | Dexcom developer app Client ID | [Dexcom Developer Portal](https://developer.dexcom.com) > My Apps |
| `DEXCOM_CLIENT_SECRET` | Yes | Dexcom developer app Client Secret | [Dexcom Developer Portal](https://developer.dexcom.com) > My Apps |
| `NODE_ENV` | Yes | Must be `production` for deployed builds | Set to `production` in Render |
| `PORT` | No | Server port (Render sets this automatically) | Managed by Render |
| `VIEWER_PASSWORD` | Yes | Opens the site as a viewer (§7.8) | Choose one, and share it with viewers |
| `ADMIN_PASSWORD` | Recommended | Also opens the admin tabs; without it they stay locked | Choose one, different from the viewer password |
| `SESSION_SECRET` | Yes | Random key that signs session cookies | `render.yaml` has Render generate it; or use `openssl rand -hex 32` |
| `DEXCOM_SHARE_USERNAME` | No | The CGM wearer's Dexcom username; enables live data (§3.4) | The wearer's own Dexcom account, with their agreement |
| `DEXCOM_SHARE_PASSWORD` | No | Password for that account | As above |

Production refuses to serve the site without `VIEWER_PASSWORD` and `SESSION_SECRET`, so set them **before** deploying a version with sign-in.

---

## 9. Dexcom Redirect URI Configuration

The Dexcom OAuth flow requires a **Redirect URI** registered in your Dexcom developer app settings. This URI must exactly match the callback URL the application uses.

| Hosting Environment | Redirect URI |
|--------------------|--------------|
| Render (production) | `https://dexcom-egv-tester.onrender.com/api/dexcom/callback` |
| Local development | `http://localhost:3000/api/dexcom/callback` |

You can register multiple redirect URIs in the Dexcom developer portal simultaneously. The application dynamically constructs the correct callback URL based on the `origin` parameter passed during the authorization request.

---

## 10. Technology Stack

| Layer | Technology | Version | Purpose |
|-------|-----------|---------|---------|
| **Frontend framework** | React | 19.2 | UI rendering and component architecture |
| **Styling** | Tailwind CSS | 4.1 | Utility-first CSS framework |
| **UI components** | shadcn/ui (Radix primitives) | Various | Accessible, composable UI components |
| **Charting** | Recharts | 2.15 | Interactive glucose timeline chart |
| **Client-server RPC** | tRPC | 11.10 | Type-safe API calls between frontend and backend |
| **Data fetching** | TanStack React Query | 5.90 | Server state management, caching, and refetching |
| **Routing** | Wouter | 3.7 | Lightweight client-side routing |
| **Backend framework** | Express | 4.22 | HTTP server and middleware |
| **HTTP client** | Axios | 1.22 | Server-side HTTP requests to Dexcom API |
| **ORM** | Drizzle ORM | 0.45 | Type-safe database queries and schema management |
| **Database driver** | mysql2 | 3.25 | MySQL/TiDB connection driver |
| **Schema validation** | Zod | 4.6 | Input validation for tRPC procedures |
| **Serialization** | SuperJSON | 1.13 | Preserves Date objects across tRPC boundary |
| **Build tool** | Vite | 7.3 | Frontend bundling and dev server |
| **Server bundler** | esbuild | 0.28 | Server-side code bundling for production |
| **TypeScript** | TypeScript | 5.9 | Type safety across the full stack |
| **Testing** | Vitest | 5.0 | Unit testing framework (needs Node 22.12+) |
| **Package manager** | pnpm | 10.4 | Pinned by `packageManager` in `package.json`; it isn't a project dependency |

---

## 11. Common Maintenance Tasks

### 11.1 Updating Credentials and Passwords

If your Dexcom Client ID or Secret changes, update the `DEXCOM_CLIENT_ID` and `DEXCOM_CLIENT_SECRET` environment variables in Render's dashboard (Settings > Environment). The service will automatically redeploy.

The same goes for `VIEWER_PASSWORD`, `ADMIN_PASSWORD` and the Share credentials. Changing a password does **not** end sessions already signed in with it; to sign everyone out, after a password leaks for example, also change `SESSION_SECRET`. If the CGM wearer changes their Dexcom password, update `DEXCOM_SHARE_PASSWORD` promptly: until then every Share sign-in fails, and although the back-off (§3.4) holds that to a few attempts a day, repeated failures are exactly what Dexcom locks accounts for.

### 11.2 Rotating the Database Password

If you rotate the TiDB Cloud password, update the `DATABASE_URL` environment variable in Render with the new connection string. Ensure the `?ssl={"rejectUnauthorized":true}` suffix is preserved.

### 11.3 Adding New Dexcom API Endpoints

To add support for additional Dexcom endpoints (e.g., Calibrations):

1. Add a new fetch function in `server/dexcom.ts` that calls `getRecords()`, as `fetchEgvData()` does. It brings the timeout and the refusal of redirects (§5).
2. Add a new tRPC procedure in `server/routers.ts` under the `dexcom` router. `fromDexcom()` gets the token and words the errors.
3. Add a new UI tab or section in `client/src/pages/Home.tsx` that calls the new procedure. If the page works without it, add the procedure to `EXTRAS` in `client/src/main.tsx`, so it never delays the readings.
4. Write vitest tests in `server/dexcom.routers.test.ts` for the new procedure, and add the request to the timeout test in `server/dexcom.test.ts` and the redirect test in `server/redirects.test.ts`.

### 11.4 Switching to Multi-User Mode

To support multiple users with independent Dexcom connections, you would need to:

1. Add an auth provider (Auth0, Clerk, email/password — anything) in place of the two shared passwords in `server/_core/session.ts`. Today the session cookie carries only a role: `TrpcContext` holds `req`, `res` and that `role`, and `auth.me` returns `{ role, adminEnabled, signInRequired }`.
2. Put the authenticated user on the tRPC context in `server/_core/context.ts`, alongside the role, and scope procedures by user where `viewerProcedure` / `adminProcedure` in `server/_core/trpc.ts` scope them by role today.
3. Replace the `SINGLE_USER_ID = 1` constant in `server/routers.ts` and `server/dexcomRoutes.ts` with that user's ID.
4. No schema change is needed — `dexcom_tokens.userId` already scopes tokens per user. The `users` table (§4.1) would become live again.

Note that Dexcom Share (§3.4) is configured for a single wearer through environment variables.

### 11.5 Monitoring and Logs

Render provides built-in logging. You can view server logs in the Render dashboard under your service's **Logs** tab. Key log prefixes to watch for:

| Log Prefix | Meaning |
|------------|---------|
| `[Dexcom] Callback error:` | OAuth token exchange failed. The line gives Dexcom's HTTP status and error, or the network error code — never the request itself, which carries the client secret |
| `[Dexcom] Failed to refresh token` | Token refresh failed, summarised the same way — the connection may need re-authorizing |
| `[Database] Failed to connect:` | Database connection issue — verify `DATABASE_URL` |
| `[Auth] Site locked: missing …` | Production is missing `VIEWER_PASSWORD` or `SESSION_SECRET`; the site shows "not configured" until they're set |
| `[Auth] ADMIN_PASSWORD is not set` | The admin tabs are locked for everyone |
| `[Auth] VIEWER_PASSWORD and ADMIN_PASSWORD are identical` | Everyone who signs in gets admin — set two different passwords |
| `[Auth] Failed sign-in` / `Failed admin sign-in` | A wrong password was entered; 10 from one address, or 30 overall, within 15 minutes trigger the rate limits |
| `[Auth] Too many failed sign-ins overall` | 30 failures in 15 minutes, most likely someone guessing. New sign-ins are refused until the window passes; existing sessions keep working |
| `[Share] Sign-in failed (<code>); pausing sign-in attempts for N minutes` | Dexcom Share rejected the sign-in or didn't answer. A rejection usually means `DEXCOM_SHARE_PASSWORD` is out of date (§11.1). `HTTP 3xx` means it answered with a redirect, which the app refuses (§5) |
| `[Share] Read failed:` | A Share read failed for another reason; the live card keeps showing the last good readings |

### 11.6 Cold Starts on Free Tier

Render's free tier spins down the service after 15 minutes of inactivity. The first request after a cold start may take 30–60 seconds. If this is unacceptable, consider upgrading to Render's paid tier ($7/month for the Starter plan) which keeps the service running continuously.

A visible tab showing the live card polls once a minute, which keeps the instance awake while it's open. The free tier's 750 instance hours a month cover one service running nonstop, but they are shared by every free service in the Render workspace.

### 11.7 Running Tests

Run the full test suite with:

```bash
pnpm test
```

There are 546 tests across 36 files:

| File | Tests | Covers |
|------|-------|--------|
| `server/securityHeaders.test.ts` | 3 | HSTS on HTTPS requests, including HTTPS a proxy terminated, and never on plain HTTP |
| `server/settings.test.ts` | 33 | The chart range and the targets: validation, reading with fallbacks (nothing saved, unreadable or invalid value, unreadable table, no database), saving each in its own row, and the viewer/admin split on the procedures. Also that the target control and the server agree on what can be saved |
| `server/session.test.ts` | 31 | Auth-state resolution (fail-closed in production, open in development), passwords to roles, session tokens (signing, tampering, expiry), `next` validation, the per-address and overall sign-in limits, and the gate and sign-in handlers |
| `server/dexcomShare.test.ts` | 25 | The Share sign-in sequence and its exact request bodies, session expiry, the sign-in back-off, caching and request coalescing, timestamp and trend parsing, and `dexcom.latest` |
| `client/src/lib/mergeLiveReadings.test.ts` | 18 | Windowing, de-duplication at the seam, ordering, the consistency guard, open-ended windows, and Sandbox exclusion |
| `server/dexcom.routers.test.ts` | 15 | Role checks on the `dexcom` procedures, their behaviour and date-range validation, and `auth.me` |
| `server/redirects.test.ts` | 8 | No request to Dexcom or Share follows a redirect: the real axios runs between two servers on this machine, and the second must hear nothing |
| `server/dexcom.test.ts` | 16 | Every Dexcom request has a timeout, failed token requests are logged as one line without the client secret or tokens, calls made together share one token refresh, and alerts, events and devices are handed on as they came |
| `client/src/lib/targets.test.ts` | 11 | Which target applies: switching on the hour, nights on either side of midnight, the time zone they were set in, clock changes, and a range split into day and night |
| `client/src/lib/glucose.test.ts` | 8 | The colour bands (every low red), for the usual target and another, each band's limits in words, and `parseUtc` |
| `client/src/lib/chartHeader.test.ts` | 13 | The PNG header's text, for one period, for two and with a note, run under a non-UTC timezone so the start and end can't silently shift by the UTC offset, and its layout: the same as ever on a wide chart, stacked on a phone, nothing overlapping, cut off or missing at any width, and the average coloured by the target |
| `client/src/lib/glucoseStats.test.ts` | 19 | The summary's numbers: bands, mean, SD, CV, the 14-day rule for GMI, sensor coverage and gaps, their formatting, and the words around them |
| `client/src/lib/dayProfile.test.ts` | 16 | Percentiles, averages, the time of day on the clock being shown, the average day (its points, wrapping at midnight, blank gaps), the hourly and weekday statistics adding back up to the summary, both timezones, clock changes, and the time-of-day labels |
| `client/src/lib/eachDay.test.ts` | 19 | Each day's line: local days in both timezones, gaps, clock changes, whole days and parts of one; every date in the row; what weekdays and weekends come to; the closest line to a pointer; and what a press or a key picks |
| `client/src/lib/patterns.test.ts` | 44 | The patterns: which hours stand out and how they're set, highs at any hour that mustn't count as one, the 15-minute rule, missing readings, a second pattern, nights, the target at the time and clock changes; the best day; and every sentence, with its counts, hours in both timezones, notes and what it points at |
| `client/src/lib/compare.test.ts` | 32 | Two periods compared: the summary's own numbers for each, changes that are clear and ones that could be luck, one bad day, evenings and nights counted in both, the hours that changed the most, missing readings and a clock change; and every sentence, with its hours in both timezones and what it frames |
| `client/src/lib/activity.test.ts` | 18 | Alerts pieced together from Dexcom's records, logged events with their edited and deleted versions, answers that can't be read, the counts, which mark a pointer is on, and keeping icons apart |
| `client/src/lib/alertSettings.test.ts` | 4 | The alert settings in words, the schedules in force, and which devices count as in use |
| `client/src/lib/whyEmpty.test.ts` | 14 | What an empty row says: alerts that are off, limits that weren't reached, alerts that wait or haven't come through yet, and only that there were none when the settings or readings leave room for doubt |
| `client/src/lib/chartAxis.test.ts` | 10 | Vertical range widening, tick steps, and the draw timings that start the live tail where the official line ends and the shading after both |
| `client/src/lib/timeMarks.test.ts` | 12 | The timeline's time marks: even hours, the start of each day or week, in both timezones and through clock changes, closer together over a few hours or minutes, and that labels never touch or leave the chart at any width. The same for the even hours of one 24-hour clock |
| `client/src/lib/queryWindow.test.ts` | 10 | The default 24-hour window and its rounding to the minute, the quick ranges staying within Dexcom's 30 days, Sandbox windows ending at the newest reading, and the earlier period: just before the range or from a day that's picked, never running into it, and through clock changes |
| `client/src/lib/export.test.ts` | 17 | CSV / JSON / PNG export helpers, including the `source` column, the files' names, the PNG's chart text being drawn by the canvas in the page's font, its touch marks and "Now" line being left out, the image growing to fit its header, and the chart for paper: its colours and its size |
| `client/src/lib/pdf.test.ts` | 12 | The PDF writer: a file whose parts are where its table says, one letter-size page, shapes and pictures measured from the top left, and text that's as wide as Helvetica, wrapped between words and without signs the font lacks |
| `client/src/lib/report.test.ts` | 22 | The page to print: its numbers and words in every view, a night target, both timezones, and over 1 to 30 days with short and long texts, that nothing overlaps, runs off the page or is too small to read. Also that the time-in-range bands can be told apart without colour |
| `client/src/hooks/useFinishableChart.test.ts` | 6 | A chart finishes when it's told to, and can be copied at another size and is then as it was, even when copying fails |
| `client/src/components/ExportMenu.test.ts` | 7 | The download menu: what it offers in a view with a chart, a table or neither, and what each line saves; and that each raw response can be copied and downloaded |
| `client/src/components/finishedChart.test.ts` | 24 | On the timeline, the average day, each day's lines and the comparison: a chart told to finish is drawn whole, with the live readings and the limits still dashed, it's drawn at the size it's asked for, its caption makes sense in black and white, and a touch adds nothing to it but the marks the PNG leaves out. The timeline's lane and time marks keep to the chart's own time axis, the marks' lines leave the lane's words clear, and its empty rows say why. The other three have the even hours, on a computer and on a phone |
| `client/src/components/nightTarget.test.ts` | 10 | A target at night: the band steps on the hour on both charts, stays inside the plot and doesn't crowd a phone, every fill is clipped to it, a reading's colour goes by the target at its time in the tooltips and on the live card, the summary gets its day and night lines, and the table marks the night's hours |
| `client/src/components/PatternsCard.test.ts` | 14 | The patterns card: its three tiles, a square for each day in weeks with dates where there's room, the button, and the placeholder's height; and the frames on both charts, in the right place, inside the plot, marked to stay out of the PNG, and without adding a part to the chart |
| `client/src/components/CompareView.test.ts` | 14 | The comparison: its words, bars and table, which arrows are green, amber or grey, and the placeholder's height; its chart, with the earlier period dashed, the gaps shaded the right colour, the frames in place and marked to stay out of the PNG, and none adding a part to the chart; and the box for the earlier period's day |
| `client/src/components/EachDayChart.test.ts` | 31 | Each day's chart: a line per day in three colours, the "Now" line, room for every reading, and nothing the PNG can't draw; the picked line, its dot and the box over it; the row of days, to the eye and to a screen reader; what it says about a day or a group; and what it says in the PNG's header, the menu and on paper |
| `client/src/components/ActivityView.test.ts` | 2 | The counts say why an alert has none in place of its numbers, and don't explain what couldn't be loaded |
| `server/dexcom.credentials.test.ts` | 2 | Dexcom credentials are configured |
| `server/auth.logout.test.ts` | 1 | Session cookie is cleared on logout |
| `server/docs.test.ts` | 5 | Every file named in this document, the README and `DEPLOY.md` exists, the README's project layout is complete, and this table has every test file and adds up |

**Two of these fail without Dexcom credentials**: both `dexcom.credentials` tests assert the `DEXCOM_*` variables are non-empty. A clean local run is therefore **544 passed / 2 failed** — treat that as the baseline rather than a regression. Nothing else needs a database or network: the router tests mock `getDb()`, the Share client tests use a scripted transport, the `dexcom.latest` tests blank the Share credentials, and the redirect tests send every request to this machine, so no test contacts Dexcom.

### 11.8 Local Development

To run the application locally:

```bash
# Install dependencies
pnpm install

# Set environment variables: copy the template and fill in what you need
cp .env.example .env

# Start the dev server (hot-reloading enabled)
pnpm dev
```

The dev server prefers port 3000 but scans upward for the first free port (`findAvailablePort` in `server/_core/index.ts`), so check the `Server running on ...` line for the actual URL. Remember to add `http://localhost:<port>/api/dexcom/callback` as a redirect URI in your Dexcom developer app settings for local testing.

Without a `DATABASE_URL` the app still boots and the Connect and API Info tabs render, but `getDb()` returns `null`, so the connection status is always disconnected and the EGV Data tab stays disabled.

Without `VIEWER_PASSWORD` the dev server skips sign-in and treats every visitor as admin, logging a warning at startup. Set it, and optionally `ADMIN_PASSWORD`, to try the sign-in flow; `SESSION_SECRET` is optional in development, where sessions just don't survive a restart. Live data needs the Share variables. Set them only with the wearer's agreement, and never try a wrong password against a real account (§3.4).

---

## 12. References

[1]: https://developer.dexcom.com/docs "Dexcom Developer API Documentation"
[2]: https://tidbcloud.com/docs "TiDB Cloud Documentation"
[3]: https://docs.render.com "Render Documentation"
[4]: https://developer.dexcom.com/docs/dexcomv3/endpoint-overview "Dexcom API v3 — Endpoint Overview (data delay)"
[5]: https://github.com/gagebenne/pydexcom "pydexcom — Python API for Dexcom Share"
