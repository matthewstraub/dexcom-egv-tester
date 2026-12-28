import { cn } from "@/lib/utils";

/**
 * A row of buttons with one chosen, styled like the quick ranges. Five take no
 * more room than four on a tablet, by keeping the short labels until 1024px, and
 * fit across a phone from 344px, by being a little smaller.
 */
export function SegmentedControl<T extends string>({ label, value, options, onChange }: {
  /** What is being chosen, for screen readers. */
  label: string;
  value: T;
  /** `short` replaces the label on phones, to keep the row on one line. */
  options: ReadonlyArray<{ value: T; label: string; short?: string }>;
  onChange: (value: T) => void;
}) {
  const isLong = options.length > 4;
  return (
    <div role="group" aria-label={label} className="flex w-fit flex-wrap items-center gap-0.5 rounded-lg border border-border bg-secondary/50 p-0.5 sm:gap-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={cn(
            "whitespace-nowrap rounded-md border px-2 py-1 font-mono text-xs leading-4 transition-all",
            // Both widths in px: Tailwind only puts the narrower one last, where it counts, when their units match.
            isLong ? "max-[640px]:px-1 max-[640px]:text-[11px] max-[380px]:px-0.5 max-[380px]:tracking-tight lg:px-2.5" : "sm:px-2.5",
            value === option.value ? "border-primary/30 bg-primary/15 text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          {option.short ? (
            <>
              <span className={isLong ? "lg:hidden" : "sm:hidden"}>{option.short}</span>
              <span className={isLong ? "max-lg:hidden" : "max-sm:hidden"}>{option.label}</span>
            </>
          ) : option.label}
        </button>
      ))}
    </div>
  );
}
