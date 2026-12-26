/** A row of buttons with one chosen, styled like the quick ranges. */
export function SegmentedControl<T extends string>({ label, value, options, onChange }: {
  /** What is being chosen, for screen readers. */
  label: string;
  value: T;
  /** `short` replaces the label on phones, to keep the row on one line. */
  options: ReadonlyArray<{ value: T; label: string; short?: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex w-fit flex-wrap items-center gap-0.5 rounded-lg border border-border bg-secondary/50 p-0.5 sm:gap-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={
            "whitespace-nowrap rounded-md border px-2 py-1 font-mono text-xs transition-all sm:px-2.5 " +
            (value === option.value
              ? "border-primary/30 bg-primary/15 text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground")
          }
        >
          {option.short ? <><span className="sm:hidden">{option.short}</span><span className="max-sm:hidden">{option.label}</span></> : option.label}
        </button>
      ))}
    </div>
  );
}
