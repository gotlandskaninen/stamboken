// Image tools of the working view: the masking rectangles and the pencil
// enhancement. Rectangles are fractions of the image after rotation, as
// …/maskning takes them (docs/inkorg.md, "Maskning och kopian på kaninen").
import type { InboxDocument, Rect } from "./lib";

export const MAX_RECTS = 20;
const MIN_SIZE = 0.02;
/**
 * The frame around the copy keeps at least a tenth of the photo each way, as
 * the API requires; a hair more, which the inward rounding of toApiFrame may take.
 */
export const MIN_FRAME = 0.101;
/** The copy of the green certificate: all but its lower third, the seller and buyer block. */
export const UPPER_TWO_THIRDS: Rect = { x: 0, y: 0, w: 1, h: 0.6667 };

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

/** Moved by (dx, dy), kept inside the image. */
export const moveRect = (r: Rect, dx: number, dy: number): Rect => ({
  ...r,
  x: clamp(r.x + dx, 0, 1 - r.w),
  y: clamp(r.y + dy, 0, 1 - r.h),
});

/** The lower right corner moved by (dw, dh); never smaller than `min` nor outside the image. */
export const resizeRect = (
  r: Rect,
  dw: number,
  dh: number,
  min = MIN_SIZE,
): Rect => ({
  ...r,
  w: clamp(r.w + dw, min, 1 - r.x),
  h: clamp(r.h + dh, min, 1 - r.y),
});

/** The same area after the image is turned `quarterTurns` × 90° clockwise (negative: counter-clockwise). */
export function rotateRect(r: Rect, quarterTurns: number): Rect {
  let out = r;
  for (let i = 0; i < ((quarterTurns % 4) + 4) % 4; i++)
    out = { x: 1 - out.y - out.h, y: out.x, w: out.h, h: out.w };
  return out;
}

export const turn = (rotation: number, quarterTurns: number) =>
  (((rotation + quarterTurns * 90) % 360) + 360) % 360;

/**
 * The size of a w × h image turned `angle` degrees clockwise, as the API turns
 * the photo (frame F): Pillow's own sum in Image.rotate with expand, step by
 * step (app/utils/inbox_paper.turned_size), so the preview has F's shape. A
 * quarter turn swaps width and height.
 */
export function turnedSize(w: number, h: number, angle: number) {
  const m = -angle % 360;
  const a = m < 0 ? m + 360 : m;
  if (a === 0 || a === 180) return { width: w, height: h };
  if (a === 90 || a === 270) return { width: h, height: w };
  const r = -(a * (Math.PI / 180));
  const round15 = (v: number) => Number(v.toFixed(15));
  const [cos, sin] = [round15(Math.cos(r)), round15(Math.sin(r))];
  const matrix = [cos, sin, 0, round15(-Math.sin(r)), cos, 0];
  const transform = (x: number, y: number) => [
    matrix[0] * x + matrix[1] * y + matrix[2],
    matrix[3] * x + matrix[4] * y + matrix[5],
  ];
  [matrix[2], matrix[5]] = transform(-w / 2, -h / 2);
  matrix[2] += w / 2;
  matrix[5] += h / 2;
  const corners = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ].map(([x, y]) => transform(x, y));
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return {
    width: Math.ceil(Math.max(...xs)) - Math.floor(Math.min(...xs)),
    height: Math.ceil(Math.max(...ys)) - Math.floor(Math.min(...ys)),
  };
}

/**
 * The frame round the paper "Hitta pappret" found, all but its lower third:
 * the margin round the paper on three sides, and the bottom at two thirds of
 * the tight paper, so that the margin never reaches into the seller and buyer
 * block.
 */
export const paperFrame = (paper: Rect, tight: Rect): Rect => ({
  x: paper.x,
  y: paper.y,
  w: paper.w,
  h: tight.y + tight.h * UPPER_TWO_THIRDS.h - paper.y,
});

export type Size = { width: number; height: number };
/** px: what the API's resampling may smear and its size round off, more on a long photo, which it shrinks first. */
const spare = ({ width, height }: Size) =>
  Math.max(4, Math.max(width, height) / 2000);

/** The least the frame around the copy measures on a photo of `size`: what is sent of it keeps MIN_FRAME. */
export const minFrame = (size: Size) =>
  MIN_FRAME + (2 * spare(size)) / Math.min(size.width, size.height);

/** The corners of `r` on a photo turned `by` degrees more, in px from the photo's middle. */
const turnedCorners = (r: Rect, from: Size, by: number) => {
  const a = (by * Math.PI) / 180;
  return [
    [r.x, r.y],
    [r.x + r.w, r.y],
    [r.x + r.w, r.y + r.h],
    [r.x, r.y + r.h],
  ].map(([fx, fy]) => {
    const x = (fx - 0.5) * from.width;
    const y = (fy - 0.5) * from.height;
    return [
      x * Math.cos(a) - y * Math.sin(a),
      x * Math.sin(a) + y * Math.cos(a),
    ];
  });
};

/** What reaches from `left` to `right` and `top` to `bottom`, px from the middle, as fractions within the photo. */
const within = (
  [left, top, right, bottom]: number[],
  { width, height }: Size,
): Rect => {
  const x = clamp(left / width + 0.5, 0, 1);
  const y = clamp(top / height + 0.5, 0, 1);
  return {
    x,
    y,
    w: clamp(right / width + 0.5, 0, 1) - x,
    h: clamp(bottom / height + 0.5, 0, 1) - y,
  };
};

/** Around the turned `r`: left, top, right and bottom, px from the middle. */
const around = (r: Rect, from: Size, by: number) => {
  const corners = turnedCorners(r, from, by);
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

/**
 * A black box after the photo (`from` its size) is straightened `by` degrees more (`to` its size then): the upright
 * box round the turned one, so it covers all it did, and a little more. Null when it covers nothing of the photo:
 * it lay in the white corner beside it.
 */
export const straightenBox = (
  r: Rect,
  from: Size,
  to: Size,
  by: number,
): Rect | null => {
  const box = around(r, from, by);
  const px = spare(to);
  const near = within([box[0] - px, box[1] - px, box[2] + px, box[3] + px], to);
  return near.w > 0 && near.h > 0 ? near : null;
};

/**
 * The frame round the copy after the same: nothing of the photo it left out comes inside it. A side at the photo's
 * edge leaves nothing out and stays there; the others move in. Null when less than a frame is left.
 */
export const straightenFrame = (
  r: Rect,
  from: Size,
  to: Size,
  by: number,
): Rect | null => {
  const a = (by * Math.PI) / 180;
  const [sin, cos] = [Math.sin(a), Math.cos(a)];
  const px = spare(to);
  const [x, y] = [to.width / 2, to.height / 2];
  const box = around(r, from, by);
  const left = Math.max(-x, box[0] - px);
  const top = Math.max(-y, box[1] - px);
  const right = Math.min(x, box[2] + px);
  const bottom = Math.min(y, box[3] + px);
  // Where the old side's line is furthest in, along the new frame.
  const slopeX = Math.max(top * sin, bottom * sin);
  const slopeXMin = Math.min(top * sin, bottom * sin);
  const slopeY = Math.max(-left * sin, -right * sin);
  const slopeYMin = Math.min(-left * sin, -right * sin);
  const EDGE = 1e-6;
  const x0 = (r.x - 0.5) * from.width;
  const x1 = (r.x + r.w - 0.5) * from.width;
  const y0 = (r.y - 0.5) * from.height;
  const y1 = (r.y + r.h - 0.5) * from.height;
  const next = within(
    [
      r.x <= EDGE ? left : Math.max(left, (x0 - slopeXMin) / cos + px),
      r.y <= EDGE ? top : Math.max(top, (y0 - slopeYMin) / cos + px),
      r.x + r.w >= 1 - EDGE ? right : Math.min(right, (x1 - slopeX) / cos - px),
      r.y + r.h >= 1 - EDGE
        ? bottom
        : Math.min(bottom, (y1 - slopeY) / cos - px),
    ],
    to,
  );
  return Math.min(next.w, next.h) < MIN_FRAME ? null : next;
};

/** A masking rectangle as it was drawn: on the photo turned `rotation` and straightened `straighten` degrees. */
export type Placed = {
  rect: Rect;
  rotation: number;
  straighten: number;
  /** A frame put in the place of one that had none at this angle: it hides nothing until the handler has drawn it. */
  undrawn?: boolean;
};

/**
 * Where it is on the photo (`photo` its size, not turned) as it is turned now. Always counted from how it was drawn,
 * so it is the same whatever angles came between (#854). Null when it has no place there, or the size is not known.
 */
export const placedAt = (
  { rect, rotation, straighten }: Placed,
  photo: Size | null,
  now: { rotation: number; straighten: number },
  by: typeof straightenBox,
): Rect | null => {
  let there: Rect | null = rect;
  if (now.straighten !== straighten) {
    if (!photo) return null;
    const at = (angle: number) =>
      turnedSize(photo.width, photo.height, rotation + angle);
    there = by(
      rect,
      at(straighten),
      at(now.straighten),
      now.straighten - straighten,
    );
  }
  return there && rotateRect(there, (now.rotation - rotation) / 90);
};

/** "4,5°", "−2,0°": the straighten as the handler reads it. */
export const degrees = (value: number) =>
  `${value.toLocaleString("sv-SE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°`;

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** A framed part of the photo in the API's form: four decimals, and never past the edge after rounding. */
export const toApiRects = (rects: Rect[]): Rect[] =>
  rects.slice(0, MAX_RECTS).map((r) => {
    const x = round4(clamp(r.x, 0, 1));
    const y = round4(clamp(r.y, 0, 1));
    return {
      x,
      y,
      w: Math.min(round4(r.w), round4(1 - x)),
      h: Math.min(round4(r.h), round4(1 - y)),
    };
  });

/** The black boxes the masking step starts from: the saved ones, or none. */
export const initialRects = ({
  mask_rects,
  rotation,
  straighten,
}: Pick<InboxDocument, "mask_rects" | "rotation" | "straighten">): Placed[] =>
  (mask_rects ?? []).map((rect) => ({ rect, rotation, straighten }));

/**
 * The frame around the copy the masking step starts from: the saved one, the
 * API's for a handwritten certificate, the upper two thirds for a photo never
 * masked, or none for a copy made with black boxes only. A saved one is of the
 * photo at its saved angle, the others at the angle `shown`.
 */
export const initialFrame = (
  doc: Pick<
    InboxDocument,
    "copy_frame" | "frame_suggestion" | "mask_rects" | "rotation" | "straighten"
  >,
  shown = doc.straighten,
): Placed | null => {
  const { rotation, straighten } = doc;
  if (doc.copy_frame) return { rect: doc.copy_frame, rotation, straighten };
  if (doc.mask_rects) return null;
  const rect = doc.frame_suggestion ?? UPPER_TWO_THIRDS;
  return { rect, rotation, straighten: shown };
};

const up = (v: number) => Math.ceil(v * 1e4 - 1e-6) / 1e4;
const down = (v: number) => Math.floor(v * 1e4 + 1e-6) / 1e4;

/**
 * The frame as the API gets it: four decimals, rounded inwards, so the copy
 * never keeps a row or column the frame shown leaves out.
 */
export const toApiFrame = (r: Rect): Rect => {
  const x = clamp(up(r.x), 0, 1);
  const y = clamp(up(r.y), 0, 1);
  const w = Math.round((clamp(down(r.x + r.w), 0, 1) - x) * 1e4) / 1e4;
  const h = Math.round((clamp(down(r.y + r.h), 0, 1) - y) * 1e4) / 1e4;
  return { x, y, w, h };
};

/**
 * The black boxes as the API gets them, whatever was done since they were drawn: `spare` wider on every side and
 * rounded outwards, so that no turn, resampling or rounding brings out what they hide. `size` is that of the photo as
 * it is turned.
 */
export const toMaskRects = (rects: Rect[], size: Size): Rect[] =>
  rects.slice(0, MAX_RECTS).map((r) => {
    const [dx, dy] = [spare(size) / size.width, spare(size) / size.height];
    const x = clamp(down(r.x - dx), 0, 1);
    const y = clamp(down(r.y - dy), 0, 1);
    return {
      x,
      y,
      w: round4(clamp(up(r.x + r.w + dx), 0, 1) - x),
      h: round4(clamp(up(r.y + r.h + dy), 0, 1) - y),
    };
  });

/**
 * The frame as the API gets it, the same way inwards. A side at the photo's edge leaves nothing out and stays there.
 * Null when it is then less than the API takes.
 */
export const toMaskFrame = (r: Rect, size: Size): Rect | null => {
  const EDGE = 1e-6;
  const [dx, dy] = [spare(size) / size.width, spare(size) / size.height];
  const x = r.x <= EDGE ? 0 : r.x + dx;
  const y = r.y <= EDGE ? 0 : r.y + dy;
  const right = r.x + r.w;
  const bottom = r.y + r.h;
  const sent = toApiFrame({
    x,
    y,
    w: (right >= 1 - EDGE ? 1 : right - dx) - x,
    h: (bottom >= 1 - EDGE ? 1 : bottom - dy) - y,
  });
  return Math.min(sent.w, sent.h) < 0.1 ? null : sent;
};

/**
 * A frame over (almost) the whole photo leaves nothing out: it is no cover for
 * the seller and the buyer. Judged as the API gets it.
 */
export const crops = (frame: Rect | null): boolean => {
  if (!frame) return false;
  const sent = toApiFrame(frame);
  return sent.w * sent.h < 0.99;
};

/**
 * "Förstärk blyerts", in place on RGBA pixels: the green channel (the form is
 * printed in green, so the print fades and the pencil stays) as grey,
 * stretched so that the 1st and 99th percentiles become black and white.
 */
export function enhancePencil(px: Uint8ClampedArray): void {
  const hist = new Uint32Array(256);
  const n = px.length / 4;
  for (let i = 1; i < px.length; i += 4) hist[px[i]]++;
  const level = (share: number) => {
    let seen = 0;
    for (let v = 0; v < 256; v++) if ((seen += hist[v]) > n * share) return v;
    return 255;
  };
  const lo = level(0.01);
  const span = Math.max(1, level(0.99) - lo);
  for (let i = 0; i < px.length; i += 4) {
    const v = ((px[i + 1] - lo) * 255) / span; // the clamped array clamps and rounds
    px[i] = px[i + 1] = px[i + 2] = v;
  }
}
