import { useImperativeHandle, useRef, useState, type ForwardedRef } from "react";
import { flushSync } from "react-dom";

interface Size {
  width: number;
  height: number;
}

export interface ChartHandle {
  /** Finish drawing the chart, at once, and return its box. Null if it has nothing to draw. */
  finish(): HTMLDivElement | null;
  /**
   * Draw the chart at another size, for a page of paper, and copy it while it is.
   * It's back at its own size before this returns, so nobody sees it change: the
   * browser only paints between two pieces of work. Null if it has nothing to draw.
   */
  copyAt<T>(size: Size, copy: (box: HTMLDivElement) => T): T | null;
  /** For the PNG's header: what its lines are, which the legend says on the page. */
  note?: string;
  /** For the menu that saves it: what the PNG has this time that it doesn't always, as in "with the day you picked". */
  extra?: string;
  /** For the page to print: what its lines and colours are. */
  caption?: string;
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
 * Put `box` on the chart's container, `fit` on its ResponsiveContainer, and
 * `isAnimationActive={animate}` on every series. After `finish()` the animation stays off until `data` changes:
 * turned back on for the same data, Recharts would draw it all in again.
 */
export function useFinishableChart(ref: ForwardedRef<ChartHandle>, data: unknown, { note, extra, caption }: Pick<ChartHandle, "note" | "extra" | "caption"> = {}) {
  const box = useRef<HTMLDivElement>(null);
  const [finished, setFinished] = useState<{ data: unknown; size?: Size }>({ data: null });
  useImperativeHandle(
    ref,
    () => ({
      note,
      extra,
      caption,
      finish() {
        // Drawn before this returns, so the caller can copy the result.
        flushSync(() => setFinished({ data }));
        return box.current;
      },
      copyAt(size, copy) {
        const element = box.current;
        if (!element) return null;
        const { height } = element.style;
        try {
          element.style.height = `${size.height}px`;
          flushSync(() => setFinished({ data, size }));
          return copy(element);
        } finally {
          element.style.height = height;
          flushSync(() => setFinished({ data }));
        }
      },
    }),
    [data, note, extra, caption]
  );
  const { size } = finished;
  // Given both sizes as numbers, Recharts complains that its container isn't needed. A ratio does the same.
  const fit = size ? { width: size.width, aspect: size.width / size.height } : ({ width: "100%", height: "100%" } as const);
  return { box, animate: finished.data !== data, fit };
}
