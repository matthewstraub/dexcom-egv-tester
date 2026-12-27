import { useEffect, useState } from "react";
import { Moon, Target } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { targetsProblem } from "@/lib/targets";
import { formatHour, getLocalTimezoneName } from "@/lib/timezone";
import { trpc } from "@/lib/trpc";
import { TARGETS_DEFAULT, type GlucoseTargets, type TargetRange } from "../../../shared/const";

/** "Pacific Time". */
function zoneInWords(timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longGeneric" }).formatToParts(new Date());
    return parts.find((p) => p.type === "timeZoneName")?.value ?? timeZone;
  } catch {
    return timeZone;
  }
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
/** Used until an admin has picked some. */
const NIGHT_HOURS = { from: 22, to: 6 };

/** The numbers as typed, which may not be a target yet. */
interface Typed { low: string; high: string }
const typed = ({ low, high }: TargetRange): Typed => ({ low: String(low), high: String(high) });
const parsed = ({ low, high }: Typed): TargetRange => ({ low: Number(low), high: Number(high) });

function Limits({ label, value, onChange }: { label: string; value: Typed; onChange: (value: Typed) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-xs font-mono text-muted-foreground">{label}</span>
      <Input type="number" inputMode="numeric" aria-label={`${label} low limit`} value={value.low} onChange={(e) => onChange({ ...value, low: e.target.value })} className="h-8 font-mono" />
      <span className="text-muted-foreground">–</span>
      <Input type="number" inputMode="numeric" aria-label={`${label} high limit`} value={value.high} onChange={(e) => onChange({ ...value, high: e.target.value })} className="h-8 font-mono" />
    </div>
  );
}

/** Like the boxes above, its text is larger on phones: an iPhone zooms the page to a box with text under 16px, and leaves it there. */
function HourPicker({ label, value, onChange }: { label: string; value: number; onChange: (hour: number) => void }) {
  return (
    <select
      aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))}
      className="h-8 min-w-0 flex-1 scheme-dark rounded-md border border-input bg-input/30 px-2 font-mono text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm"
    >
      {HOURS.map((hour) => <option key={hour} value={hour}>{formatHour(hour, "local")}</option>)}
    </select>
  );
}

/**
 * Admin-only control for what counts as in range, with a target of its own for
 * the night if wanted. Saved on the server, so it applies to everyone who signs in.
 */
export function TargetControl({ targets }: { targets: GlucoseTargets }) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(() => typed(targets.day));
  const [night, setNight] = useState(() => typed(targets.night ?? targets.day));
  const [hasNight, setHasNight] = useState(targets.night !== null);
  const [hours, setHours] = useState(NIGHT_HOURS);
  const [timeZone, setTimeZone] = useState(getLocalTimezoneName);

  // Start from the saved targets each time the panel opens.
  useEffect(() => {
    if (!open) return;
    setDay(typed(targets.day));
    setNight(typed(targets.night ?? targets.day));
    setHasNight(targets.night !== null);
    setHours(targets.night ? { from: targets.night.from, to: targets.night.to } : NIGHT_HOURS);
    setTimeZone(targets.night?.timeZone ?? getLocalTimezoneName());
  }, [open, targets]);

  const save = trpc.settings.setTargets.useMutation({
    onSuccess: (saved) => {
      utils.settings.get.setData(undefined, (settings) => settings && { ...settings, targets: saved });
      void utils.settings.get.invalidate(); // in case they hadn't loaded, or the chart range has changed since
      toast.success(`Target set to ${saved.day.low}–${saved.day.high} mg/dL${saved.night ? `, and ${saved.night.low}–${saved.night.high} at night` : ""}`);
      setOpen(false);
    },
    onError: () => toast.error("Couldn't save the target."),
  });

  const edited: GlucoseTargets = { day: parsed(day), night: hasNight ? { ...parsed(night), ...hours, timeZone } : null };
  const problem = targetsProblem(edited);
  const here = getLocalTimezoneName();
  const isDefault = !hasNight && edited.day.low === TARGETS_DEFAULT.day.low && edited.day.high === TARGETS_DEFAULT.day.high;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5 px-2 font-mono text-xs" aria-label="Target range">
          <Target className="h-3.5 w-3.5" />
          {targets.day.low}–{targets.day.high}
          {targets.night && <><Moon className="ml-0.5 h-3 w-3" />{targets.night.low}–{targets.night.high}</>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} className="w-72 space-y-3">
        <div>
          <p className="text-sm font-medium">Target range</p>
          <p className="mt-1 text-xs text-muted-foreground">What counts as in range here, in mg/dL, for everyone: the green band, the colors and the time in range. It doesn't change any alerts in the Dexcom app.</p>
        </div>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem) save.mutate(edited);
          }}
        >
          <Limits label={hasNight ? "Day" : "Target"} value={day} onChange={setDay} />
          <label className="flex items-center justify-between gap-2 border-t border-border pt-3 text-xs">
            <span className="flex items-center gap-1.5"><Moon className="h-3.5 w-3.5 text-muted-foreground" />Different target at night</span>
            <Switch checked={hasNight} onCheckedChange={setHasNight} />
          </label>
          {hasNight && (
            <>
              <Limits label="Night" value={night} onChange={setNight} />
              <div className="flex items-center gap-2">
                <span className="w-12 shrink-0 text-xs font-mono text-muted-foreground">From</span>
                <HourPicker label="Night starts" value={hours.from} onChange={(from) => setHours({ ...hours, from })} />
                <span className="text-xs text-muted-foreground">to</span>
                <HourPicker label="Night ends" value={hours.to} onChange={(to) => setHours({ ...hours, to })} />
              </div>
              <p className="text-[11px] text-muted-foreground">
                {zoneInWords(timeZone)}, wherever the page is opened.
                {timeZone !== here && <> <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => setTimeZone(here)}>Use {zoneInWords(here)}</button></>}
              </p>
            </>
          )}
          {problem && <p className="text-xs text-amber-400">{problem}</p>}
          <div className="flex items-center justify-between gap-2">
            <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" disabled={isDefault} onClick={() => { setDay(typed(TARGETS_DEFAULT.day)); setHasNight(false); }}>
              Reset to {TARGETS_DEFAULT.day.low}–{TARGETS_DEFAULT.day.high}
            </Button>
            <Button type="submit" size="sm" className="h-8" disabled={!!problem || save.isPending}>Save</Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
