# Dexcom EGV Tester

A developer tool for exercising the [Dexcom API](https://developer.dexcom.com/docs). Authenticate via OAuth2 against the Sandbox or Production environment, pull Estimated Glucose Values, and inspect the raw responses. In Production it can also show the current reading from Dexcom Share, which the official API delays by an hour.

The whole site sits behind a password. A **viewer** password opens the EGV Data tab and the live reading; a separate **admin** password also opens Connect and API Info. One set of OAuth tokens is stored per environment, so the last admin to authenticate owns the active connection.

---

## What it does

- **OAuth2 against either environment** — Sandbox (`sandbox-api.dexcom.com`, test users, no password) or Production (`api.dexcom.com`, real credentials and real patient data). The UI defaults to Production and warns you about it.
- **EGV queries** with one-click ranges from 24 hours to 30 days, and a date-range picker that defaults to the last 24 hours, validated against Dexcom's 30-day-per-request cap.
- **Summary of the fetched range** — average, GMI (an estimated A1C), standard deviation, variability and sensor coverage, with the usual clinical goals beside them, and a five-band time-in-range bar.
- **A target range admins can set for everyone**, 80–180 mg/dL to start with, and a different one at night if wanted. The charts and every percentage follow it.
- **Glucose timeline chart** with a vertical range admins can set for everyone, target-range shading, low/high/urgent-low thresholds, highs and lows filled in, and trend arrows and rate-of-change on hover.
- **Average day and statistics** in the same card, for ranges of 3 days or more — every day laid over one 24-hour clock, with the median, shaded bands for how much it varies and a line at the current time, or each day as a line of its own, any of which can be picked out; and time in range, average and spread by hour or weekday.
- **Patterns in plain words**, for ranges of 7 days or more — when highs and lows keep coming back, such as "High on most evenings, 7–9 PM", on how many days and which ones, and the best day. Each can be pointed out on the chart.
- **Comparison with an earlier period**, for ranges of 7 days or more — the same number of days just before, or from any earlier date: what changed, in words, on one chart and in numbers, and whether it's more than chance.
- **Alerts and logged events** — the alerts the Dexcom app raised, and the insulin and fingersticks logged in it, in a lane under the timeline and in a view of their own: how often each comes and when in the day, or a list. Where there are none it says why, such as a limit that was never reached. Below them, the alert limits set on the device. Which entries Dexcom passes on [depends on the app](DOCUMENTATION.md#31-dexcom-api).
- **UTC / local timezone toggle** applied consistently across inputs, axis labels, tooltips and exports. Dates are always converted to UTC before hitting the API.
- **Raw response viewer** with syntax highlighting, so you can see exactly what Dexcom returned.
- **Live current glucose (Production, optional)** — the official API runs an hour behind. With Dexcom Share credentials configured, a card above the tabs shows the latest reading, its trend and its age, refreshed every minute, and queries that run up to the present are extended with Share readings, drawn dashed. Share is unofficial; see [DOCUMENTATION.md §3.4](DOCUMENTATION.md#34-dexcom-share-optional).
- **Sign-in with two roles** — viewer and admin passwords, signed session cookies, and a limit on failed attempts, all enforced on the server for every page and API call. HTTPS is enforced with an HSTS header.
- **Exports**, each next to what it saves — a PNG of the chart on screen with a metadata header, the readings as CSV (with a `source` column marking live ones), one letter-size page as a PDF to print or send, with the summary, what's on screen and the patterns, and each raw response as JSON.

---

## Quickstart

Requires Node 22.12+ (the test runner needs it; building and running the server work from 20.19) and pnpm.

```bash
pnpm install
```

Copy the template and fill in what you need (see [Environment variables](#environment-variables)):

```bash
cp .env.example .env
```

Without `VIEWER_PASSWORD`, the dev server skips sign-in and treats every visitor as admin. Production never does: it shows a "not configured" page until `VIEWER_PASSWORD` and `SESSION_SECRET` are set.

```bash
pnpm dev
```

The server prefers port 3000 and scans upward if it's taken — watch the startup line for the actual URL. Register `http://localhost:<port>/api/dexcom/callback` as a redirect URI in your Dexcom developer app before trying the OAuth flow locally.

| Command | What it does |
|---|---|
| `pnpm dev` | Dev server with hot reload |
| `pnpm build` | Production build (client via Vite, server via esbuild) |
| `pnpm start` | Serve the production build |
| `pnpm check` | Type-check with `tsc --noEmit` |
| `pnpm test` | Run the Vitest suite |
| `pnpm format` | Format with Prettier |
| `pnpm db:push` | Generate and apply Drizzle migrations |

Without a `DATABASE_URL` the app still boots, but the EGV Data tab stays disabled. Without the Dexcom credentials, the two tests in `dexcom.credentials.test.ts` fail. Both are expected locally.

---

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | Yes | MySQL-compatible connection string. Keep the `?ssl={"rejectUnauthorized":true}` suffix for TiDB Cloud. |
| `DEXCOM_CLIENT_ID` | Yes | From the Dexcom developer portal |
| `DEXCOM_CLIENT_SECRET` | Yes | From the Dexcom developer portal |
| `VIEWER_PASSWORD` | Yes in prod | Opens the site: EGV Data and the live card. Without it, production shows a "not configured" page and development skips sign-in. |
| `ADMIN_PASSWORD` | Recommended | Also opens Connect and API Info, which stay locked without it. Make it different from the viewer password. |
| `SESSION_SECRET` | Yes in prod | Random key that signs session cookies. `render.yaml` has Render generate it. Changing it signs everyone out. |
| `DEXCOM_SHARE_USERNAME` | No | The CGM wearer's own Dexcom login (not a follower's). Turns on live data. |
| `DEXCOM_SHARE_PASSWORD` | No | Password for that login. Dexcom locks accounts after repeated failed sign-ins, so keep it current. |
| `NODE_ENV` | Yes in prod | Must be `production` for deployed builds |
| `PORT` | No | Render sets this automatically |

---

## Project layout

```
client/src/
  pages/            Home (tabs), NotFound
  components/       EgvChart, TimeAxis, TargetBand, ActivityLane, AverageDayChart, EachDayChart, clockParts, GlucoseStatsTable, ActivityView, GlucoseSummaryCard, PatternsCard, SpotlightFrames, CompareView, ExportMenu, EmptyView, AlertSettingsCard, LiveGlucoseCard, SegmentedControl, TargetControl, ChartRangeControl, JsonViewer, ErrorBoundary, ui/ (shadcn)
  lib/              timezone, export, report, pdf, glucose, targets, glucoseStats, dayProfile, eachDay, patterns, patternWords, compare, compareWords, activity, alertSettings, whyEmpty, mergeLiveReadings, chartAxis, timeMarks, queryWindow, trpc, utils
  hooks/            useFinishableChart, useNow, useComposition, useMobile, usePersistFn
server/
  dexcom.ts         Dexcom service layer: tokens, refresh, API calls
  dexcomShare.ts    Dexcom Share client for live readings
  settings.ts       Site-wide settings (the chart range and the targets), stored in app_settings
  dexcomRoutes.ts   Express OAuth routes (admin only)
  routers.ts        tRPC procedures (auth.*, dexcom.*, settings.*)
  _core/            server entry, sign-in and sessions (session.ts), tRPC setup, Vite middleware
shared/
  const.ts          Dexcom base URLs and shared types
  dexcomActivity.ts The shape of Dexcom's alert, event and device records
drizzle/schema.ts   Database tables
```

---

## Documentation

- **[DOCUMENTATION.md](DOCUMENTATION.md)** — architecture, database schema, the OAuth2 flow end to end, Dexcom Share and sign-in, per-file reference, and maintenance runbook.
- **[DEPLOY.md](DEPLOY.md)** — deploying to Render with TiDB Cloud.

## License

MIT
