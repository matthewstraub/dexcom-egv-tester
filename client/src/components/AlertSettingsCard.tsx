import { ChevronDown, Smartphone } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { TimezoneMode } from "../../../shared/const";
import type { DeviceSettings } from "@/lib/alertSettings";
import { formatDateTimeShort } from "@/lib/timezone";

/** One device's alert limits at a glance, opening to every setting in each of its schedules. */
export function AlertSettingsCard({ device: { name, sentAt, glance, schedules, rows }, timezone }: { device: DeviceSettings; timezone: TimezoneMode }) {
  return (
    <Card className="border-border bg-card py-0">
      <Collapsible>
        <CollapsibleTrigger className="group w-full rounded-xl text-left outline-offset-2">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2 py-4">
            <div>
              <h2 className="text-base font-semibold leading-none">Alert settings</h2>
              <p className="mt-1.5 flex items-center gap-1.5 font-mono text-xs text-muted-foreground"><Smartphone className="h-3 w-3 shrink-0" />{name}{sentAt !== null && ` · sent ${formatDateTimeShort(sentAt, timezone)}`}</p>
            </div>
            <div className="flex items-center gap-3 font-mono text-xs">
              {glance.map(({ label, value }) => <span key={label} className="text-muted-foreground">{label} <span className="font-semibold text-foreground">{value}</span></span>)}
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
            </div>
          </CardHeader>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <CardContent className="pb-5">
            <Table className="font-mono text-xs">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-10 text-[11px] font-normal text-muted-foreground">Alert</TableHead>
                  {schedules.map((s, i) => (
                    <TableHead key={i} className="h-10 whitespace-normal text-[11px] font-normal text-muted-foreground">
                      <span className="text-foreground">{s.name}</span>
                      {s.when && <span className="block text-[10px]">{s.when}</span>}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ label, values }) => (
                  <TableRow key={label} className="border-border/50">
                    <th scope="row" className="py-2 pl-2 pr-3 text-left align-top font-normal">{label}</th>
                    {values.map(({ value, notes }, i) => (
                      <TableCell key={i} className="whitespace-normal py-2 align-top">
                        <span className={value === "Off" ? "text-muted-foreground" : "font-semibold"}>{value}</span>
                        {notes.length > 0 && <span className="block text-[10px] text-muted-foreground">{notes.join(" · ")}</span>}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="mt-3 text-[10px] font-mono text-muted-foreground">As last sent by the Dexcom app. To change them, use the app.</p>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
