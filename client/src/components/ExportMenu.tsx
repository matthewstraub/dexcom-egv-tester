import type { RefObject } from "react";
import { Download, FileSpreadsheet, FileText, Image, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ChartHandle } from "@/hooks/useFinishableChart";

interface ExportChoicesProps {
  /** The chart on screen. Empty in a view without one. */
  chart: RefObject<ChartHandle | null>;
  /** What to say in place of the image when there's no chart. */
  whyNoChart: string;
  /** Whether the view has something else to put on the page to print. */
  hasTable: boolean;
  onSaveImage: () => void;
  onSaveReadings: () => void;
  onSavePage: () => void;
}

function Choice({ Icon, name, detail, disabled, onSelect }: { Icon: LucideIcon; name: string; detail: string; disabled?: boolean; onSelect: () => void }) {
  return (
    <DropdownMenuItem disabled={disabled} onSelect={onSelect} className="gap-2.5 py-2">
      <Icon />
      <span className="min-w-0">
        <span className="block text-[13px] leading-4.5">{name}</span>
        <span className="block text-[11px] leading-4 text-muted-foreground">{detail}</span>
      </span>
    </DropdownMenuItem>
  );
}

/** What can be saved. This is only drawn once the menu opens, so it goes by the chart as it is then. */
export function ExportChoices({ chart, whyNoChart, hasTable, onSaveImage, onSaveReadings, onSavePage }: ExportChoicesProps) {
  const image = chart.current;
  return (
    <>
      <Choice Icon={Image} name="Image of this chart" detail={image ? ["PNG", image.extra].filter(Boolean).join(", ") : whyNoChart} disabled={!image} onSelect={onSaveImage} />
      <Choice Icon={FileSpreadsheet} name="All readings in this range" detail="CSV, for a spreadsheet" onSelect={onSaveReadings} />
      <Choice Icon={FileText} name="Page to print" detail={image || hasTable ? "PDF, one letter-size page" : whyNoChart} disabled={!image && !hasTable} onSelect={onSavePage} />
    </>
  );
}

/**
 * The download button in the corner of the chart's card. It has no word beside
 * the icon: with one, the card's controls would need another line on some
 * tablets and laptops.
 */
export function ExportMenu({ disabled, ...choices }: ExportChoicesProps & { disabled: boolean }) {
  return (
    // Not modal: that would lock the page's scrolling and hide its scroll bar, which moves everything sideways.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline" size="icon-sm" disabled={disabled} aria-label="Download" title="Download"
          className="max-sm:ml-auto data-[state=open]:border-primary/60 data-[state=open]:bg-primary/15 data-[state=open]:text-primary"
        >
          <Download className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={12} className="w-64">
        <ExportChoices {...choices} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
