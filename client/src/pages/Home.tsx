import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { trpc } from "@/lib/trpc";
import { EgvChart } from "@/components/EgvChart";
import { AverageDayChart } from "@/components/AverageDayChart";
import { BELOW_EACH_DAY, EachDayChart } from "@/components/EachDayChart";
import { CompareView, EarlierPicker } from "@/components/CompareView";
import { EmptyView } from "@/components/EmptyView";
import { ExportMenu } from "@/components/ExportMenu";
import { GlucoseStatsTable, STATS_TABLE_HEIGHT, StatsLegend, type StatsGrouping } from "@/components/GlucoseStatsTable";
import { SegmentedControl } from "@/components/SegmentedControl";
import { LiveGlucoseCard } from "@/components/LiveGlucoseCard";
import { ChartRangeControl } from "@/components/ChartRangeControl";
import { TargetControl } from "@/components/TargetControl";
import { GlucoseSummaryCard } from "@/components/GlucoseSummaryCard";
import { PatternsCard } from "@/components/PatternsCard";
import { SpotlightKey } from "@/components/SpotlightFrames";
import { LANE_PX } from "@/components/ActivityLane";
import { ACTIVITY_VIEW_HEIGHT, ActivityView, type ActivityLayout } from "@/components/ActivityView";
import { AlertSettingsCard } from "@/components/AlertSettingsCard";
import { alertMarks, eventMarks, glucoseLookup, readRecords } from "@/lib/activity";
import { deviceSettings } from "@/lib/alertSettings";
import { whyEmpty } from "@/lib/whyEmpty";
import { COMPARE_MIN_DAYS, comparePeriods } from "@/lib/compare";
import { periodNames } from "@/lib/compareWords";
import { parseUtc } from "@/lib/glucose";
import { describeWindow, summarizeGlucose } from "@/lib/glucoseStats";
import { PROFILE_MIN_DAYS } from "@/lib/dayProfile";
import { mergeLiveReadings } from "@/lib/mergeLiveReadings";
import { findPatterns, PATTERNS_MIN_DAYS } from "@/lib/patterns";
import { describePatterns, type Finding } from "@/lib/patternWords";
import { DEFAULT_WINDOW_HOURS, MAX_WINDOW_DAYS, RANGE_PRESETS, earlierWindow, hoursBefore, lastHoursWindow } from "@/lib/queryWindow";
import { JsonViewer } from "@/components/JsonViewer";
import {
  formatDate, formatDateTime, getLocalTimezoneAbbr, getLocalTimezoneName,
  inputToApiDate, apiDateToInput,
} from "@/lib/timezone";
import {
  Activity, CheckCircle2, Circle, Clock, ExternalLink, Loader2, Plug, PlugZap,
  Terminal, Unplug, XCircle, Globe, FlaskConical, Lock, LogOut, ShieldCheck,
} from "lucide-react";
import { chartOnPaper, exportChartPng, exportCsv, exportPdf, type ChartExportMeta } from "@/lib/export";
import { makeReport, type ReportView } from "@/lib/report";
import type { ChartHandle } from "@/hooks/useFinishableChart";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { DexcomEnv, GlucoseTargets, TimezoneMode } from "../../../shared/const";
import { CHART_RANGE_DEFAULT, DEXCOM_BASE_URLS, TARGETS_DEFAULT } from "../../../shared/const";

const TREND_MAP: Record<string, { arrow: string; range: string }> = {
  doubleUp: { arrow: "\u2B06\u2B06", range: "(+3 to +8)" },
  singleUp: { arrow: "\u2B06", range: "(+2 to +3)" },
  fortyFiveUp: { arrow: "\u2197", range: "(+1 to +2)" },
  flat: { arrow: "\u2192", range: "(-1 to +1)" },
  fortyFiveDown: { arrow: "\u2198", range: "(-2 to -1)" },
  singleDown: { arrow: "\u2B07", range: "(-3 to -2)" },
  doubleDown: { arrow: "\u2B07\u2B07", range: "(-8 to -3)" },
};

// On phones the tab list is a three-column grid, so triggers get their own height
// and may wrap, and their leading icons are hidden to leave room for the lock on
// admin tabs. From sm up we hand height and nowrap back to the Tabs primitive.
const TAB_TRIGGER_CLS =
  "font-mono text-xs data-[state=active]:bg-card h-auto min-h-8 w-full whitespace-normal py-1.5 leading-tight sm:h-[calc(100%-1px)] sm:w-auto sm:whitespace-nowrap sm:py-1";

/** The ways to look at the fetched readings. One card shows one at a time, starting with the timeline. */
type DataView = "timeline" | "average" | "stats" | "alerts" | "compare";
const DATA_VIEWS: ReadonlyArray<{ value: DataView; label: string; short?: string }> = [
  { value: "timeline", label: "Timeline" },
  { value: "average", label: "Average day", short: "Average" },
  { value: "stats", label: "Statistics", short: "Stats" },
  { value: "alerts", label: "Alerts" },
  { value: "compare", label: "Compare" },
];
/** The two ways to lay every day over one 24-hour clock: how much they vary, or each as a line of its own. */
type DayDrawing = "bands" | "each";
const DAY_DRAWINGS: ReadonlyArray<{ value: DayDrawing; label: string }> = [
  { value: "bands", label: "Bands" },
  { value: "each", label: "Each day" },
];
const ACTIVITY_LAYOUTS: ReadonlyArray<{ value: ActivityLayout; label: string }> = [
  { value: "counts", label: "Counts" },
  { value: "list", label: "List" },
];
const STATS_GROUPINGS: ReadonlyArray<{ value: StatsGrouping; label: string }> = [
  { value: "hour", label: "By hour" },
  { value: "weekday", label: "By weekday" },
];

/** Height of the lines below each view: its legend, which wraps to more rows on smaller screens, and the average day's note. The statistics' placeholder holds its real legend instead, and the comparison has a placeholder of its own. */
const BELOW_VIEW: Record<Exclude<DataView, "stats" | "compare">, string> = {
  timeline: "min-h-15 sm:min-h-9.5 lg:min-h-0",
  average: "min-h-24.5 sm:min-h-15.25 lg:min-h-9.75",
  alerts: "min-h-16 sm:min-h-8 lg:min-h-4",
};

/**
 * Placeholder shown in the selected view while an EGV query is in flight.
 *
 * Reserves the view's height so the page does not jump when it lands: a chart
 * with its lane, a full table or a list, and the lines below them, which the
 * summary follows on a phone and the alert settings on wider screens.
 * Both animations here are opacity/transform only — animate-pulse and
 * animate-spin run on the compositor, so they keep moving through the
 * main-thread work of rendering several thousand points, which is precisely
 * the stretch a JS-driven indicator would freeze for.
 */
function DataViewSkeleton({ view, statsBy, dayDrawing, days, targets }: { view: Exclude<DataView, "compare">; statsBy: StatsGrouping; dayDrawing: DayDrawing; days: number | null; targets: GlucoseTargets }) {
  const label = days === null ? null : days >= 1 ? String(Math.round(days)) : days.toFixed(1);
  const height = { timeline: 320 + LANE_PX, average: 320, stats: STATS_TABLE_HEIGHT[statsBy], alerts: ACTIVITY_VIEW_HEIGHT }[view];
  return (
    <>
      <Skeleton className="w-full rounded-md" style={{ height }} />
      <div className="grid *:col-start-1 *:row-start-1">
        <div className={"flex flex-wrap content-start items-center gap-x-2 gap-y-1 mt-4 text-xs font-mono text-muted-foreground " + (view === "stats" ? "" : view === "average" && dayDrawing === "each" ? BELOW_EACH_DAY : BELOW_VIEW[view])}>
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span>
            Fetching{label ? <> <span className="text-foreground">{label} days</span> of</> : null} EGV data{"\u2026"}
          </span>
          {days !== null && days > 7 && (
            <span className="text-[10px]">(large ranges can take a few seconds)</span>
          )}
        </div>
        {view === "stats" && <StatsLegend targets={targets} className="invisible" />}
      </div>
    </>
  );
}

/** Shown instead of a view that compares days or periods when the range is too short for it. */
function NeedsMoreDays({ view, onLoad, disabled }: { view: DataView; onLoad: () => void; disabled: boolean }) {
  return (
    <EmptyView action="Load 14 days" onAction={onLoad} disabled={disabled}>
      {view === "compare"
        ? `Single days differ a lot whatever happens, so comparing two periods takes at least ${COMPARE_MIN_DAYS} days in each.`
        : `The average day and the statistics compare days with each other, so they need a range of at least ${PROFILE_MIN_DAYS} days.`}
    </EmptyView>
  );
}

const TABS = ["connect", "data", "info"] as const;

/**
 * Shown in place of a settings tab until the admin password is entered.
 * Posts straight to the server's sign-in route, which upgrades the session
 * and sends the browser back to this same tab.
 */
function AdminOnlyCard({ tab, adminEnabled }: { tab: string; adminEnabled: boolean }) {
  return (
    <Card className="bg-card border-border max-w-md">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2"><Lock className="h-4 w-4 text-primary" />Admin only</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {adminEnabled ? (
          <>
            <p className="text-xs text-muted-foreground">
              This tab manages the Dexcom connection and other settings. Enter the admin password to open it.
            </p>
            <form method="post" action="/login" className="space-y-3">
              <input type="hidden" name="next" value={`/?tab=${tab}`} />
              <input type="hidden" name="want" value="admin" />
              <input type="text" name="username" value="dexcom-egv-tester" autoComplete="username" readOnly hidden aria-hidden="true" tabIndex={-1} />
              <Input type="password" name="password" autoComplete="current-password" placeholder="Admin password" required aria-label="Admin password" className="font-mono text-sm bg-input border-border" />
              <Button type="submit" className="w-full"><ShieldCheck className="h-4 w-4 mr-2" />Unlock</Button>
            </form>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            Admin access isn't configured on this server. Set <code className="font-mono">ADMIN_PASSWORD</code> in the hosting environment to enable it.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function OAuthStep({ step, title, description, status }: { step: number; title: string; description: string; status: "pending" | "complete" | "ready" }) {
  const cls = status === "complete"
    ? "bg-green-500/10 text-green-400 border border-green-500/30"
    : status === "ready"
      ? "bg-primary/10 text-primary border border-primary/30"
      : "bg-secondary text-muted-foreground border border-border";
  const textCls = status === "complete" ? "text-green-400" : status === "ready" ? "text-primary" : "text-muted-foreground";
  return (
    <div className="flex items-start gap-3">
      <div className={"w-6 h-6 rounded-full flex items-center justify-center text-xs font-mono shrink-0 " + cls}>
        {status === "complete" ? "\u2713" : step}
      </div>
      <div>
        <p className={"text-sm font-medium " + textCls}>{title}</p>
        <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
      </div>
    </div>
  );
}

function ParamRow({ name, type, required, description }: { name: string; type: string; required?: boolean; description: string }) {
  return (
    <div className="flex flex-col gap-0.5 px-3 py-2 rounded-md bg-secondary/30">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <code className="text-xs text-primary">{name}</code>
        <span className="text-[10px] text-muted-foreground">{type}</span>
        {required && <Badge variant="outline" className="text-[10px] h-4 px-1 border-destructive/30 text-destructive">required</Badge>}
      </div>
      <span className="text-[11px] text-muted-foreground">{description}</span>
    </div>
  );
}

function EnvToggle({ env, onChange }: { env: DexcomEnv; onChange: (env: DexcomEnv) => void }) {
  return (
    <div className="flex shrink-0 items-center gap-1 p-0.5 rounded-lg bg-secondary/50 border border-border">
      <button
        onClick={() => onChange("sandbox")}
        className={
          "flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-mono whitespace-nowrap transition-all " +
          (env === "sandbox"
            ? "bg-amber-500/15 text-amber-400 border border-amber-500/30"
            : "text-muted-foreground hover:text-foreground")
        }
      >
        <FlaskConical className="h-3 w-3 shrink-0" />
        Sandbox
      </button>
      <button
        onClick={() => onChange("production")}
        className={
          "flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-mono whitespace-nowrap transition-all " +
          (env === "production"
            ? "bg-green-500/15 text-green-400 border border-green-500/30"
            : "text-muted-foreground hover:text-foreground")
        }
      >
        <Globe className="h-3 w-3 shrink-0" />
        Production
      </button>
    </div>
  );
}

function TimezoneToggle({ timezone, onChange }: { timezone: TimezoneMode; onChange: (tz: TimezoneMode) => void }) {
  const localAbbr = getLocalTimezoneAbbr();
  return (
    <div className="flex shrink-0 items-center gap-1 p-0.5 rounded-lg bg-secondary/50 border border-border">
      <button
        onClick={() => onChange("utc")}
        className={
          "flex shrink-0 items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono whitespace-nowrap transition-all " +
          (timezone === "utc"
            ? "bg-blue-500/15 text-blue-400 border border-blue-500/30"
            : "text-muted-foreground hover:text-foreground")
        }
      >
        UTC
      </button>
      <button
        onClick={() => onChange("local")}
        className={
          "flex shrink-0 items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono whitespace-nowrap transition-all " +
          (timezone === "local"
            ? "bg-blue-500/15 text-blue-400 border border-blue-500/30"
            : "text-muted-foreground hover:text-foreground")
        }
      >
        {localAbbr}
      </button>
    </div>
  );
}

/** The last `hours` hours, ending now, as values for the date inputs. */
function defaultWindowInputs(tz: TimezoneMode, hours = DEFAULT_WINDOW_HOURS) {
  const { start, end } = lastHoursWindow(hours);
  return { start: apiDateToInput(start.toISOString(), tz), end: apiDateToInput(end.toISOString(), tz) };
}

/** The `hours` up to Sandbox's newest reading, as values for the date inputs. */
function sandboxWindowInputs(endSystemTime: string, tz: TimezoneMode, hours = DEFAULT_WINDOW_HOURS) {
  const { start, end } = hoursBefore(new Date(endSystemTime).getTime(), hours);
  return { start: apiDateToInput(start.toISOString(), tz), end: apiDateToInput(end.toISOString(), tz) };
}

export default function Home() {
  const chartRef = useRef<ChartHandle>(null);
  const [activeTab, setActiveTab] = useState("data");
  // A tab named in the URL (e.g. after unlocking) wins over the automatic choice.
  const requestedTab = useRef<string | null>(null);
  const defaultsAppliedFor = useRef<DexcomEnv | null>(null);
  // Production opens on the last 24 hours. While a quick range is selected,
  // fetching re-measures it from the current time; editing a date clears it.
  const [initialWindow] = useState(() => defaultWindowInputs("local"));
  const [startDate, setStartDate] = useState(initialWindow.start);
  const [endDate, setEndDate] = useState(initialWindow.end);
  /** The selected quick range, in hours, or null when the dates were set by hand. */
  const [preset, setPreset] = useState<number | null>(DEFAULT_WINDOW_HOURS);
  const [queryEnabled, setQueryEnabled] = useState(false);
  const [dexcomEnv, setDexcomEnv] = useState<DexcomEnv>("production");
  const [timezone, setTimezone] = useState<TimezoneMode>("local");
  const [view, setView] = useState<DataView>("timeline");
  const [statsBy, setStatsBy] = useState<StatsGrouping>("hour");
  const [dayDrawing, setDayDrawing] = useState<DayDrawing>("bands");
  const [activityLayout, setActivityLayout] = useState<ActivityLayout>("counts");
  /** The pattern the chart is pointing at. */
  const [shownPattern, setShownPattern] = useState<Finding["kind"] | null>(null);
  const viewsTop = useRef<HTMLDivElement>(null);
  /** The day the period to compare with starts on, or null for the one just before the range. */
  const [earlierFrom, setEarlierFrom] = useState<string | null>(null);

  const localAbbr = getLocalTimezoneAbbr();
  const localName = getLocalTimezoneName();
  const tzLabel = timezone === "utc" ? "UTC" : localAbbr;

  const me = trpc.auth.me.useQuery(undefined, { refetchOnWindowFocus: false });
  const isAdmin = me.data?.role === "admin";
  const signOut = trpc.auth.logout.useMutation({
    onSettled: () => window.location.assign("/login"),
  });

  const dexcomStatus = trpc.dexcom.status.useQuery(
    { env: dexcomEnv },
    { refetchOnWindowFocus: false }
  );

  const dataRange = trpc.dexcom.dataRange.useQuery(
    { env: dexcomEnv },
    {
      enabled: dexcomStatus.data?.connected === true,
      refetchOnWindowFocus: false,
      retry: false,
    }
  );

  // Convert input dates to UTC for the API call
  const apiStartDate = inputToApiDate(startDate, timezone);
  const apiEndDate = inputToApiDate(endDate, timezone);

  const queryWindow = { startDate: apiStartDate, endDate: apiEndDate, env: dexcomEnv };
  const queryOptions = { enabled: queryEnabled && !!startDate && !!endDate, refetchOnWindowFocus: false, retry: false } as const;
  const egvQuery = trpc.dexcom.egvs.useQuery(queryWindow, queryOptions);
  // Extras for the same window. The page works without them, so a failure is only noted in the lane.
  const alertsQuery = trpc.dexcom.alerts.useQuery(queryWindow, queryOptions);
  const eventsQuery = trpc.dexcom.events.useQuery(queryWindow, queryOptions);
  const devicesQuery = trpc.dexcom.devices.useQuery(
    { env: dexcomEnv },
    { enabled: dexcomStatus.data?.connected === true, refetchOnWindowFocus: false, retry: false }
  );
  const alerts = useMemo(() => readRecords(alertsQuery.data, alertMarks), [alertsQuery.data]);
  const events = useMemo(() => readRecords(eventsQuery.data, eventMarks), [eventsQuery.data]);
  const marks = useMemo(() => [...(alerts ?? []), ...(events ?? [])].sort((a, b) => a.time - b.time), [alerts, events]);
  const devices = useMemo(() => readRecords(devicesQuery.data, deviceSettings) ?? [], [devicesQuery.data]);
  // Only while there's nothing to show: if trying again fails, what was already loaded stays, with a warning.
  const missing = (loaded: unknown, query: { data?: unknown; error: unknown }, what: string) =>
    loaded ? undefined : query.data || query.error ? `Couldn't load ${what}` : `Loading ${what}\u2026`;
  const alertsNote = missing(alerts, alertsQuery, "Dexcom's alerts");
  const eventsNote = missing(events, eventsQuery, "logged events");
  const outOfDate = [
    alerts && alertsQuery.error && !alertsQuery.isFetching && "Dexcom's alerts",
    events && eventsQuery.error && !eventsQuery.isFetching && "logged events",
  ].filter(Boolean).join(" or ");

  // Live readings from Dexcom Share, refreshed each minute while the tab is
  // visible. Production only: this is the real account, and it must never be
  // mixed into sandbox data.
  const latest = trpc.dexcom.latest.useQuery(undefined, {
    enabled: dexcomEnv === "production",
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const liveReadings = useMemo(
    () => (latest.data?.configured ? latest.data.readings : []),
    [latest.data]
  );
  // The newest live reading, when it's newer than the official data's end.
  const liveEnd = (() => {
    const last = liveReadings.at(-1)?.systemTime;
    const officialEnd = dataRange.data?.egvs?.end?.systemTime;
    return last && officialEnd && parseUtc(last) > parseUtc(officialEnd) ? last : null;
  })();

  // Site-wide display settings; the chart falls back to the default range.
  const settings = trpc.settings.get.useQuery(undefined, { refetchOnWindowFocus: false, staleTime: 5 * 60_000 });
  const chartRange = settings.data?.chartRange ?? CHART_RANGE_DEFAULT;
  const targets = settings.data?.targets ?? TARGETS_DEFAULT;

  const disconnectMutation = trpc.dexcom.disconnect.useMutation({
    onSuccess: () => { toast.success(`Disconnected from Dexcom (${dexcomEnv})`); dexcomStatus.refetch(); },
  });

  // Handle env change: reset query state and refetch status
  const handleEnvChange = (newEnv: DexcomEnv) => {
    setDexcomEnv(newEnv);
    setQueryEnabled(false);
    // Sandbox data isn't live, so its default waits for its data range (below).
    const window = newEnv === "production" ? defaultWindowInputs(timezone) : { start: "", end: "" };
    setStartDate(window.start);
    setEndDate(window.end);
    setPreset(DEFAULT_WINDOW_HOURS);
    setEarlierFrom(null);
    defaultsAppliedFor.current = null;
  };

  // Handle timezone change: convert existing dates to the new timezone display
  const handleTimezoneChange = (newTz: TimezoneMode) => {
    if (startDate) {
      const utcStart = inputToApiDate(startDate, timezone);
      setStartDate(apiDateToInput(utcStart, newTz));
    }
    if (endDate) {
      const utcEnd = inputToApiDate(endDate, timezone);
      setEndDate(apiDateToInput(utcEnd, newTz));
    }
    setTimezone(newTz);
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("dexcom_connected") === "true") {
      const connectedEnv = (params.get("env") as DexcomEnv) || "sandbox";
      handleEnvChange(connectedEnv);
      toast.success(`Successfully connected to Dexcom (${connectedEnv})!`);
      dexcomStatus.refetch();
      setActiveTab("data");
      window.history.replaceState({}, "", "/");
    }
    if (params.get("dexcom_error")) {
      const errorEnv = (params.get("env") as DexcomEnv) || "sandbox";
      handleEnvChange(errorEnv);
      requestedTab.current = "connect";
      setActiveTab("connect");
      const errorMsg = params.get("dexcom_error") || "Unknown error";
      toast.error(`Dexcom ${errorEnv} error: ${errorMsg}`, { duration: 8000 });
      window.history.replaceState({}, "", "/");
    }
  }, []);

  // Sandbox data isn't live, so its default is the last 24 hours of its data.
  // Applied once per visit to Sandbox, and only into empty inputs.
  useEffect(() => {
    if (dexcomEnv !== "sandbox") return;
    const end = dataRange.data?.egvs?.end?.systemTime;
    if (!end || defaultsAppliedFor.current === dexcomEnv) return;
    defaultsAppliedFor.current = dexcomEnv;
    if (startDate || endDate) return;
    const window = sandboxWindowInputs(end, timezone);
    setStartDate(window.start);
    setEndDate(window.end);
  }, [dataRange.data, dexcomEnv]);

  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab && (TABS as readonly string[]).includes(tab)) {
      requestedTab.current = tab;
      setActiveTab(tab);
      window.history.replaceState({}, "", "/");
    }
  }, []);

  useEffect(() => {
    if (dexcomStatus.data === undefined) return;
    if (requestedTab.current) {
      requestedTab.current = null;
      return;
    }
    setActiveTab(dexcomStatus.data.connected ? "data" : "connect");
  }, [dexcomStatus.data?.connected]);

  const handleConnect = async () => {
    try {
      const origin = window.location.origin;
      const response = await fetch(`/api/dexcom/authorize?origin=${encodeURIComponent(origin)}&env=${dexcomEnv}`);
      const data = await response.json();
      if (data.authUrl) window.location.href = data.authUrl;
      else toast.error("Failed to get authorization URL");
    } catch { toast.error("Failed to initiate Dexcom connection"); }
  };

  /** Check a window from the date inputs and, if it's valid, fetch it, even when it's the one already on the page. */
  const runQuery = (startInput: string, endInput: string) => {
    if (!startInput || !endInput) { toast.error("Please enter both start and end dates"); return; }
    const utcStart = inputToApiDate(startInput, timezone);
    const utcEnd = inputToApiDate(endInput, timezone);
    const start = new Date(utcStart);
    const end = new Date(utcEnd);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) { toast.error("Invalid date format"); return; }
    if (start >= end) { toast.error("Start date must be before end date"); return; }
    const diffDays = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
    if (diffDays > MAX_WINDOW_DAYS) { toast.error(`Date range is ${diffDays.toFixed(1)} days. Dexcom API maximum is ${MAX_WINDOW_DAYS} days.`); return; }
    setShownPattern(null);
    // The alert settings aren't tied to a window, so new dates alone wouldn't fetch them again.
    void devicesQuery.refetch({ cancelRefetch: false });
    // React Query fetches by itself only when the window changes or the query is
    // switched on. Asking for the same window again changes neither, so it takes
    // a refetch. Never when the dates are changing: until the next render the
    // query still holds the old window, and would fetch that one.
    if (queryEnabled && utcStart === apiStartDate && utcEnd === apiEndDate) {
      // cancelRefetch: false makes two quick presses share one request.
      for (const query of [egvQuery, alertsQuery, eventsQuery]) void query.refetch({ cancelRefetch: false });
    } else {
      setQueryEnabled(true);
    }
  };

  const handleFetchEgvs = () => {
    let startInput = startDate;
    let endInput = endDate;
    // A quick range in Production means "the last N hours", measured now
    // rather than when it was picked.
    if (dexcomEnv === "production" && preset !== null) {
      ({ start: startInput, end: endInput } = defaultWindowInputs(timezone, preset));
      setStartDate(startInput);
      setEndDate(endInput);
    }
    runQuery(startInput, endInput);
  };

  /** Pick a quick range: set the dates and fetch straight away. */
  const handlePreset = (hours: number) => {
    let window: { start: string; end: string };
    if (dexcomEnv === "production") {
      window = defaultWindowInputs(timezone, hours);
    } else {
      // Sandbox data isn't live, so its ranges end at its newest reading.
      const end = dataRange.data?.egvs?.end?.systemTime;
      if (!end) { toast.error("Sandbox's data range hasn't loaded yet"); return; }
      window = sandboxWindowInputs(end, timezone, hours);
    }
    setPreset(hours);
    setStartDate(window.start);
    setEndDate(window.end);
    runQuery(window.start, window.end);
  };

  const handleExportCsv = () => {
    if (!egvRecords?.length) { toast.error("No data to export"); return; }
    exportCsv(egvRecords, timezone, dexcomEnv, apiStartDate, apiEndDate);
    toast.success("CSV exported successfully");
  };

  const handleExportChart = async () => {
    // Exports the chart on screen; the statistics, and a range too short for the average day, have none.
    const chart = chartRef.current?.finish();
    if (!chart) { toast.error("There's no chart to export in this view"); return; }
    const meta: ChartExportMeta = {
      title: view === "average" ? (dayDrawing === "each" ? "Each Day" : "Average Day") : view === "compare" ? "Two Periods Compared" : "Glucose Timeline",
      startDate: apiStartDate,
      endDate: apiEndDate,
      timezone,
      avgGlucose,
      target: targets.day,
      recordCount,
      liveCount,
      env: dexcomEnv,
      comparedWith: view === "compare" && compared
        ? { startDate: earlier.start, endDate: earlier.end, avgGlucose: compared.comparison.before.mean, recordCount: compared.before.length }
        : undefined,
      note: chartRef.current?.note,
    };
    const success = await exportChartPng(chart, dexcomEnv, meta);
    if (success) toast.success("Chart exported as PNG");
    else toast.error("Failed to export chart");
  };

  /** The summary, what the card is showing and the patterns, on one page of paper. */
  const handleExportPage = async () => {
    const chart = chartRef.current;
    const title = view === "average" ? (dayDrawing === "each" ? "Each day" : "Average day") : view === "compare" ? "Average at each time of day" : "Timeline";
    const shown: ReportView | null =
      view === "stats" ? { kind: "stats", by: statsBy }
      : view === "alerts" ? { kind: "alerts", activity, days: rangeDays! }
      : chart ? {
          kind: "chart", title, caption: chart.caption ?? "", draw: (size) => chartOnPaper(chart, size),
          compared: view === "compare" && compared ? { comparison: compared.comparison, before: earlier } : undefined,
        }
      : null;
    if (!shown || !summary) { toast.error("There's nothing to put on the page yet"); return; }
    try {
      const file = await makeReport({ summary, records: egvRecords!, liveCount, window: { start: apiStartDate, end: apiEndDate }, timezone, targets, env: dexcomEnv, view: shown, findings });
      exportPdf(file, dexcomEnv);
      toast.success("Your page is ready as a PDF");
    } catch (err) {
      console.error("The page couldn't be saved:", err);
      toast.error("Failed to save the page");
    }
  };

  const officialRecords: any[] | undefined = egvQuery.data?.records;
  // Official records with any newer live readings spliced on the end. Recomputed
  // as live data refreshes, so a window ending now keeps growing.
  const merge = useMemo(
    () =>
      officialRecords
        ? mergeLiveReadings(officialRecords, liveReadings as any[], {
            start: apiStartDate,
            end: apiEndDate,
            enabled: dexcomEnv === "production",
            queriedAt: egvQuery.dataUpdatedAt,
          })
        : null,
    [officialRecords, liveReadings, apiStartDate, apiEndDate, dexcomEnv, egvQuery.dataUpdatedAt]
  );
  const egvRecords: any[] | undefined = merge?.records;
  const recordCount = egvRecords?.length ?? 0;
  const liveCount = merge?.liveCount ?? 0;

  // Memoized: the summary card and the PNG header both read it, and it
  // includes live readings, so it updates as they arrive.
  const summary = useMemo(
    () => (egvRecords?.length ? summarizeGlucose(egvRecords, { start: apiStartDate, end: apiEndDate }, targets) : null),
    [egvRecords, apiStartDate, apiEndDate, targets]
  );
  const avgGlucose = summary?.mean ?? null;
  // Memoized, so the chart's lane is only redrawn when something in it changes.
  const glucoseAt = useMemo(() => glucoseLookup(egvRecords ?? []), [egvRecords]);
  const why = useMemo(() => whyEmpty(devices, egvRecords ?? []), [devices, egvRecords]);
  const activity = useMemo(() => ({ marks, alertsNote, eventsNote, glucoseAt, why }), [marks, alertsNote, eventsNote, glucoseAt, why]);
  const baseUrl = DEXCOM_BASE_URLS[dexcomEnv];
  const isProduction = dexcomEnv === "production";

  // Calculate range days for display
  const rangeDays = startDate && endDate
    ? (() => {
        const utcS = inputToApiDate(startDate, timezone);
        const utcE = inputToApiDate(endDate, timezone);
        const diff = (new Date(utcE).getTime() - new Date(utcS).getTime()) / (1000 * 60 * 60 * 24);
        return isNaN(diff) ? null : diff;
      })()
    : null;

  const comparesDays = rangeDays !== null && rangeDays >= PROFILE_MIN_DAYS;
  const comparesPeriods = rangeDays !== null && rangeDays >= COMPARE_MIN_DAYS;
  const earlier = comparesPeriods ? earlierWindow({ start: apiStartDate, end: apiEndDate }, earlierFrom) : { start: "", end: "", date: "", latest: "" };
  // Only fetched once it's asked for, and after the range itself, so the server handles one long range at a time. It's history, so once is enough.
  const earlierQuery = trpc.dexcom.egvs.useQuery(
    { startDate: earlier.start, endDate: earlier.end, env: dexcomEnv },
    { enabled: view === "compare" && comparesPeriods && recordCount > 0 && !egvQuery.isFetching, staleTime: Infinity, refetchOnWindowFocus: false, retry: false }
  );
  const earlierRecords: any[] | undefined = earlierQuery.data && (earlierQuery.data.records ?? []);
  // Null when there's nothing to compare with, and undefined until both periods are here.
  const compared = useMemo(() => {
    if (!earlierRecords || !egvRecords?.length) return undefined;
    const comparison = comparePeriods({ records: earlierRecords, window: earlier }, { records: egvRecords, window: { start: apiStartDate, end: apiEndDate } }, targets);
    return comparison && { comparison, before: earlierRecords, now: egvRecords };
  }, [earlierRecords, egvRecords, earlier.start, earlier.end, apiStartDate, apiEndDate, targets]);
  const dataStart = dataRange.data?.egvs?.start.systemTime;
  const hasPatterns = rangeDays !== null && rangeDays >= PATTERNS_MIN_DAYS;
  const findings = useMemo(() => {
    const patterns = hasPatterns && egvRecords?.length ? findPatterns(egvRecords, { start: apiStartDate, end: apiEndDate }, targets) : null;
    return patterns && describePatterns(patterns, targets, timezone);
  }, [hasPatterns, egvRecords, apiStartDate, apiEndDate, targets, timezone]);
  const spotlight = findings?.find((f) => f.kind === shownPattern)?.spotlight ?? null;
  /** The one with a frame in the current view. The average day has none for the best day, nor do the statistics and alerts for any. */
  const framedPattern = spotlight && (view === "timeline" || (view === "average" && spotlight.hours.length > 0)) ? shownPattern : null;
  /** Point at a pattern on the chart that shows it best, or stop. */
  const handleShowPattern = (kind: Finding["kind"]) => {
    if (kind === framedPattern) return setShownPattern(null);
    setShownPattern(kind);
    setView(kind === "best" ? "timeline" : "average");
    // To the top of the card, not the card: when that's taller than the screen, "nearest" would show its bottom.
    viewsTop.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card/50 backdrop-blur-sm sticky top-0 z-50">
        {/* One row from lg, wrapped below it. For an admin, one row needs about
            860px, and `container` is no wider than 768px until lg. */}
        <div className="container flex flex-wrap items-center justify-between gap-y-2 py-2 lg:h-14 lg:flex-nowrap lg:py-0">
          <div className="flex min-w-0 items-center gap-3">
            <div className="w-8 h-8 shrink-0 rounded-md bg-primary/10 flex items-center justify-center">
              <Terminal className="h-4 w-4 text-primary" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold tracking-tight">Dexcom EGV Tester</h1>
              <p className="text-[10px] font-mono text-muted-foreground truncate">{baseUrl.replace("https://", "")}</p>
            </div>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:flex-nowrap lg:gap-3">
            <TimezoneToggle timezone={timezone} onChange={handleTimezoneChange} />
            <Separator orientation="vertical" className="h-6 hidden lg:block" />
            <EnvToggle env={dexcomEnv} onChange={handleEnvChange} />
            <Separator orientation="vertical" className="h-6 hidden lg:block" />
            <div className="flex shrink-0 items-center gap-2 px-3 py-1.5 rounded-md bg-secondary/50 border border-border">
              {dexcomStatus.data?.connected ? (
                <><Circle className="h-2 w-2 shrink-0 fill-green-400 text-green-400" /><span className="text-xs font-mono text-green-400 whitespace-nowrap">Connected</span></>
              ) : (
                <><Circle className="h-2 w-2 shrink-0 fill-muted-foreground text-muted-foreground" /><span className="text-xs font-mono text-muted-foreground whitespace-nowrap">Disconnected</span></>
              )}
            </div>
            {me.data?.signInRequired && (
              <>
                <Separator orientation="vertical" className="h-6 hidden lg:block" />
                {isAdmin && <Badge variant="secondary" className="font-mono text-[10px] bg-primary/10 text-primary border-primary/20">Admin</Badge>}
                <Button variant="ghost" size="sm" onClick={() => signOut.mutate()} disabled={signOut.isPending} aria-label="Sign out" className="h-8 px-2 text-xs font-mono text-muted-foreground hover:text-foreground">
                  <LogOut className="h-3.5 w-3.5 md:mr-1.5" /><span className="hidden md:inline">Sign out</span>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="container py-6">
        {dexcomEnv === "production" && (
          <LiveGlucoseCard className="mb-6" data={latest.data} isLoading={latest.isLoading} timezone={timezone} targets={settings.isPending ? null : targets} />
        )}
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="grid w-full grid-cols-3 h-auto gap-1 sm:inline-flex sm:w-fit sm:h-9 sm:gap-0 bg-secondary/50 border border-border mb-6">
            <TabsTrigger value="connect" className={TAB_TRIGGER_CLS}><Plug className="h-3.5 w-3.5 mr-1.5 shrink-0 max-sm:hidden" />Connect{!isAdmin && <Lock className="h-3 w-3 ml-1.5 shrink-0 opacity-60" aria-label="Admin only" />}</TabsTrigger>
            <TabsTrigger value="data" className={TAB_TRIGGER_CLS} disabled={!dexcomStatus.data?.connected}><Activity className="h-3.5 w-3.5 mr-1.5 shrink-0 max-sm:hidden" />EGV Data</TabsTrigger>
            <TabsTrigger value="info" className={TAB_TRIGGER_CLS}><ExternalLink className="h-3.5 w-3.5 mr-1.5 shrink-0 max-sm:hidden" />API Info{!isAdmin && <Lock className="h-3 w-3 ml-1.5 shrink-0 opacity-60" aria-label="Admin only" />}</TabsTrigger>
          </TabsList>

          <TabsContent value="connect" className="space-y-6">
            {isAdmin ? (<>
            {isProduction && (
              <Card className="bg-amber-500/5 border-amber-500/20">
                <CardContent className="pt-6">
                  <div className="flex items-start gap-3">
                    <Globe className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-medium text-amber-400">Production Environment</p>
                      <p className="text-xs text-muted-foreground mt-1">
                        You are connecting to the <strong>production</strong> Dexcom API. This will access real patient data.
                        The user who authorizes will sign in with their actual Dexcom account credentials.
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="bg-card border-border">
                <CardHeader><CardTitle className="text-base flex items-center gap-2"><PlugZap className="h-4 w-4 text-primary" />Dexcom OAuth2 Connection</CardTitle></CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-3">
                    <OAuthStep
                      step={1}
                      title="Redirect to Dexcom Login"
                      description={`User is redirected to ${baseUrl.replace("https://", "")} for authentication`}
                      status={dexcomStatus.data?.connected ? "complete" : "pending"}
                    />
                    <OAuthStep
                      step={2}
                      title="User Authorizes Access"
                      description={isProduction ? "User signs in with Dexcom credentials and grants authorization" : "Select sandbox user and grant HIPAA authorization"}
                      status={dexcomStatus.data?.connected ? "complete" : "pending"}
                    />
                    <OAuthStep step={3} title="Exchange Code for Tokens" description="Authorization code exchanged for access + refresh tokens" status={dexcomStatus.data?.connected ? "complete" : "pending"} />
                    <OAuthStep step={4} title="Fetch EGV Data" description="Use bearer token to call /v3/users/self/egvs" status={dexcomStatus.data?.connected ? "ready" : "pending"} />
                  </div>
                  <Separator />
                  {dexcomStatus.data?.connected ? (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 text-sm">
                        <CheckCircle2 className="h-4 w-4 text-green-400" />
                        <span className="text-green-400 font-medium">Connected to Dexcom {isProduction ? "Production" : "Sandbox"}</span>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => disconnectMutation.mutate({ env: dexcomEnv })} disabled={disconnectMutation.isPending} className="text-destructive hover:text-destructive">
                        <Unplug className="h-3.5 w-3.5 mr-1.5" />Disconnect
                      </Button>
                    </div>
                  ) : (
                    <Button onClick={handleConnect} className="w-full">
                      <PlugZap className="h-4 w-4 mr-2" />Connect to Dexcom {isProduction ? "Production" : "Sandbox"}
                    </Button>
                  )}
                </CardContent>
              </Card>

              <Card className="bg-card border-border">
                <CardHeader><CardTitle className="text-base flex items-center gap-2"><Terminal className="h-4 w-4 text-primary" />Setup Instructions</CardTitle></CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-3">
                    <div>
                      <label className="text-xs font-mono text-muted-foreground block mb-1.5">Redirect URI (add this to your Dexcom app)</label>
                      <div className="flex gap-2">
                        <code className="flex-1 min-w-0 px-3 py-2 rounded-md bg-[oklch(0.14_0.012_264)] border border-border text-xs font-mono text-primary break-all">{window.location.origin}/api/dexcom/callback</code>
                        <Button variant="outline" size="sm" className="shrink-0" onClick={() => { navigator.clipboard.writeText(window.location.origin + "/api/dexcom/callback"); toast.success("Copied redirect URI"); }}>Copy</Button>
                      </div>
                    </div>
                    <Separator />
                    <div>
                      <label className="text-xs font-mono text-muted-foreground block mb-1.5">Environment</label>
                      <Badge
                        variant="secondary"
                        className={"font-mono text-xs " + (isProduction ? "bg-green-500/10 text-green-400 border-green-500/20" : "bg-amber-500/10 text-amber-400 border-amber-500/20")}
                      >
                        {isProduction ? "Production" : "Sandbox"}
                      </Badge>
                    </div>
                    <div>
                      <label className="text-xs font-mono text-muted-foreground block mb-1.5">Base URL</label>
                      <code className="text-xs font-mono text-foreground">{baseUrl}</code>
                    </div>
                    {!isProduction && (
                      <div>
                        <label className="text-xs font-mono text-muted-foreground block mb-1.5">Sandbox Users (no password required)</label>
                        <div className="space-y-1">
                          {[{ user: "User7", desc: "G7 Mobile App" }, { user: "User8", desc: "ONE+ Mobile App" }, { user: "User6", desc: "G6 Mobile App" }, { user: "User4", desc: "G6 Touchscreen Receiver" }].map((u) => (
                            <div key={u.user} className="flex items-center gap-2 text-xs font-mono"><span className="text-primary">{u.user}</span><span className="text-muted-foreground">{"\u2014"} {u.desc}</span></div>
                          ))}
                        </div>
                      </div>
                    )}
                    {isProduction && (
                      <div>
                        <label className="text-xs font-mono text-muted-foreground block mb-1.5">Authentication</label>
                        <p className="text-xs text-muted-foreground">
                          In production, users sign in with their real Dexcom account credentials.
                          The data returned will be the actual CGM data from the authorized user's device.
                        </p>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
            </>) : <AdminOnlyCard tab="connect" adminEnabled={me.data?.adminEnabled ?? false} />}
          </TabsContent>

          <TabsContent value="data" className="space-y-6">
            <Card className="bg-card border-border">
              <CardHeader>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <CardTitle className="text-base flex flex-wrap items-center gap-2">
                    <Activity className="h-4 w-4 shrink-0 text-primary" />EGV Query
                    {recordCount > 0 && <Badge variant="secondary" className="font-mono text-xs ml-2">{recordCount} records{liveCount > 0 ? ` · ${liveCount} live` : ""}</Badge>}
                  </CardTitle>
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-mono text-muted-foreground">
                    <Clock className="h-3 w-3 shrink-0" />
                    <span>Times shown in <span className="text-blue-400">{tzLabel}</span></span>
                    {timezone === "local" && <span className="text-[10px]">({localName})</span>}
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  <span className="text-xs font-mono text-muted-foreground">Last</span>
                  <div role="group" aria-label="Quick ranges" className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-secondary/50 border border-border">
                    {RANGE_PRESETS.map(({ hours, label }) => (
                      <button
                        key={hours}
                        type="button"
                        onClick={() => handlePreset(hours)}
                        disabled={egvQuery.isFetching}
                        aria-pressed={preset === hours}
                        className={
                          "px-2.5 py-1 rounded-md border text-xs font-mono whitespace-nowrap transition-all disabled:opacity-50 " +
                          (preset === hours
                            ? "bg-primary/15 text-primary border-primary/30"
                            : "border-transparent text-muted-foreground hover:text-foreground")
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {preset === null && <span className="text-[10px] font-mono text-muted-foreground">custom dates</span>}
                </div>
                {/* One row from md, stacked below it, where two whole dates and the
                    button don't fit. Sandbox's dates include seconds and don't fit
                    until lg, so there the button wraps under them. */}
                <div className="flex flex-col md:flex-row md:flex-wrap gap-3">
                  <div className="flex-1">
                    <label className="text-xs font-mono text-muted-foreground block mb-1.5">startDate ({tzLabel})</label>
                    <Input type="datetime-local" value={startDate} onChange={(e) => { setStartDate(e.target.value); setQueryEnabled(false); setPreset(null); }} className="font-mono text-xs bg-input border-border" />
                  </div>
                  <div className="flex-1">
                    <label className="text-xs font-mono text-muted-foreground block mb-1.5">endDate ({tzLabel})</label>
                    <Input type="datetime-local" value={endDate} onChange={(e) => { setEndDate(e.target.value); setQueryEnabled(false); setPreset(null); }} className="font-mono text-xs bg-input border-border" />
                  </div>
                  <div className="flex items-end">
                    <Button onClick={handleFetchEgvs} disabled={egvQuery.isFetching} className="w-full md:w-auto">
                      {egvQuery.isFetching ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Activity className="h-4 w-4 mr-2" />}Fetch EGVs
                    </Button>
                  </div>
                </div>
                <div className="mt-3 space-y-2">
                  {rangeDays !== null && (() => {
                    const isOver = rangeDays > MAX_WINDOW_DAYS;
                    return (
                      <div className={"px-3 py-2 rounded-md border " + (isOver ? "bg-destructive/10 border-destructive/30" : "bg-secondary/30 border-border")}>
                        <span className={"text-xs font-mono " + (isOver ? "text-destructive" : "text-muted-foreground")}>
                          Selected range: <span className={isOver ? "text-destructive font-medium" : "text-foreground"}>{rangeDays.toFixed(1)} days</span>
                          {isOver && ` (max ${MAX_WINDOW_DAYS} days)`}
                        </span>
                      </div>
                    );
                  })()}
                  {dataRange.data?.egvs && (
                    <div className="px-3 py-2 rounded-md bg-secondary/30 border border-border">
                      <span className="text-xs font-mono text-muted-foreground">
                        Available range: <span className="text-foreground">{formatDate(dataRange.data.egvs.start.systemTime, timezone)}</span>
                        {" \u2192 "}
                        <span className="text-foreground">{formatDate(dataRange.data.egvs.end.systemTime, timezone)}</span>
                        {liveEnd && <>{" \u00B7 live through "}<span className="text-foreground">{formatDate(liveEnd, timezone)}</span></>}
                        {" "}<span className="text-muted-foreground">(max 30-day window per query)</span>
                      </span>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Hidden while trying again: if an earlier fetch of these dates worked, the query keeps its last error until the new one ends. */}
            {egvQuery.error && !egvQuery.isFetching && (
              <Card className="bg-card border-destructive/50"><CardContent className="pt-6"><div className="flex items-start gap-3"><XCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" /><div><p className="text-sm font-medium text-destructive">API Error</p><p className="text-xs font-mono text-muted-foreground mt-1">{egvQuery.error.message}</p></div></div></CardContent></Card>
            )}

            {(egvQuery.isFetching || recordCount > 0) && (
              // The summary leads, except on a phone: there it fills a screen by
              // itself, so the chart goes first, and the patterns with it.
              <div className="flex flex-col gap-6">
                {egvQuery.isFetching ? <GlucoseSummaryCard summary={null} targets={targets} className="max-sm:order-last" /> : summary && <GlucoseSummaryCard summary={summary} targets={targets} className="max-sm:order-last" />}
                <Card className="bg-card border-border">
                  {/* Scrolled to, it stays clear of the page's header. */}
                  <CardHeader ref={viewsTop} className="scroll-mt-42 lg:scroll-mt-24">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <SegmentedControl label="View" value={view} options={DATA_VIEWS} onChange={setView} />
                        <span className="text-xs font-mono text-muted-foreground max-sm:hidden">({tzLabel})</span>
                      </div>
                      {/* On a phone it's as wide as the card, so the download button at its end is always in the corner. */}
                      <div className="flex flex-wrap items-center gap-2 max-sm:grow">
                        {view === "average" && comparesDays && <SegmentedControl label="Draw" value={dayDrawing} options={DAY_DRAWINGS} onChange={setDayDrawing} />}
                        {view === "stats" && comparesDays && <SegmentedControl label="Group by" value={statsBy} options={STATS_GROUPINGS} onChange={setStatsBy} />}
                        {view === "alerts" && <SegmentedControl label="Show" value={activityLayout} options={ACTIVITY_LAYOUTS} onChange={setActivityLayout} />}
                        {view === "compare" && comparesPeriods && (
                          <EarlierPicker
                            length={describeWindow(rangeDays! * 86_400_000)} from={earlier.date} latest={earlier.latest}
                            earliest={dataStart ? apiDateToInput(dataStart, "local").slice(0, 10) : null} onChange={setEarlierFrom}
                          />
                        )}
                        {isAdmin && view !== "alerts" && <TargetControl targets={targets} />}
                        {isAdmin && view !== "stats" && view !== "alerts" && <ChartRangeControl range={chartRange} />}
                        <ExportMenu
                          chart={chartRef} disabled={egvQuery.isFetching} onSaveImage={handleExportChart} onSaveReadings={handleExportCsv} onSavePage={handleExportPage}
                          hasTable={view === "alerts" || (view === "stats" && comparesDays)}
                          whyNoChart={view === "stats" ? "Statistics has no chart" : view === "alerts" ? "Alerts has no chart" : "There's no chart to save yet"}
                        />
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {((view === "average" || view === "stats") && !comparesDays) || (view === "compare" && !comparesPeriods) ? (
                      <NeedsMoreDays view={view} onLoad={() => handlePreset(14 * 24)} disabled={egvQuery.isFetching} />
                    ) : view === "compare" && earlierQuery.error && !earlierQuery.isFetching && !egvQuery.isFetching ? (
                      <EmptyView action="Try again" onAction={() => void earlierQuery.refetch()}>Couldn't load {periodNames(earlier, { start: apiStartDate, end: apiEndDate }).before} to compare with: {earlierQuery.error.message}</EmptyView>
                    ) : view === "compare" && compared === null && !egvQuery.isFetching ? (
                      <EmptyView>
                        There are no readings from {periodNames(earlier, { start: apiStartDate, end: apiEndDate }).before} to compare with.
                        {dataStart && parseUtc(earlier.end) <= parseUtc(dataStart) ? ` Dexcom's data starts on ${formatDate(dataStart, "local")}, so try a shorter range.` : " Pick another date above."}
                      </EmptyView>
                    ) : view === "compare" ? (
                      <CompareView
                        ref={chartRef} compared={(!egvQuery.isFetching && compared) || null} before={earlier} now={{ start: apiStartDate, end: apiEndDate }}
                        days={rangeDays!} timezone={timezone} targets={targets} yRange={chartRange}
                      />
                    ) : egvQuery.isFetching ? (
                      <DataViewSkeleton view={view} statsBy={statsBy} dayDrawing={dayDrawing} days={rangeDays} targets={targets} />
                    ) : view === "average" && dayDrawing === "each" ? (
                      <EachDayChart ref={chartRef} records={egvRecords!} timezone={timezone} targets={targets} yRange={chartRange} spotlight={spotlight} />
                    ) : view === "average" ? (
                      <AverageDayChart ref={chartRef} records={egvRecords!} timezone={timezone} targets={targets} yRange={chartRange} days={rangeDays!} spotlight={spotlight} />
                    ) : view === "stats" ? (
                      <GlucoseStatsTable records={egvRecords!} timezone={timezone} targets={targets} by={statsBy} />
                    ) : view === "alerts" ? (
                      <>
                        <ActivityView layout={activityLayout} activity={activity} timezone={timezone} days={rangeDays!} />
                        <p className={"mt-4 text-[10px] leading-4 font-mono text-muted-foreground " + BELOW_VIEW.alerts}>
                          These come with Dexcom's official data, about an hour behind.
                          {devices.some((device) => device.isG7App) && " The G7 app shares logged insulin and fingersticks, but not meals or exercise."}
                        </p>
                      </>
                    ) : (
                      <>
                        <EgvChart ref={chartRef} records={egvRecords!} timezone={timezone} targets={targets} yRange={chartRange} activity={activity} spotlight={spotlight} />
                        {/* Same height as the placeholder's, with or without the live entry. */}
                        <div className={"flex flex-wrap content-start items-center gap-x-4 gap-y-1.5 mt-4 text-xs font-mono text-muted-foreground " + BELOW_VIEW.timeline}>
                          <div className="flex items-center gap-1.5"><div className="w-3 h-0.5 shrink-0 bg-[oklch(0.75_0.15_60)]" /><span>{targets.night ? `Limits ${targets.day.low} / ${targets.day.high}, night ${targets.night.low} / ${targets.night.high}` : `${targets.day.low} / ${targets.day.high} mg/dL thresholds`}</span></div>
                          <div className="flex items-center gap-1.5"><div className="w-3 h-3 shrink-0 bg-[oklch(0.72_0.15_145)] opacity-10 rounded-sm" /><span>Target range</span></div>
                          <div className="flex items-center gap-1.5"><div className="w-3 h-3 shrink-0 bg-[oklch(0.75_0.15_60)] opacity-40 rounded-sm" /><span>Above {targets.night ? "target" : targets.day.high}</span></div>
                          <div className="flex items-center gap-1.5"><div className="w-3 h-3 shrink-0 bg-[oklch(0.65_0.25_25)] opacity-50 rounded-sm" /><span>Below {targets.night ? "target" : targets.day.low}</span></div>
                          {liveCount > 0 && (
                            <div className="flex items-center gap-1.5"><div className="w-4 shrink-0 border-t-2 border-dashed border-[oklch(0.72_0.15_180)]" /><span>Live (Dexcom Share)</span></div>
                          )}
                          {spotlight && spotlight.spans.length > 0 && <SpotlightKey spotlight={spotlight} />}
                        </div>
                      </>
                    )}
                    {outOfDate && (view === "timeline" || view === "alerts") && !egvQuery.isFetching && (
                      <div className="flex items-start gap-2 mt-3 px-3 py-2 rounded-md bg-amber-500/10 border border-amber-500/20 text-xs font-mono text-amber-400">
                        <XCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>Couldn't update {outOfDate}, so the newest may be missing. Press Fetch to try again.</span>
                      </div>
                    )}
                    {merge?.status === "mismatch" && (
                      <div className="flex items-start gap-2 mt-3 px-3 py-2 rounded-md bg-amber-500/10 border border-amber-500/20 text-xs font-mono text-amber-400">
                        <XCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>
                          Live readings weren't added: where both sources overlap they disagree (typical difference {Math.round(merge.medianDiff ?? 0)} mg/dL).
                          The Dexcom Share login may belong to a different account than the one connected here.
                        </span>
                      </div>
                    )}
                  </CardContent>
                </Card>
                {hasPatterns && (egvQuery.isFetching || findings) && (
                  <PatternsCard findings={egvQuery.isFetching ? null : findings} days={rangeDays!} isG7App={devices.some((device) => device.isG7App)} shown={framedPattern} onShow={handleShowPattern} />
                )}
              </div>
            )}

            {devices.map((device) => <AlertSettingsCard key={device.name} device={device} timezone={timezone} />)}

            {egvQuery.data && <JsonViewer data={egvQuery.data} path="egvs" env={dexcomEnv} maxHeight="500px" />}
            {dataRange.data && <JsonViewer data={dataRange.data} path="dataRange" env={dexcomEnv} maxHeight="300px" />}
            {([["devices", devicesQuery.data], ["alerts", alertsQuery.data], ["events", eventsQuery.data]] as const).map(
              ([path, data]) => data && <JsonViewer key={path} data={data} path={path} env={dexcomEnv} maxHeight="500px" startCollapsed />
            )}
          </TabsContent>

          <TabsContent value="info" className="space-y-6">
            {isAdmin ? (<>
            <Card className="bg-card border-border">
              <CardHeader><CardTitle className="text-base">Dexcom API V3 {"\u2014"} EGV Endpoint</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-3 font-mono text-sm">
                  <div className="flex items-center gap-2">
                    <Badge className="bg-green-500/10 text-green-400 border-green-500/20 font-mono text-xs">GET</Badge>
                    <code className="text-foreground">/v3/users/self/egvs</code>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span>Base URL:</span>
                    <code className={isProduction ? "text-green-400" : "text-amber-400"}>{baseUrl}</code>
                  </div>
                  <Separator />
                  <div>
                    <h4 className="text-xs text-muted-foreground mb-2">Query Parameters</h4>
                    <div className="space-y-2">
                      <ParamRow name="startDate" type="string (ISO 8601)" required description="Beginning of the time window" />
                      <ParamRow name="endDate" type="string (ISO 8601)" required description="End of the time window" />
                    </div>
                  </div>
                  <Separator />
                  <div>
                    <h4 className="text-xs text-muted-foreground mb-2">Response Fields (per record)</h4>
                    <div className="space-y-2">
                      <ParamRow name="value" type="integer (39-401)" description="Estimated glucose value in mg/dL" />
                      <ParamRow name="trend" type="string" description="Trend direction (flat, singleUp, doubleDown, etc.)" />
                      <ParamRow name="trendRate" type="number" description="Rate of change in mg/dL/min" />
                      <ParamRow name="status" type="string | null" description="high or low when out of range" />
                      <ParamRow name="unit" type="string" description="Unit of measurement (mg/dL, mmol/L)" />
                      <ParamRow name="systemTime" type="string (ISO 8601)" description="UTC time of the reading" />
                      <ParamRow name="displayTime" type="string (ISO 8601)" description="Local time displayed on device" />
                      <ParamRow name="displayDevice" type="string" description="Device type (iOS, android, receiver)" />
                      <ParamRow name="transmitterGeneration" type="string" description="Transmitter gen (g6, g7, etc.)" />
                    </div>
                  </div>
                  <Separator />
                  <div>
                    <h4 className="text-xs text-muted-foreground mb-2">Trend Values</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-xs">
                      {Object.entries(TREND_MAP).map(([key, { arrow, range }]) => (
                        <div key={key} className="flex items-center gap-2 py-0.5">
                          <span className="w-6 shrink-0 text-center">{arrow}</span>
                          <span className="text-primary">{key}</span>
                          <span className="text-muted-foreground">{range}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
            </>) : <AdminOnlyCard tab="info" adminEnabled={me.data?.adminEnabled ?? false} />}
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
