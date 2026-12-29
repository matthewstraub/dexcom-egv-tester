import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChartHandle } from "./useFinishableChart";

// Just enough of React to call the hook without a browser: one piece of state, one ref, and drawing again at once.
let state: { data: unknown; size?: object } | undefined;
const box = { current: null as { style: { height: string } } | null };
vi.mock("react", () => ({
  useRef: () => box,
  useState: (first: typeof state) => [state ?? first, (next: typeof state) => (state = next)],
  useImperativeHandle: (ref: { current: ChartHandle }, make: () => ChartHandle) => (ref.current = make()),
}));
vi.mock("react-dom", () => ({ flushSync: (change: () => void) => { change(); draw(); } }));
const { useFinishableChart } = await import("./useFinishableChart");

const handle = { current: null as unknown as ChartHandle };
let data = {};
/** How the chart was last drawn: whether it's still animating, and at what size. */
let drawn: Omit<ReturnType<typeof useFinishableChart>, "box">;
const draw = () => { const { animate, fit } = useFinishableChart(handle as never, data, { note: "White: median", caption: "Black: median" }); drawn = { animate, fit }; };
const ownSize = { width: "100%", height: "100%" };

beforeEach(() => {
  [state, box.current, data] = [undefined, { style: { height: "438px" } }, {}];
  draw();
});

describe("a chart that can be finished", () => {
  it("animates until it's told to finish, and again for new data", () => {
    expect(drawn).toEqual({ animate: true, fit: ownSize });
    expect(handle.current.finish()).toBe(box.current);
    expect(drawn).toEqual({ animate: false, fit: ownSize });
    data = {};
    draw();
    expect(drawn.animate).toBe(true);
  });

  it("passes on what it says about itself", () => {
    expect(handle.current).toMatchObject({ note: "White: median", caption: "Black: median" });
  });
});

describe("a copy at another size", () => {
  const paper = { width: 782, height: 460 };

  it("is taken while the chart is that size, finished, in a box as high", () => {
    const seen = handle.current.copyAt(paper, (element) => ({ ...drawn, box: element.style.height }));
    expect(seen).toEqual({ animate: false, fit: { width: 782, aspect: 1.7 }, box: "460px" });
  });

  it("leaves the chart as it was", () => {
    handle.current.copyAt(paper, () => {});
    expect(drawn).toEqual({ animate: false, fit: ownSize });
    expect(box.current!.style.height).toBe("438px");
  });

  it("leaves it as it was even when copying goes wrong", () => {
    expect(() => handle.current.copyAt(paper, () => { throw new Error("no"); })).toThrow("no");
    expect(drawn).toEqual({ animate: false, fit: ownSize });
    expect(box.current!.style.height).toBe("438px");
  });

  it("is nothing when there's no chart", () => {
    box.current = null;
    const copy = vi.fn();
    expect(handle.current.copyAt(paper, copy)).toBeNull();
    expect(copy).not.toHaveBeenCalled();
  });
});
