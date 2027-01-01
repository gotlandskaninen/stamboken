import "@/i18n";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  PhotoViewer,
  type MaskLayer,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/PhotoViewer";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const WIDTH = 400;
const HEIGHT = 300;

/**
 * A viewport of 400 × 300 px over a photo of the same size at 100 %: jsdom lays nothing out, so the photo's
 * size follows its zoom and the scroll is cut back at the edges, as a browser does.
 */
type Mark = React.ComponentProps<typeof PhotoViewer>["mark"];
let mark: (now: Mark) => void;
function setup(mask?: MaskLayer) {
  const viewer = (now?: Mark) => (
    <PhotoViewer
      src="/foto.jpg"
      rotation={0}
      onRotate={() => {}}
      mask={mask}
      mark={now}
    />
  );
  const { rerender } = render(viewer());
  mark = (now) => rerender(viewer(now));
  const region = screen.getByRole("region", { name: /^Fotot\./ });
  const stage = region.firstElementChild as HTMLElement;
  const factor = () => Number(stage.style.getPropertyValue("--zoom"));
  const scroll = { left: 0, top: 0 };
  const edge = (value: number, size: number) =>
    Math.max(0, Math.min(value, size * factor() - size));
  Object.defineProperty(region, "scrollLeft", {
    get: () => edge(scroll.left, WIDTH),
    set: (value: number) => (scroll.left = edge(value, WIDTH)),
  });
  Object.defineProperty(region, "scrollTop", {
    get: () => edge(scroll.top, HEIGHT),
    set: (value: number) => (scroll.top = edge(value, HEIGHT)),
  });
  region.getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, HEIGHT);
  region.setPointerCapture = vi.fn(); // jsdom has none
  stage.getBoundingClientRect = () =>
    new DOMRect(
      -region.scrollLeft,
      -region.scrollTop,
      WIDTH * factor(),
      HEIGHT * factor(),
    );
  return region;
}

function wheel(
  target: HTMLElement,
  deltaY: number,
  init: Omit<WheelEventInit, "deltaY"> & { x?: number; y?: number } = {},
) {
  const { x = 0, y = 0, ...rest } = init;
  const event = new WheelEvent("wheel", {
    deltaY,
    clientX: x,
    clientY: y,
    bubbles: true,
    cancelable: true,
    ...rest,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

describe("PhotoViewer: the mouse wheel zooms", () => {
  it("lets the page scroll on at 100 % and zooms in a step per notch", () => {
    const region = setup();
    expect(wheel(region, 100).defaultPrevented).toBe(false);
    expect(screen.getByText("100 %")).toBeInTheDocument();

    expect(wheel(region, -100).defaultPrevented).toBe(true);
    expect(screen.getByText("150 %")).toBeInTheDocument();
    wheel(region, 100);
    expect(screen.getByText("100 %")).toBeInTheDocument();
  });

  it("lets the page scroll on at 600 % too", () => {
    const region = setup();
    for (let i = 0; i < 5; i++) wheel(region, -100);
    expect(screen.getByText("600 %")).toBeInTheDocument();
    expect(wheel(region, -100).defaultPrevented).toBe(false);
  });

  it("holds the photo still while a mouse button is held (a drag)", () => {
    const region = setup();
    const held = wheel(region, -100, { buttons: 1 });
    expect(held.defaultPrevented).toBe(true);
    expect(screen.getByText("100 %")).toBeInTheDocument();
    expect(wheel(region, 100, { buttons: 1 }).defaultPrevented).toBe(true);
  });

  it("holds it still while any press in the photo lasts, as Safari says no button is down", () => {
    const region = setup();
    const pointer = (type: string, pointerId: number, target: EventTarget) =>
      act(() => {
        target.dispatchEvent(
          Object.assign(new Event(type, { bubbles: true }), { pointerId }),
        );
      });
    pointer("pointerdown", 1, region); // a finger on a masking rectangle
    pointer("pointerdown", 2, region);
    pointer("pointerup", 2, window); // another pointer lets go elsewhere
    expect(wheel(region, -100).defaultPrevented).toBe(true);
    expect(screen.getByText("100 %")).toBeInTheDocument();
    pointer("pointerup", 1, window);
    wheel(region, -100);
    expect(screen.getByText("150 %")).toBeInTheDocument();
  });

  it("reads the unit first, so Firefox keeps a notch in lines", () => {
    const region = setup();
    // Firefox reports pixels (16 a line) when a delta is read before deltaMode, lines otherwise.
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true });
    let unitRead = false;
    let pixels = false;
    const delta = (lines: number) => () => {
      if (!unitRead) pixels = true;
      return pixels ? lines * 16 : lines;
    };
    Object.defineProperties(event, {
      deltaMode: {
        get: () => {
          unitRead = true;
          return pixels ? 0 : WheelEvent.DOM_DELTA_LINE;
        },
      },
      deltaX: { get: delta(0) },
      deltaY: { get: delta(-1) },
    });
    act(() => {
      region.dispatchEvent(event);
    });
    expect(screen.getByText("150 %")).toBeInTheDocument();
  });

  it("takes a line or a page as a notch", () => {
    const region = setup();
    wheel(region, -1, { deltaMode: WheelEvent.DOM_DELTA_PAGE });
    expect(screen.getByText("150 %")).toBeInTheDocument();
    wheel(region, -3, { deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(screen.getByText("200 %")).toBeInTheDocument();
  });

  it("adds up a trackpad's flicks and keeps what is left over", () => {
    const region = setup();
    wheel(region, -40);
    expect(screen.getByText("100 %")).toBeInTheDocument();
    wheel(region, -40);
    wheel(region, -40);
    expect(screen.getByText("200 %")).toBeInTheDocument();
  });

  it("zooms on a trackpad's pinch (ctrlKey), little by little, and never the page (#853)", () => {
    const region = setup();
    const pinch = (deltaY: number, init = {}) =>
      wheel(region, deltaY, { ctrlKey: true, ...init });
    expect(pinch(5).defaultPrevented).toBe(true); // out at 100 %: nothing to do
    expect(screen.getByText("100 %")).toBeInTheDocument();
    for (let i = 0; i < 100; i++) pinch(-0.5, { x: 100, y: 50 }); // e to the half
    expect(screen.getByText(/^16[45] %$/)).toBeInTheDocument();
    expect(region.scrollLeft).toBeGreaterThan(60); // about the pointer
    expect(pinch(-20, { buttons: 1 }).defaultPrevented).toBe(true); // not during a drag
    expect(screen.getByText(/^16[45] %$/)).toBeInTheDocument();
    for (let i = 0; i < 4; i++) pinch(120);
    expect(screen.getByText("100 %")).toBeInTheDocument();
  });

  describe("while the page itself is pinched larger (#853)", () => {
    const page = Object.assign(new EventTarget(), { scale: 1 });
    beforeEach(() => {
      page.scale = 1;
      vi.stubGlobal("visualViewport", page);
    });

    it("leaves the pinch to the page, on a trackpad and with two fingers", () => {
      const region = setup();
      const pinch = () => {
        touch(region, "touchstart", pair(200, 150, 200));
        touch(region, "touchmove", pair(200, 150, 300));
        touch(region, "touchend", []);
      };
      page.scale = 2;
      act(() => void page.dispatchEvent(new Event("resize")));
      expect(region.style.touchAction).toContain("pinch-zoom");
      expect(region.style.getPropertyValue("--pinch")).toBe("pinch-zoom");
      expect(wheel(region, 10, { ctrlKey: true }).defaultPrevented).toBe(false);
      pinch();
      expect(screen.getByText("100 %")).toBeInTheDocument();
      page.scale = 1;
      act(() => void page.dispatchEvent(new Event("resize")));
      expect(region.style.touchAction).not.toContain("pinch-zoom");
      expect(region.style.getPropertyValue("--pinch")).toBe("none");
      pinch();
      expect(screen.getByText("150 %")).toBeInTheDocument();
    });
  });

  it.each([
    "a second finger",
    "the browser taking the first over",
    "Delete, and then a second finger",
  ])(
    "puts a masking rectangle back when its drag was a pinch: %s (#853)",
    async (how) => {
      loadedPhoto(400, 300);
      const onChange = vi.fn();
      const noop = () => {};
      const onUndo = vi.fn();
      setup({
        rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }],
        selected: null,
        onSelect: noop,
        onChange,
        onRemove: noop,
        onUndo,
      });
      const box = await screen.findByRole("button", {
        name: /^Svart ruta 1 av 1\./,
      });
      box.setPointerCapture = vi.fn();
      const send = (on: EventTarget, type: string, id: number, x: number) =>
        act(() => {
          on.dispatchEvent(
            Object.assign(
              new Event(type, { bubbles: true, cancelable: true }),
              {
                pointerId: id,
                pointerType: "touch",
                isPrimary: id === 1,
                button: 0,
                clientX: x,
                clientY: 60,
              },
            ),
          );
        });
      send(box, "pointerdown", 1, 60);
      send(box, "pointermove", 1, 90);
      expect(onChange).toHaveBeenCalledTimes(1);
      if (how.startsWith("Delete")) {
        // the next rectangle has its number now: neither moved nor put back
        fireEvent.keyDown(box, { key: "Delete" });
        send(box, "pointermove", 1, 95);
        send(screen.getByRole("img"), "pointerdown", 2, 300);
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onUndo).not.toHaveBeenCalled();
        return;
      }
      if (how === "a second finger")
        send(screen.getByRole("img"), "pointerdown", 2, 300);
      else send(box, "pointercancel", 1, 90);
      expect(onUndo).toHaveBeenCalledTimes(1);
      send(box, "pointermove", 1, 200);
      expect(onChange).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps the point under the pointer where it was", () => {
    const region = setup();
    wheel(region, -100, { x: 100, y: 50 });
    // 1.5 times as large: the point 100 px in is now 150 px in, so scroll 50 px to keep it under the pointer.
    expect(region.scrollLeft).toBe(50);
    expect(region.scrollTop).toBe(25);
  });

  it("keeps it there zooming out near the edge, where the scroll was cut back", () => {
    const region = setup();
    wheel(region, -100, { x: 200, y: 150 });
    wheel(region, -100, { x: 200, y: 150 });
    expect(screen.getByText("200 %")).toBeInTheDocument();
    region.scrollLeft = 300; // 500 px into an 800 px photo is under the pointer
    wheel(region, 100, { x: 200, y: 150 });
    // 600 px wide now (at most 200 px of scroll): 375 px into it under the pointer.
    expect(region.scrollLeft).toBe(175);
  });
});

type Finger = { x: number; y: number; on?: Element };

/** A touch event with fingers at screen points, each on the region unless it names its own element. */
function touchEvent(
  region: HTMLElement,
  type: string,
  fingers: Finger[],
  cancelable = true,
) {
  return Object.assign(new Event(type, { bubbles: true, cancelable }), {
    touches: fingers.map(({ x, y, on = region }) => ({
      clientX: x,
      clientY: y,
      target: on,
    })),
  });
}

function touch(
  region: HTMLElement,
  type: string,
  fingers: Finger[],
  cancelable = true,
) {
  const event = touchEvent(region, type, fingers, cancelable);
  act(() => {
    region.dispatchEvent(event);
  });
  return event;
}

/** Two fingers `spread` px apart on a level line, with the point (x, y) between them. */
const pair = (x: number, y: number, spread: number): Finger[] => [
  { x: x - spread / 2, y },
  { x: x + spread / 2, y },
];

describe("PhotoViewer: an enlarged photo moves to the row's field (#834)", () => {
  const at = (field: string, x: number): Mark => ({
    field,
    corners: [
      [x, 0.1],
      [x + 0.1, 0.1],
      [x + 0.1, 0.2],
      [x, 0.2],
    ],
  });
  const zoomIn = () =>
    fireEvent.click(screen.getByRole("button", { name: "Zooma in" }));

  it("once per row: not when the same frame is back after an unsaved angle", () => {
    const region = setup();
    zoomIn(); // to 150 %: 200 px to move
    mark(at("mormor", 0.9));
    expect(region.scrollLeft).toBe(200); // as far as it goes
    region.scrollLeft = 0; // the handler looks at something else
    mark({ field: "mormor" });
    mark(at("mormor", 0.9));
    expect(region.scrollLeft).toBe(0);
    mark({ field: "name" }); // a row whose frame waits for the angle
    mark(at("name", 0.8));
    expect(region.scrollLeft).toBe(200);
  });

  it("not while two fingers hold it", () => {
    const region = setup();
    zoomIn();
    region.scrollLeft = 0;
    touch(region, "touchstart", pair(100, 150, 100));
    mark(at("mormor", 0.9));
    expect(region.scrollLeft).toBe(0);
  });
});

describe("PhotoViewer: two fingers zoom (#388)", () => {
  it("zooms about the point between the fingers, and leaves one finger to the browser", () => {
    const region = setup();
    touch(region, "touchstart", [{ x: 100, y: 150 }]);
    expect(
      touch(region, "touchmove", [{ x: 100, y: 120 }]).defaultPrevented,
    ).toBe(false);
    touch(region, "touchstart", pair(100, 150, 100));
    expect(
      touch(region, "touchmove", pair(100, 150, 200)).defaultPrevented,
    ).toBe(true);
    expect(screen.getByText("200 %")).toBeInTheDocument();
    // Twice as large: the point 100 px in is now 200 px in, so scroll 100 px to keep it between the fingers.
    expect([region.scrollLeft, region.scrollTop]).toEqual([100, 150]);
  });

  it("moves the photo with the fingers, and the buttons step on from a zoom between two steps", () => {
    const region = setup();
    touch(region, "touchstart", pair(100, 150, 100));
    touch(region, "touchmove", pair(100, 150, 250));
    expect(screen.getByText("250 %")).toBeInTheDocument();
    expect(region.scrollLeft).toBe(150);
    touch(region, "touchmove", pair(70, 150, 250)); // both fingers 30 px to the left
    expect(region.scrollLeft).toBe(180);
    touch(region, "touchend", []);
    fireEvent.click(screen.getByRole("button", { name: "Zooma in" }));
    expect(screen.getByText("300 %")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zooma ut" }));
    expect(screen.getByText("200 %")).toBeInTheDocument();
  });

  it("stops at 600 %, then only moves the photo, and leaves no old aim for the next step", () => {
    const region = setup();
    touch(region, "touchstart", pair(200, 150, 100));
    touch(region, "touchmove", pair(200, 150, 1000));
    expect(screen.getByText("600 %")).toBeInTheDocument();
    expect([region.scrollLeft, region.scrollTop]).toEqual([1000, 750]);
    touch(region, "touchmove", pair(200, 100, 1200)); // wider still, and 50 px up
    expect(screen.getByText("600 %")).toBeInTheDocument();
    expect([region.scrollLeft, region.scrollTop]).toEqual([1000, 800]);
    touch(region, "touchend", []);
    fireEvent.click(screen.getByRole("button", { name: "Zooma ut" }));
    expect(screen.getByText("400 %")).toBeInTheDocument();
    // No finger to zoom about: the middle of the box keeps its point, 1200 of 2400 px across and 950 of 1800 px down.
    expect(region.scrollLeft).toBeCloseTo(600);
    expect(region.scrollTop).toBeCloseTo((950 / 1800) * 1200 - 150);
  });

  it("lands where the last move says, however fast the fingers turn before a layout", () => {
    const region = setup();
    touch(region, "touchstart", pair(100, 150, 100));
    act(() => {
      // Apart and back together again within one frame.
      for (const spread of [150, 100])
        region.dispatchEvent(
          touchEvent(region, "touchmove", pair(100, 150, spread)),
        );
    });
    expect(screen.getByText("100 %")).toBeInTheDocument();
    expect([region.scrollLeft, region.scrollTop]).toEqual([0, 0]);
  });

  it("leaves a move to the browser while it scrolls, and zooms again once a move is its own", () => {
    const region = setup();
    touch(region, "touchstart", pair(100, 150, 100));
    touch(region, "touchmove", pair(100, 150, 150), false);
    expect(screen.getByText("100 %")).toBeInTheDocument();
    touch(region, "touchmove", pair(100, 150, 200));
    expect(screen.getByText("200 %")).toBeInTheDocument();
  });

  it("needs both fingers on the photo, though the touches count the whole screen's", () => {
    const region = setup();
    const outside = { x: 500, y: 150, on: document.body };
    touch(region, "touchstart", [outside, { x: 300, y: 150 }]);
    const moved = touch(region, "touchmove", [outside, { x: 100, y: 150 }]);
    expect(moved.defaultPrevented).toBe(false);
    expect(screen.getByText("100 %")).toBeInTheDocument();
  });

  it("ends when one of three fingers lifts, though two are left", () => {
    const region = setup();
    touch(region, "touchstart", pair(100, 150, 100));
    touch(region, "touchmove", pair(100, 150, 200));
    // A third finger landed outside the photo, which hears no touchstart; then one of the pinch's lifts.
    const outside = { x: 350, y: 150, on: document.body };
    touch(region, "touchend", [{ x: 0, y: 150 }, outside]);
    touch(region, "touchmove", [{ x: 0, y: 150 }, outside]);
    expect(screen.getByText("200 %")).toBeInTheDocument();
  });

  it("ends when a finger lifts, so one landing outside the photo does not pick up the old spread", () => {
    const region = setup();
    touch(region, "touchstart", pair(100, 150, 100));
    touch(region, "touchmove", pair(100, 150, 200));
    touch(region, "touchend", [{ x: 50, y: 150 }]);
    // The new finger landed outside: the photo hears no touchstart, only the moves.
    const outside = { x: 350, y: 150, on: document.body };
    touch(region, "touchmove", [{ x: 50, y: 150 }, outside]);
    expect(screen.getByText("200 %")).toBeInTheDocument();
  });

  it("never starts with a finger on a masking rectangle, whose drag measures the photo once", async () => {
    loadedPhoto(400, 300);
    const noop = () => {};
    const region = setup({
      rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }],
      selected: null,
      onSelect: noop,
      onChange: noop,
      onRemove: noop,
      onUndo: noop,
    });
    const box = await screen.findByRole("button", {
      name: /^Svart ruta 1 av 1\./,
    });
    touch(region, "touchstart", [
      { x: 60, y: 45, on: box },
      { x: 200, y: 150 },
    ]);
    const moved = touch(region, "touchmove", [
      { x: 0, y: 45, on: box },
      { x: 300, y: 150 },
    ]);
    expect(moved.defaultPrevented).toBe(false);
    expect(screen.getByText("100 %")).toBeInTheDocument();
  });
});

describe("PhotoViewer: moved without scrollbars (#787)", () => {
  let now = 0;
  /** A press on the photo that slides to `to` and lets go there, a second after the last one. */
  function press(
    from: { x: number; y: number },
    to = from,
    init: { pointerId?: number; isPrimary?: boolean; button?: number } = {},
    after = 1000,
  ) {
    now += after;
    const canvas = screen.getByRole("img");
    const send = (type: string, at: { x: number; y: number }) =>
      act(() => {
        const event = Object.assign(
          new Event(type, { bubbles: true, cancelable: true }),
          {
            pointerId: 1,
            isPrimary: true,
            button: 0,
            ...init,
            clientX: at.x,
            clientY: at.y,
          },
        );
        Object.defineProperty(event, "timeStamp", { value: now });
        canvas.dispatchEvent(event);
      });
    send("pointerdown", from);
    send("pointermove", to);
    send("pointerup", to);
  }

  it("enlarges the photo where it is clicked, and a second click shows all of it", () => {
    const region = setup();
    press({ x: 100, y: 50 }, { x: 102, y: 51 }); // a hand is not still
    expect(screen.getByText("200 %")).toBeInTheDocument();
    // The point 102 px in is now 204 px in.
    expect(region.scrollLeft).toBeCloseTo(102);
    expect(region.scrollTop).toBeCloseTo(51);
    press({ x: 10, y: 10 });
    expect(screen.getByText("100 %")).toBeInTheDocument();
  });

  it("enlarges once on a double-click", () => {
    setup();
    press({ x: 100, y: 50 });
    press({ x: 100, y: 50 }, undefined, {}, 150);
    expect(screen.getByText("200 %")).toBeInTheDocument();
  });

  it("follows a drag when enlarged, which is no click", () => {
    const region = setup();
    press({ x: 200, y: 150 });
    expect([region.scrollLeft, region.scrollTop]).toEqual([200, 150]);
    press({ x: 200, y: 150 }, { x: 150, y: 170 });
    expect([region.scrollLeft, region.scrollTop]).toEqual([250, 130]);
    expect(screen.getByText("200 %")).toBeInTheDocument();
  });

  it("takes neither a drag on the whole photo, the right button nor a second finger for a click", () => {
    setup();
    press({ x: 200, y: 150 }, { x: 150, y: 170 });
    press({ x: 200, y: 150 }, undefined, { button: 2 });
    press({ x: 200, y: 150 }, undefined, { pointerId: 2, isPrimary: false });
    expect(screen.getByText("100 %")).toBeInTheDocument();
  });

  it("does not click when a second finger lands", () => {
    const region = setup();
    const canvas = screen.getByRole("img");
    const pointer = (type: string) =>
      act(() => {
        canvas.dispatchEvent(
          Object.assign(new Event(type, { bubbles: true }), {
            pointerId: 1,
            isPrimary: true,
            button: 0,
            clientX: 100,
            clientY: 100,
          }),
        );
      });
    pointer("pointerdown");
    touch(region, "touchstart", pair(100, 150, 100));
    pointer("pointerup");
    expect(screen.getByText("100 %")).toBeInTheDocument();
  });

  it("moves with the arrow keys when enlarged, and leaves them to the page otherwise", () => {
    const region = setup();
    // fireEvent answers false when the key's own action is prevented
    expect(fireEvent.keyDown(region, { key: "ArrowDown" })).toBe(true);
    press({ x: 0, y: 0 });
    expect(fireEvent.keyDown(region, { key: "ArrowDown" })).toBe(false);
    fireEvent.keyDown(region, { key: "ArrowRight" });
    fireEvent.keyDown(region, { key: "ArrowRight" });
    fireEvent.keyDown(region, { key: "ArrowLeft" });
    expect([region.scrollLeft, region.scrollTop]).toEqual([60, 60]);
    // the browser's own way back
    expect(fireEvent.keyDown(region, { key: "ArrowLeft", altKey: true })).toBe(
      true,
    );
    expect(region.scrollLeft).toBe(60);
  });

  it("moves with a sideways swipe when enlarged, and leaves it to the page otherwise", () => {
    const region = setup();
    expect(wheel(region, 0, { deltaX: 30 }).defaultPrevented).toBe(false);
    press({ x: 0, y: 0 });
    expect(wheel(region, 0, { deltaX: 30 }).defaultPrevented).toBe(true);
    expect(region.scrollLeft).toBe(30);
    // Firefox counts in lines, about three a notch
    wheel(region, 0, { deltaX: 3, deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(region.scrollLeft).toBe(80);
  });

  it("offers the way back to the whole photo only when enlarged", () => {
    const region = setup();
    const back = () =>
      screen.queryByRole("button", { name: "Visa hela fotot" });
    expect(back()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Zooma in" }));
    fireEvent.click(back()!);
    expect(screen.getByText("100 %")).toBeInTheDocument();
    expect(back()).toBeNull();
    expect(region).toHaveFocus(); // not lost with the button
  });
});

describe("PhotoViewer: dragging a masking rectangle", () => {
  it("follows the first finger only, and a second one lifting does not end the drag", async () => {
    loadedPhoto(400, 300);
    const onChange = vi.fn();
    const noop = () => {};
    setup({
      rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }],
      selected: null,
      onSelect: noop,
      onChange,
      onRemove: noop,
      onUndo: noop,
    });
    const box = await screen.findByRole("button", {
      name: /^Svart ruta 1 av 1\./,
    });
    box.setPointerCapture = vi.fn(); // jsdom has none
    const pointer = (type: string, pointerId: number, x: number) =>
      act(() => {
        box.dispatchEvent(
          Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
            pointerId,
            isPrimary: pointerId !== 2,
            clientX: x,
            clientY: 45,
          }),
        );
      });
    pointer("pointerdown", 1, 60);
    pointer("pointerdown", 2, 100);
    pointer("pointermove", 1, 100); // 40 px of a 400 px photo: a tenth
    pointer("pointermove", 2, 300);
    pointer("pointerup", 2, 300);
    pointer("pointermove", 1, 140);
    const xs = onChange.mock.calls.map(([, r]) => r.x);
    expect(xs).toHaveLength(2);
    expect(xs[0]).toBeCloseTo(0.2);
    expect(xs[1]).toBeCloseTo(0.3);
    // Its release reaches the window, not the rectangle (removed mid-drag, say): the next finger drags.
    act(() => {
      window.dispatchEvent(
        Object.assign(new Event("pointerup"), { pointerId: 1 }),
      );
    });
    onChange.mockClear();
    pointer("pointerdown", 3, 60);
    pointer("pointermove", 3, 80);
    pointer("pointerup", 3, 80);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][1].x).toBeCloseTo(0.15);
  });

  it("is not held by a capture that fails, and holds a pinch off while it lasts", async () => {
    loadedPhoto(400, 300);
    const onChange = vi.fn();
    const noop = () => {};
    const region = setup({
      rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }],
      selected: null,
      onSelect: noop,
      onChange,
      onRemove: noop,
      onUndo: noop,
    });
    const box = await screen.findByRole("button", {
      name: /^Svart ruta 1 av 1\./,
    });
    const pointer = (type: string, pointerId: number, x: number) =>
      box.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
          pointerId,
          isPrimary: true,
          clientX: x,
          clientY: 45,
        }),
      );
    box.setPointerCapture = () => {
      throw new DOMException("No active pointer", "NotFoundError");
    };
    act(() => pointer("pointerdown", 1, 60));
    box.setPointerCapture = vi.fn();
    // A mouse holds the rectangle; two fingers on the photo do not zoom meanwhile.
    act(() => pointer("pointerdown", 2, 60));
    touch(region, "touchstart", pair(200, 150, 100));
    touch(region, "touchmove", pair(200, 150, 200));
    expect(screen.getByText("100 %")).toBeInTheDocument();
    act(() => pointer("pointermove", 2, 100));
    act(() => pointer("pointerup", 2, 100));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["rectangle", 0],
    ["frame around the copy", 1],
  ])("never changes the %s while the photo is moved", async (_, at) => {
    loadedPhoto(400, 300);
    const onChange = vi.fn();
    const noop = () => {};
    setup({
      rects: [
        { x: 0.1, y: 0.1, w: 0.3, h: 0.2 },
        { x: 0.1, y: 0.1, w: 0.3, h: 0.2 },
      ],
      frameAt: 1,
      selected: null,
      onSelect: noop,
      onChange,
      onRemove: noop,
      onUndo: noop,
    });
    await screen.findByRole("button", { name: /^Ramen runt kopian\./ });
    const box = document.querySelectorAll<HTMLElement>("button[style]")[at];
    const canvas = screen.getByRole("img");
    for (const el of [box, box.firstElementChild as HTMLElement])
      el.setPointerCapture = vi.fn(); // jsdom has none
    const send = (
      on: EventTarget,
      type: string,
      pointerId: number,
      isPrimary: boolean,
      x: number,
    ) =>
      act(() => {
        on.dispatchEvent(
          Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
            pointerId,
            isPrimary,
            button: 0,
            clientX: x,
            clientY: 200,
          }),
        );
      });
    for (const on of [box, box.firstElementChild!]) {
      // a second finger, also once the first has been let go of by the pinch
      send(canvas, "pointerdown", 1, true, 200);
      send(on, "pointerdown", 2, false, 160);
      send(on, "pointermove", 2, false, 100);
      send(on, "pointerup", 2, false, 100);
      // a mouse on the photo and a finger, which is the first of its kind
      // again before the mouse lets go: the first tap's release was not the mouse's
      for (const end of ["pointerup", "pointercancel", "pointerup"]) {
        send(on, "pointerdown", 3, true, 160);
        send(on, "pointermove", 3, true, 100);
        send(on, end, 3, true, 100);
      }
      // nor does a finger on the photo take over
      send(canvas, "pointerdown", 5, true, 200);
      send(canvas, "pointerup", 5, true, 200);
      send(on, "pointerdown", 3, true, 160);
      send(on, "pointermove", 3, true, 100);
      send(on, "pointerup", 3, true, 100);
      send(canvas, "pointerup", 1, true, 200);
    }
    expect(onChange).not.toHaveBeenCalled();
    // alone it is dragged
    send(box, "pointerdown", 4, true, 160);
    send(box, "pointermove", 4, true, 180);
    send(box, "pointerup", 4, true, 180);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("keeps the photo still while a rectangle is dragged", async () => {
    loadedPhoto(400, 300);
    const noop = () => {};
    const region = setup({
      rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }],
      selected: null,
      onSelect: noop,
      onChange: noop,
      onRemove: noop,
      onUndo: noop,
    });
    const box = await screen.findByRole("button", {
      name: /^Svart ruta 1 av 1\./,
    });
    box.setPointerCapture = vi.fn();
    const send = (on: EventTarget, type: string, id: number, x: number) =>
      act(() => {
        on.dispatchEvent(
          Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
            pointerId: id,
            isPrimary: true,
            button: 0,
            clientX: x,
            clientY: 100,
          }),
        );
      });
    fireEvent.click(screen.getByRole("button", { name: "Zooma in" }));
    const before = region.scrollLeft;
    send(box, "pointerdown", 1, 60); // the mouse
    const canvas = screen.getByRole("img");
    send(canvas, "pointerdown", 2, 200); // a finger
    send(canvas, "pointermove", 2, 100);
    send(canvas, "pointerup", 2, 100);
    expect(region.scrollLeft).toBe(before);
    send(box, "pointerup", 1, 60);
  });
});

describe("PhotoViewer: the frame around the copy", () => {
  it("is named apart from the black boxes, which are counted without it", async () => {
    // The rectangles lie on the photo once it has loaded; jsdom draws nothing.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.stubGlobal(
      "Image",
      class {
        onload = () => {};
        set src(_: string) {
          queueMicrotask(() => this.onload());
        }
      },
    );
    const noop = () => {};
    render(
      <PhotoViewer
        src="/foto.jpg"
        rotation={0}
        onRotate={noop}
        mask={{
          rects: [
            { x: 0, y: 0, w: 1, h: 0.6667 },
            { x: 0.35, y: 0.45, w: 0.3, h: 0.1 },
          ],
          frameAt: 0,
          selected: null,
          onSelect: noop,
          onChange: noop,
          onRemove: noop,
          onUndo: noop,
        }}
      />,
    );
    const frame = await screen.findByRole("button", {
      name: /^Ramen runt kopian\./,
    });
    const box = screen.getByRole("button", { name: /^Svart ruta 1 av 1\./ });
    expect(frame.className).toMatch(/copyFrame/);
    expect(box.className).not.toMatch(/copyFrame/);
  });
});

/** A loaded photo of `width` × `height` px, drawn on a canvas that records nothing. */
function loadedPhoto(width: number, height: number) {
  const ctx = {
    fillRect: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    drawImage: vi.fn(),
    setTransform: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = width;
      naturalHeight = height;
      onload = () => {};
      set src(_: string) {
        queueMicrotask(() => this.onload());
      }
    },
  );
  return ctx;
}

describe("PhotoViewer: a photo that comes late", () => {
  it.each(["comes", "fails"])(
    "says nothing of the photo shown before when that one %s last (#854)",
    async (how) => {
      loadedPhoto(400, 300);
      const waiting: { onload: () => void; onerror: () => void }[] = [];
      vi.stubGlobal(
        "Image",
        class {
          naturalWidth = 400;
          naturalHeight = 300;
          onload = () => {};
          onerror = () => {};
          constructor() {
            waiting.push(this);
          }
        },
      );
      const onReady = vi.fn();
      const viewer = (id: number) => (
        <PhotoViewer
          key={id}
          src={`/${id}.jpg`}
          rotation={0}
          onRotate={() => {}}
          onReady={(photo) => onReady(id, photo)}
        />
      );
      const { rerender } = render(viewer(1));
      rerender(viewer(2));
      act(() => waiting[1].onload());
      act(() =>
        how === "comes" ? waiting[0].onload?.() : waiting[0].onerror?.(),
      );
      expect(onReady.mock.calls).toEqual([[2, { width: 400, height: 300 }]]);
    },
  );
});

describe("PhotoViewer: straightening", () => {
  it("draws the photo turned by its rotation and angle on a canvas the size of the turned photo", async () => {
    const ctx = loadedPhoto(400, 300);
    render(
      <PhotoViewer
        src="/foto.jpg"
        rotation={90}
        straighten={30}
        onRotate={() => {}}
        onStraighten={() => {}}
      />,
    );
    const canvas = await screen.findByRole("img", { name: "Originalet" });
    await vi.waitFor(() => expect(ctx.drawImage).toHaveBeenCalled());
    // 120° in all: Pillow turns 400 × 300 into 460 × 498, white where the photo does not reach.
    expect([
      (canvas as HTMLCanvasElement).width,
      (canvas as HTMLCanvasElement).height,
    ]).toEqual([460, 498]);
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 460, 498);
    expect(ctx.rotate).toHaveBeenCalledWith((120 * Math.PI) / 180);
  });

  it("changes, resets and finds the angle, and none of it while the masking locks it", () => {
    const onStraighten = vi.fn();
    const onFindPaper = vi.fn();
    const { rerender } = render(
      <PhotoViewer
        src="/foto.jpg"
        rotation={0}
        straighten={2.5}
        onRotate={() => {}}
        onStraighten={onStraighten}
        onFindPaper={onFindPaper}
      />,
    );
    const slider = screen.getByRole("slider", { name: /Räta upp/ });
    expect(screen.getByText("2,5°")).toBeInTheDocument();
    fireEvent.change(slider, { target: { value: "-4" } });
    expect(onStraighten).toHaveBeenLastCalledWith(-4);
    fireEvent.change(slider, { target: { value: "2.3" } }); // a tenth of a degree, as the API keeps it
    expect(onStraighten).toHaveBeenLastCalledWith(2.3);
    expect(slider).toHaveAttribute("step", "0.1"); // jsdom neither snaps to the step nor reports a mismatch
    fireEvent.click(screen.getByRole("button", { name: "Nollställ" }));
    expect(onStraighten).toHaveBeenLastCalledWith(0);
    fireEvent.click(screen.getByRole("button", { name: "Hitta pappret" }));
    expect(onFindPaper).toHaveBeenCalledTimes(1);
    rerender(
      <PhotoViewer
        src="/foto.jpg"
        rotation={0}
        straighten={2.5}
        onRotate={() => {}}
        onStraighten={onStraighten}
        straightenLocked
        onFindPaper={onFindPaper}
      />,
    );
    expect(slider).toBeDisabled();
    expect(screen.getByRole("button", { name: "Nollställ" })).toBeDisabled();
    // The masking finds the paper at the locked angle.
    expect(screen.getByRole("button", { name: "Hitta pappret" })).toBeEnabled();
  });
});
