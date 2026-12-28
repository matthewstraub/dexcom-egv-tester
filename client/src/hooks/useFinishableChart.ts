import { useImperativeHandle, useRef, useState, type ForwardedRef } from "react";
import { flushSync } from "react-dom";

export interface ChartHandle {
  /** Finish drawing the chart, at once, and return its box. Null if it has nothing to draw. */
  finish(): HTMLDivElement | null;
  /** For the PNG's header: what its lines are, which the legend says on the page. */
  note?: string;
}

/**
 * Lets the PNG export have the finished chart whenever it's asked.
 *
 * Recharts takes a second or two to draw a chart in. After that, whenever the
 * data or the size changes, it glides from the old shape to the new one, so for
 * a moment the old curve sits on the new axes. A copy taken then would be
 * part-drawn or wrong, and nothing in it says where the glide will end. Only
 * Recharts knows, and with a series' animation off it goes straight there.
 *
 * Put `box` on the chart's container, and `isAnimationActive={animate}` on
 * every series. After `finish()` the animation stays off until `data` changes:
 * turned back on for the same data, Recharts would draw it all in again.
 */
export function useFinishableChart(ref: ForwardedRef<ChartHandle>, data: unknown, note?: string) {
  const box = useRef<HTMLDivElement>(null);
  const [finished, setFinished] = useState<unknown>(null);
  useImperativeHandle(
    ref,
    () => ({
      note,
      finish() {
        // Drawn before this returns, so the caller can copy the result.
        flushSync(() => setFinished(data));
        return box.current;
      },
    }),
    [data, note]
  );
  return { box, animate: finished !== data };
}
