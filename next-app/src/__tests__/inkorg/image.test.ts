import { describe, expect, it } from "vitest";
import {
  degrees,
  enhancePencil,
  crops,
  initialFrame,
  initialRects,
  MAX_RECTS,
  MIN_FRAME,
  minFrame,
  toApiFrame,
  moveRect,
  paperFrame,
  placedAt,
  resizeRect,
  rotateRect,
  straightenBox,
  straightenFrame,
  toApiRects,
  toMaskFrame,
  toMaskRects,
  turn,
  turnedSize,
  UPPER_TWO_THIRDS,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/image";
import type { Rect } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

const r = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
const close = (a: object, b: object) =>
  Object.entries(b).forEach(([k, v]) =>
    expect((a as Record<string, number>)[k]).toBeCloseTo(v as number, 9),
  );

describe("moveRect", () => {
  it("moves", () =>
    close(moveRect(r, 0.1, -0.1), { x: 0.2, y: 0.1, w: 0.3, h: 0.4 }));
  it("stops at every edge without changing the size", () => {
    close(moveRect(r, -1, -1), { x: 0, y: 0, w: 0.3, h: 0.4 });
    close(moveRect(r, 1, 1), { x: 0.7, y: 0.6, w: 0.3, h: 0.4 });
  });
});

describe("resizeRect", () => {
  it("grows and shrinks from the lower right corner", () =>
    close(resizeRect(r, 0.1, -0.1), { x: 0.1, y: 0.2, w: 0.4, h: 0.3 }));
  it("never past the image, never below the minimum", () => {
    close(resizeRect(r, 5, 5), { w: 0.9, h: 0.8 });
    close(resizeRect(r, -5, -5), { w: 0.02, h: 0.02 });
    close(resizeRect(r, -5, -5, MIN_FRAME), { w: 0.101, h: 0.101 });
  });
});

describe("rotateRect", () => {
  it("a quarter turn clockwise takes the top band to the right edge", () =>
    close(rotateRect(UPPER_TWO_THIRDS, 1), {
      x: 0.3333,
      y: 0,
      w: 0.6667,
      h: 1,
    }));
  it("a half turn takes the top band to the bottom", () =>
    close(rotateRect(UPPER_TWO_THIRDS, 2), {
      x: 0,
      y: 0.3333,
      w: 1,
      h: 0.6667,
    }));
  it("follows the content of an off-centre rectangle", () => {
    // Point (0.1, 0.2) in a W×H image is at (1 - 0.2, 0.1) after 90° clockwise.
    close(rotateRect(r, 1), { x: 1 - 0.2 - 0.4, y: 0.1, w: 0.4, h: 0.3 });
    close(rotateRect(r, -1), rotateRect(r, 3));
  });
  it("four quarter turns are none", () => close(rotateRect(r, 4), r));
  it("turn keeps the rotation in 0-270", () => {
    expect(turn(0, -1)).toBe(270);
    expect(turn(270, 1)).toBe(0);
    expect(turn(90, 2)).toBe(270);
  });
});

describe("toApiRects", () => {
  it("rounds to four decimals and stays inside the image", () => {
    const [out] = toApiRects([
      { x: 0.66666666, y: 0.123456, w: 0.33339, h: 0.5 },
    ]);
    expect(out).toEqual({ x: 0.6667, y: 0.1235, w: 0.3333, h: 0.5 });
    expect(out.x + out.w).toBeLessThanOrEqual(1.0001);
  });
  it("sends at most 20, and an empty list as is", () => {
    expect(toApiRects(Array(25).fill(r))).toHaveLength(MAX_RECTS);
    expect(toApiRects([])).toEqual([]);
  });
});

describe("what is sent of the masking (#854)", () => {
  const photo = { width: 1201, height: 1600 };
  it("a box reaches 4 px past what is shown on every side, a frame as much less, whatever the size", () => {
    for (const size of [photo, { width: 12071, height: 2930 }]) {
      const px = Math.max(4, Math.max(size.width, size.height) / 2000);
      for (let k = 0; k < 200; k++) {
        const r = {
          x: 0.1 + k * 0.00137,
          y: 0.2 + k * 0.00113,
          w: 0.3 + k * 0.00071,
          h: 0.2 + k * 0.00053,
        };
        const [box] = toMaskRects([r], size);
        const frame = toMaskFrame(r, size)!;
        for (const [at, by, side] of [
          ["x", "w", size.width],
          ["y", "h", size.height],
        ] as const) {
          const near = px - 0.001;
          expect((r[at] - box[at]) * side).toBeGreaterThan(near);
          expect((frame[at] - r[at]) * side).toBeGreaterThan(near);
          const end = r[at] + r[by];
          expect((box[at] + box[by] - end) * side).toBeGreaterThan(near);
          expect((end - frame[at] - frame[by]) * side).toBeGreaterThan(near);
        }
      }
    }
  });
  it("stays inside the photo, and a frame's side at its edge stays there", () => {
    const whole = { x: 0, y: 0, w: 1, h: 1 };
    expect(toMaskRects([whole], photo)).toEqual([whole]);
    expect(toMaskFrame(whole, photo)).toEqual(whole);
    const sent = toMaskFrame(UPPER_TWO_THIRDS, photo)!;
    expect(sent).toMatchObject({ x: 0, y: 0, w: 1 });
    expect(sent.h).toBeLessThan(0.6667);
  });
  it("at most 20 boxes, and no frame less than the API takes", () => {
    expect(toMaskRects(Array(25).fill(r), photo)).toHaveLength(MAX_RECTS);
    expect(toMaskRects([], photo)).toEqual([]);
    const side = { x: 0.3, y: 0.3 };
    expect(toMaskFrame({ ...side, w: 0.1, h: 0.5 }, photo)).toBe(null);
    const least = minFrame(photo);
    const sent = toMaskFrame({ ...side, w: least, h: least }, photo)!;
    expect(Math.min(sent.w, sent.h)).toBeGreaterThanOrEqual(0.1);
  });
});

describe("initialRects", () => {
  it("starts from the saved black boxes, or none", () => {
    const at = { rotation: 90, straighten: 2 };
    expect(initialRects({ mask_rects: [r], ...at })).toEqual([
      { rect: r, ...at },
    ]);
    expect(initialRects({ mask_rects: [], ...at })).toEqual([]);
    expect(initialRects({ mask_rects: null, ...at })).toEqual([]);
  });
});

describe("initialFrame", () => {
  it("prefers the saved frame, then the API's, then the upper two thirds of a photo never masked", () => {
    const at = { rotation: 90, straighten: 2 };
    const none = {
      copy_frame: null,
      frame_suggestion: null,
      mask_rects: null,
      ...at,
    };
    // the saved one is of the photo at its saved angle, another is shown at the angle there is
    expect(initialFrame({ ...none, copy_frame: r }, 5)).toEqual({
      rect: r,
      ...at,
    });
    expect(initialFrame(none, 5)).toEqual({
      rect: UPPER_TWO_THIRDS,
      rotation: 90,
      straighten: 5,
    });
    expect(
      initialFrame({
        ...none,
        frame_suggestion: { ...UPPER_TWO_THIRDS, h: 0.5 },
      }),
    ).toEqual({ rect: { ...UPPER_TWO_THIRDS, h: 0.5 }, ...at });
    expect(initialFrame(none)).toEqual({ rect: UPPER_TWO_THIRDS, ...at });
    // A copy made with boxes only, or with nothing to hide, is redone as it was made: without a frame.
    expect(initialFrame({ ...none, mask_rects: [r] })).toBe(null);
    expect(initialFrame({ ...none, mask_rects: [] })).toBe(null);
    // even when the API offers its frame for a handwritten certificate
    expect(
      initialFrame({
        ...none,
        mask_rects: [],
        frame_suggestion: UPPER_TWO_THIRDS,
      }),
    ).toBe(null);
  });
});

describe("toApiFrame", () => {
  it("rounds to four decimals inwards, never past what the frame shows", () => {
    expect(toApiFrame({ x: 0, y: 0, w: 1, h: 0.66545 })).toEqual({
      x: 0,
      y: 0,
      w: 1,
      h: 0.6654,
    });
    expect(toApiFrame({ x: 0.12341, y: 0.5, w: 0.5, h: 0.5 })).toEqual({
      x: 0.1235,
      y: 0.5,
      w: 0.4999,
      h: 0.5,
    });
    expect(toApiFrame(UPPER_TWO_THIRDS)).toEqual(UPPER_TWO_THIRDS); // already four decimals: unchanged
  });
});

describe("crops", () => {
  it("is a frame that leaves part of the photo out", () => {
    expect(crops(UPPER_TWO_THIRDS)).toBe(true);
    expect(crops({ x: 0, y: 0, w: 1, h: 1 })).toBe(false);
    expect(crops({ x: 0, y: 0, w: 1, h: 0.995 })).toBe(false);
    // judged as the API gets it, rounded inwards: 0.98996 goes as 0.9899, 0.99004 as 0.99
    expect(crops({ x: 0, y: 0, w: 1, h: 0.98996 })).toBe(true);
    expect(crops({ x: 0, y: 0, w: 1, h: 0.99004 })).toBe(false);
    expect(crops(null)).toBe(false);
  });
});

describe("enhancePencil", () => {
  it("greys out by the green channel and stretches it to full range", () => {
    // Paper (bright in green), green print (bright in green too) and pencil (dark grey).
    const rgba = [
      [240, 235, 225, 255],
      [60, 200, 80, 255],
      [90, 90, 90, 255],
    ];
    const px = new Uint8ClampedArray(rgba.flat());
    enhancePencil(px);
    const grey = [0, 4, 8].map((i) => px[i]);
    expect(
      [0, 4, 8].every((i) => px[i] === px[i + 1] && px[i] === px[i + 2]),
    ).toBe(true);
    expect(grey[2]).toBe(0); // pencil black
    expect(grey[0]).toBe(255); // paper white
    expect(grey[1]).toBeGreaterThan(180); // the green print fades towards the paper
    expect([3, 7, 11].map((i) => px[i])).toEqual([255, 255, 255]); // alpha kept
  });
  it("survives a flat image", () => {
    const px = new Uint8ClampedArray([100, 100, 100, 255, 100, 100, 100, 255]);
    enhancePencil(px);
    expect(px[0]).toBe(0);
  });
});

describe("turnedSize", () => {
  it("swaps width and height for a quarter turn and keeps them for a half", () => {
    expect(turnedSize(400, 300, 0)).toEqual({ width: 400, height: 300 });
    expect(turnedSize(400, 300, 90)).toEqual({ width: 300, height: 400 });
    expect(turnedSize(400, 300, 180)).toEqual({ width: 400, height: 300 });
    expect(turnedSize(400, 300, 270)).toEqual({ width: 300, height: 400 });
  });

  it("is the size Pillow turns the photo to, as F is", () => {
    // Image.new("1", (w, h)).rotate(-angle, expand=True).size, as app/tests/test_inbox_paper.py checks them.
    const pillow: [number, number, number, number, number][] = [
      [1200, 1600, 5, 1336, 1700],
      [1200, 1600, -3.7, 1302, 1676],
      [4000, 3000, 102.5, 3796, 4556],
      [3024, 4032, -15, 3966, 4678],
      [401, 301, 7.3, 437, 351],
      [1200, 1600, 270.4, 1610, 1212],
      [400, 300, 30, 498, 460],
      [400, 300, -30, 498, 460],
      [400, 300, 120, 460, 498],
    ];
    for (const [w, h, angle, width, height] of pillow)
      expect(turnedSize(w, h, angle)).toEqual({ width, height });
  });
});

describe("degrees", () => {
  it("writes the angle with a decimal comma and a minus sign", () => {
    expect(degrees(4)).toBe("4,0°");
    expect(degrees(-2.5)).toBe("−2,5°");
  });
});

describe("paperFrame", () => {
  it("keeps the margin on three sides and cuts at two thirds of the tight paper", () => {
    const tight = { x: 0.2, y: 0.15, w: 0.6, h: 0.72 };
    const padded = { x: 0.185, y: 0.135, w: 0.63, h: 0.75 };
    // The padded box's own two thirds would end at 0.635, inside the tight paper's lower third (from 0.63).
    const frame = paperFrame(padded, tight);
    expect(frame).toMatchObject({ x: 0.185, y: 0.135, w: 0.63 });
    expect(frame.y + frame.h).toBeCloseTo(0.15 + 0.72 * 0.6667, 9);
  });
});

describe("straightening with the masking drawn (#854)", () => {
  // The same photo point in both turns, in px from the middle: nothing hidden before may show after.
  const PHOTOS = [
    { width: 3000, height: 4000 },
    { width: 4000, height: 3000 },
    { width: 400, height: 900 },
  ];
  const RECTS = [
    UPPER_TWO_THIRDS,
    { x: 0.1, y: 0.6, w: 0.8, h: 0.25 },
    { x: 0, y: 0.7, w: 0.5, h: 0.3 },
    { x: 0.35, y: 0.45, w: 0.3, h: 0.1 },
  ];
  const cases = PHOTOS.flatMap((photo) =>
    RECTS.flatMap((r) =>
      [
        [0, 5],
        [0, -0.1],
        [3, -12],
        [90, 104.5],
        [-15, 15],
      ].map(([from, to]) => ({ photo, r, from, to })),
    ),
  );
  /** Every point of the photo (every 2 %) as fractions of F at both angles. */
  const points = ({ photo, from, to }: (typeof cases)[number]) => {
    const at = (angle: number) => {
      const size = turnedSize(photo.width, photo.height, angle);
      const a = (angle * Math.PI) / 180;
      return (x: number, y: number) => ({
        x: (x * Math.cos(a) - y * Math.sin(a)) / size.width + 0.5,
        y: (x * Math.sin(a) + y * Math.cos(a)) / size.height + 0.5,
      });
    };
    const [before, after] = [at(from), at(to)];
    return Array.from({ length: 51 * 51 }, (_, i) => {
      const x = ((i % 51) / 50 - 0.5) * photo.width;
      const y = (Math.floor(i / 51) / 50 - 0.5) * photo.height;
      return { before: before(x, y), after: after(x, y) };
    });
  };
  const inside = (r: Rect, p: { x: number; y: number }) =>
    p.x >= r.x - 1e-9 &&
    p.x <= r.x + r.w + 1e-9 &&
    p.y >= r.y - 1e-9 &&
    p.y <= r.y + r.h + 1e-9;
  const sizes = ({ photo, from, to }: (typeof cases)[number]) =>
    [
      turnedSize(photo.width, photo.height, from),
      turnedSize(photo.width, photo.height, to),
      to - from,
    ] as const;

  it("a black box covers all it did, as the API gets it", () => {
    for (const c of cases) {
      const next = straightenBox(c.r, ...sizes(c));
      const [box] = next ? toMaskRects([next], sizes(c)[1]) : [];
      for (const { before, after } of points(c))
        if (inside(c.r, before)) expect(box && inside(box, after)).toBe(true);
    }
  });

  it("a black box in the white corner beside the photo is none there, not one the API refuses", () => {
    const photo = { width: 1200, height: 1600 };
    const to = turnedSize(photo.width, photo.height, 5);
    const corner = { x: 0.98, y: 0, w: 0.02, h: 0.02 };
    expect(straightenBox(corner, to, photo, -5)).toBe(null);
    // one that reaches the photo by a hair is kept, and has a size as it is sent
    for (let w = 0.02; w < 0.3; w += 0.001) {
      const next = straightenBox({ ...corner, x: 1 - w, w }, to, photo, -5);
      if (!next) continue;
      const [sent] = toMaskRects([next], photo);
      expect(Math.min(sent.w, sent.h)).toBeGreaterThan(0);
    }
  });

  it("is counted from how it was drawn, whatever came between, and turned with the photo", () => {
    const photo = { width: 3000, height: 4000 };
    const drawn = { rect: r, rotation: 90, straighten: 2 };
    const at = (rotation: number, straighten: number) =>
      placedAt(drawn, photo, { rotation, straighten }, straightenBox)!;
    close(at(90, 2), r);
    close(at(0, 2), rotateRect(r, -1));
    close(at(180, 7), rotateRect(at(90, 7), 1));
    // the size decides where it goes: without it there is no place
    const now = { rotation: 90, straighten: 3 };
    expect(placedAt(drawn, null, now, straightenBox)).toBe(null);
  });

  it("the frame lets nothing in that it left out, or is given up", () => {
    let kept = 0;
    for (const c of cases) {
      const frame = straightenFrame(c.r, ...sizes(c));
      const sent = frame && toMaskFrame(frame, sizes(c)[1]);
      if (!sent) continue;
      kept++;
      for (const { before, after } of points(c))
        if (inside(sent, after)) expect(inside(c.r, before)).toBe(true);
    }
    expect(kept).toBeGreaterThan(cases.length / 2);
  });

  it("the usual frame keeps the photo's width and nearly all its height", () => {
    const photo = { width: 3000, height: 4000 };
    const to = turnedSize(photo.width, photo.height, 3);
    const frame = straightenFrame(UPPER_TWO_THIRDS, photo, to, 3)!;
    expect(frame.w * to.width).toBeGreaterThan(photo.width);
    expect(frame.h * to.height).toBeGreaterThan(0.95 * 2667);
  });
});
