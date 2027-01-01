"use client";

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import {
  degrees,
  enhancePencil,
  minFrame,
  moveRect,
  resizeRect,
  turnedSize,
} from "../image";
import type { InboxDocument, Rect } from "../lib";
import styles from "../inkorg.module.css";

// shortcut: originals (up to 40 MP) are drawn at most 2400 px a side, which
// keeps "Förstärk blyerts" fast; raise it if pencil detail is lost on big scans.
const MAX_SIDE = 2400;
const ZOOMS = [1, 1.5, 2, 3, 4, 6];
const MIN_ZOOM = ZOOMS[0];
const MAX_ZOOM = ZOOMS[ZOOMS.length - 1];
const CLICK_ZOOM = 2; // a click on the whole photo: larger cuts off most of a certificate's line
const CLICK_SLACK = 5; // px a press may slide and still be a click
const DOUBLE_CLICK = 400; // ms: the second click of a double-click does not undo the first
const PAN_STEP = 60; // px per arrow key
/** The next step from z, in (1) or out (-1): after a pinch, z can lie between two. */
const stepZoom = (z: number, dir: number) =>
  dir > 0
    ? (ZOOMS.find((s) => s > z) ?? MAX_ZOOM)
    : (ZOOMS.filter((s) => s < z).pop() ?? MIN_ZOOM);
/** A pinch's zoom, in whole per cent within the steps. */
const fitZoom = (z: number) =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));

type Anchor = { cx: number; cy: number; fx: number; fy: number };

/** Moves the photo's point (fx, fy), in fractions of the photo, under the screen point (cx, cy). */
function place(vp: HTMLElement, stage: HTMLElement, at: Anchor) {
  // The box has no scrollbars (overflow: hidden) but holds the photo's position as its scroll, cut back at the edges.
  const photo = stage.getBoundingClientRect();
  vp.scrollLeft += photo.left + at.fx * photo.width - at.cx;
  vp.scrollTop += photo.top + at.fy * photo.height - at.cy;
}
const STEP = 0.01;
const PINCH_PX = 100; // px of a trackpad's pinch (a wheel with ctrlKey) for e times the zoom
/** The page itself is pinched larger (not the browser's per cent): the pinch must be able to take it back (#853). */
const pageZoomed = () => (window.visualViewport?.scale ?? 1) > 1.01;
const WHEEL_STEP = 50; // px of wheel per zoom step: one notch of a mouse wheel, several flicks of a trackpad
const KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-STEP, 0],
  ArrowRight: [STEP, 0],
  ArrowUp: [0, -STEP],
  ArrowDown: [0, STEP],
};

export type MaskLayer = {
  rects: Rect[];
  /** An open frame around a part of the photo ("Skicka med en del av fotot") instead of black boxes. */
  frame?: boolean;
  /** The index of the rectangle that is the frame around the copy: the photo outside it is left out. */
  frameAt?: number;
  selected: number | null;
  onSelect: (i: number) => void;
  onChange: (i: number, r: Rect) => void;
  onRemove: (i: number) => void;
  /** The drag that began with this layer never was one: all as before it. */
  onUndo: () => void;
};

/** "Svart ruta 2 av 3", counting the black boxes only, not the frame around the copy. */
function boxLabel(i: number, { rects, frameAt }: MaskLayer) {
  const framed = frameAt === undefined ? 0 : 1;
  const after = frameAt !== undefined && i > frameAt ? 1 : 0;
  return `Svart ruta ${i + 1 - after} av ${rects.length - framed}`;
}

/**
 * The original, drawn on a canvas: turned by `rotation` and `straighten`
 * (frame F: the bounding box of the turned photo, white in the corners), with
 * zoom, pan, contrast and "Förstärk blyerts". Only the turn is saved (by the
 * caller); the rest is for reading. With `mask`, the masking rectangles lie
 * on top in fractions of the turned image.
 */
export function PhotoViewer({
  src,
  rotation,
  straighten = 0,
  onRotate,
  onStraighten,
  straightenLocked = false,
  onFindPaper,
  busy = false,
  mask,
  mark,
  onReady,
  note,
  onOpen,
  trips = 0,
}: {
  src: string;
  rotation: number;
  straighten?: number;
  onRotate?: (quarterTurns: number) => void;
  /** "Räta upp": the angle in degrees, -15 to 15. */
  onStraighten?: (degrees: number) => void;
  /** The angle cannot change. */
  straightenLocked?: boolean;
  /** "Hitta pappret", for the item's handler. */
  onFindPaper?: () => void;
  busy?: boolean;
  mask?: MaskLayer;
  /** #834: the row being worked on, and its field's corners in fractions of the turned image when they are known. */
  mark?: { field: string; corners?: [number, number][] } | null;
  /** The original is drawn (its size, not turned) or could not be fetched (null): a masking is confirmed on a drawn photo only. */
  onReady?: (photo: { width: number; height: number } | null) => void;
  /** Said between the controls and the photo (#726). */
  note?: React.ReactNode;
  /** The case pane's (#868): a click shows the whole case instead, where it says it did. */
  onOpen?: () => boolean;
  /** How many times the case has gone back from the whole of it: the photo is small again (#868). */
  trips?: number;
}) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // The one pointer that moves the photo: a mouse and a finger are both the first of their kind (isPrimary).
  const pan = useRef<{
    id: number;
    x: number;
    y: number;
    left: number;
    top: number;
    moved: boolean;
  } | null>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [trip, setTrip] = useState(trips);
  if (trip !== trips) {
    setTrip(trips);
    setZoom(MIN_ZOOM);
  }
  // A zoom's aim: a point on screen, and the photo's point under it as fractions of the photo.
  const anchor = useRef<Anchor | null>(null);
  const shown = useRef(MIN_ZOOM); // the zoom last laid out, for the wheel's and the pinch's listeners
  const spun = useRef(0); // wheel travel not yet a whole step
  const clicked = useRef(-DOUBLE_CLICK); // when the photo was last clicked
  const pinch = useRef<{
    spread: number;
    zoom: number;
    fx: number;
    fy: number;
  } | null>(null); // two fingers on the photo
  // What ends the drag of a masking rectangle: it follows one finger at a time
  const dragging = useRef<(() => void) | null>(null);
  const [contrast, setContrast] = useState(100);
  const [pencil, setPencil] = useState(false);

  /** Zooms about the screen point (cx, cy), or the middle of the box. */
  const zoomTo = (
    next: number | ((z: number) => number),
    cx?: number,
    cy?: number,
  ) => {
    const box = viewportRef.current?.getBoundingClientRect();
    const photo = stageRef.current?.getBoundingClientRect();
    if (!box || !photo?.width || !photo.height) return;
    const x = cx ?? box.left + box.width / 2;
    const y = cy ?? box.top + box.height / 2;
    anchor.current = {
      cx: x,
      cy: y,
      fx: (x - photo.left) / photo.width,
      fy: (y - photo.top) / photo.height,
    };
    setZoom(next);
  };
  const wheelTo = useEffectEvent(zoomTo);

  const ready = useEffectEvent(
    (photo: Parameters<NonNullable<typeof onReady>>[0]) => onReady?.(photo),
  );
  // One fetch per document: every fetch of an original is logged by the API.
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      setImage(img);
      ready({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      setFailed(true);
      ready(null);
    };
    img.src = src;
    // An answer that comes when another photo is shown is not that one's.
    return () => {
      img.onload = img.onerror = null;
    };
  }, [src]);

  // F's size, from the original's: the overlays are fractions of it.
  const size = useMemo(
    () =>
      image &&
      turnedSize(
        image.naturalWidth,
        image.naturalHeight,
        rotation + straighten,
      ),
    [image, rotation, straighten],
  );
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!image || !size || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const scale = Math.min(
      1,
      MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const w = Math.round(image.naturalWidth * scale);
    const h = Math.round(image.naturalHeight * scale);
    canvas.width = Math.round(size.width * scale);
    canvas.height = Math.round(size.height * scale);
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(((rotation + straighten) * Math.PI) / 180);
    ctx.drawImage(image, -w / 2, -h / 2, w, h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (pencil) {
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      enhancePencil(pixels.data);
      ctx.putImageData(pixels, 0, 0);
    }
  }, [image, size, rotation, straighten, pencil]);

  // The wheel zooms a step at a time. A wheel past the last step (down at 100 %, up at 600 %),
  // and a sideways swipe on the whole photo are the page's. A pinch on a trackpad comes as a wheel with ctrlKey: the
  // photo's, unless the page is pinched larger. Our own listener: React's onWheel is passive.
  const viewer = Boolean(onRotate);
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    // Presses in the photo until each ends anywhere: a masking rectangle or the photo is being dragged, and its
    // maths needs the photo still. Safari's wheel events say no button is down, and Delete can remove the rectangle.
    const held = new Set<number>();
    const press = (e: PointerEvent) => held.add(e.pointerId);
    const release = (e: PointerEvent) => held.delete(e.pointerId);
    let pinched = 0; // of a trackpad's pinch, not yet a whole per cent
    const onWheel = (e: WheelEvent) => {
      const mode = e.deltaMode; // first: Firefox turns lines into pixels once a delta is read
      if (e.ctrlKey) {
        if (pageZoomed()) return;
        e.preventDefault();
        if (held.size || e.buttons) return;
        // a mouse's notch with Ctrl is a step, not three
        const px = mode ? Math.sign(e.deltaY) * WHEEL_STEP : e.deltaY;
        pinched += Math.min(WHEEL_STEP, Math.max(-WHEEL_STEP, px));
        const factor = Math.exp(-pinched / PINCH_PX);
        const last = pinched > 0 ? MIN_ZOOM : MAX_ZOOM;
        if (shown.current === last) return void (pinched = 0);
        const next = fitZoom(shown.current * factor);
        if (next === shown.current) return;
        pinched = PINCH_PX * Math.log(next / (shown.current * factor)); // what the rounding took or gave
        return wheelTo((z) => fitZoom(z * factor), e.clientX, e.clientY);
      }
      if (held.size || e.buttons) return e.preventDefault();
      const stage = stageRef.current;
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const last = e.deltaY > 0 ? MIN_ZOOM : MAX_ZOOM;
      if (sideways && shown.current > MIN_ZOOM) {
        e.preventDefault();
        vp.scrollLeft += mode ? Math.sign(e.deltaX) * WHEEL_STEP : e.deltaX;
        return;
      }
      if (sideways || !stage || shown.current === last) return;
      e.preventDefault();
      // A line or a page (deltaMode 1, 2) is a notch.
      spun.current += mode ? Math.sign(e.deltaY) * WHEEL_STEP : e.deltaY;
      if (Math.abs(spun.current) < WHEEL_STEP) return;
      // One step per event: a mouse notch is one step whatever its size; a trackpad's flicks add up.
      const step = spun.current < 0 ? 1 : -1;
      spun.current %= WHEEL_STEP;
      wheelTo((z) => stepZoom(z, step), e.clientX, e.clientY);
    };
    // Two fingers zoom about the point between them and move the photo with them; one finger scrolls the page past the
    // whole photo (touch-action: pan-x pan-y). Touch events, not pointer events: the browser cancels a pointer it
    // scrolls with.
    const fingers = (e: TouchEvent) => {
      const [a, b] = Array.from(e.touches);
      return {
        spread: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        x: (a.clientX + b.clientX) / 2,
        y: (a.clientY + b.clientY) / 2,
      };
    };
    const onTouchStart = (e: TouchEvent) => {
      pinch.current = null;
      const stage = stageRef.current;
      // Both fingers on the photo (touches counts the whole screen's), and neither on a masking rectangle: its drag
      // measures the photo once, at the press.
      const onPhoto = Array.from(e.touches).every(
        (t) =>
          vp.contains(t.target as Node) &&
          !(t.target as Element).closest("button"),
      );
      if (e.touches.length > 1) pan.current = null; // two fingers neither drag nor click
      if (e.touches.length !== 2 || !onPhoto || !stage) return;
      if (pageZoomed()) return; // the page's, so that it can be zoomed out where the photo fills the screen
      const { spread, x, y } = fingers(e);
      const photo = stage.getBoundingClientRect();
      if (!spread || !photo.width || !photo.height) return;
      pinch.current = {
        spread,
        zoom: shown.current,
        fx: (x - photo.left) / photo.width,
        fy: (y - photo.top) / photo.height,
      };
    };
    const onTouchMove = (e: TouchEvent) => {
      const stage = stageRef.current;
      if (!pinch.current || e.touches.length !== 2 || !stage) return;
      // Not while a rectangle is dragged (a mouse, on a touch screen): its drag needs the photo's size still.
      if (dragging.current) return void (pinch.current = null);
      // The browser already scrolls with a finger that landed first: the move is its own. Not the whole pinch,
      // as Chrome also sends uncancelable moves while the photo still glides after a flick.
      if (!e.cancelable) return;
      e.preventDefault();
      const { spread, x, y } = fingers(e);
      const next = fitZoom(
        (pinch.current.zoom * spread) / pinch.current.spread,
      );
      // Laid out at once, so the photo is placed at the zoom it shows, however fast the fingers turn.
      if (next !== shown.current) flushSync(() => setZoom(next));
      place(vp, stage, {
        cx: x,
        cy: y,
        fx: pinch.current.fx,
        fy: pinch.current.fy,
      });
    };
    // Any finger lifting ends it: two left can include one that landed outside the photo.
    const onTouchEnd = () => {
      pinch.current = null;
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    vp.addEventListener("touchstart", onTouchStart, { passive: true });
    vp.addEventListener("touchmove", onTouchMove, { passive: false });
    vp.addEventListener("touchend", onTouchEnd);
    vp.addEventListener("touchcancel", onTouchEnd);
    vp.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      vp.removeEventListener("wheel", onWheel);
      vp.removeEventListener("touchstart", onTouchStart);
      vp.removeEventListener("touchmove", onTouchMove);
      vp.removeEventListener("touchend", onTouchEnd);
      vp.removeEventListener("touchcancel", onTouchEnd);
      vp.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, [viewer]);

  // After the stage is laid out at the new size: the same point of the photo back under the pointer.
  useLayoutEffect(() => {
    shown.current = zoom;
    const vp = viewportRef.current;
    const stage = stageRef.current;
    const at = anchor.current;
    anchor.current = null;
    if (vp && stage && at) place(vp, stage, at);
  }, [zoom]);

  // An enlarged photo moves to the next row's field, once, unless it shows already or is being moved.
  const field = mark?.field;
  const corners = mark?.corners;
  const aimed = useRef<{ field?: string; done: boolean }>({ done: true });
  const showMark = useEffectEvent(() => {
    const vp = viewportRef.current;
    const stage = stageRef.current;
    if (!vp || !stage || !corners || shown.current === MIN_ZOOM) return;
    if (pan.current || pinch.current) return;
    const box = vp.getBoundingClientRect();
    const photo = stage.getBoundingClientRect();
    const [x, y] = [0, 1].map((axis) => {
      const at = corners.map((corner) => corner[axis]);
      return { from: Math.min(...at), to: Math.max(...at) };
    });
    const left = photo.left + x.from * photo.width;
    const top = photo.top + y.from * photo.height;
    const w = (x.to - x.from) * photo.width;
    const h = (y.to - y.from) * photo.height;
    if (
      left >= box.left &&
      top >= box.top &&
      left + w <= box.right &&
      top + h <= box.bottom
    )
      return;
    // in the middle, or from its start when it is larger than the box
    place(vp, stage, {
      cx: box.left + Math.max(12, (box.width - w) / 2),
      cy: box.top + Math.max(12, (box.height - h) / 2),
      fx: x.from,
      fy: y.from,
    });
  });
  const known = Boolean(corners);
  useEffect(() => {
    if (aimed.current.field !== field) aimed.current = { field, done: false };
    if (!known || aimed.current.done) return;
    aimed.current.done = true;
    showMark();
  }, [field, known]);

  // One finger scrolls the page along an axis where the whole photo fits, also enlarged: there is nothing to move.
  // Two are the page's while it is pinched larger, on a masking rectangle too (--pinch).
  useEffect(() => {
    const vp = viewportRef.current;
    const stage = stageRef.current;
    if (!vp || !stage) return;
    const allow = () => {
      const pinch = pageZoomed() && "pinch-zoom";
      const fits = [
        stage.offsetWidth <= vp.clientWidth && "pan-x",
        stage.offsetHeight <= vp.clientHeight && "pan-y",
        pinch,
      ].filter(Boolean);
      vp.style.touchAction = fits.join(" ") || "none";
      vp.style.setProperty("--pinch", pinch || "none");
    };
    const seen = new ResizeObserver(allow);
    window.visualViewport?.addEventListener("resize", allow);
    seen.observe(vp);
    seen.observe(stage);
    return () => {
      seen.disconnect();
      window.visualViewport?.removeEventListener("resize", allow);
    };
  }, [viewer, failed]);

  // A drag moves the enlarged photo, by mouse, pen or one finger; a click enlarges the photo there, or shows all of it.
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const vp = viewportRef.current;
    if (e.button || !e.isPrimary || e.target !== canvasRef.current || !vp)
      return;
    if (dragging.current || pan.current) return; // a rectangle's drag needs the photo still
    vp.setPointerCapture(e.pointerId); // first: it throws when the pointer is gone already
    pan.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: vp.scrollLeft,
      top: vp.scrollTop,
      moved: false,
    };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const vp = viewportRef.current;
    if (!vp || pan.current?.id !== e.pointerId) return;
    const dx = e.clientX - pan.current.x;
    const dy = e.clientY - pan.current.y;
    if (Math.hypot(dx, dy) > CLICK_SLACK) pan.current.moved = true;
    if (!pan.current.moved) return;
    vp.scrollLeft = pan.current.left - dx;
    vp.scrollTop = pan.current.top - dy;
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pan.current?.id !== e.pointerId) return;
    const click = !pan.current.moved;
    pan.current = null;
    if (!click || e.timeStamp - clicked.current < DOUBLE_CLICK) return;
    clicked.current = e.timeStamp;
    if (zoom > MIN_ZOOM) zoomTo(MIN_ZOOM);
    else zoomTo(CLICK_ZOOM, e.clientX, e.clientY);
  };
  const onPanKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const vp = viewportRef.current;
    const d = KEYS[e.key];
    // A masking rectangle in the photo has its own arrow keys; past the whole photo they scroll the page.
    if (!vp || !d || e.target !== vp || zoom <= MIN_ZOOM) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return; // the browser's own, as Alt+Left
    e.preventDefault();
    vp.scrollLeft += Math.sign(d[0]) * PAN_STEP;
    vp.scrollTop += Math.sign(d[1]) * PAN_STEP;
  };

  // The frame around the copy keeps a tenth each way (the API refuses less); boxes the default minimum.
  const smallest = (i: number) =>
    size && i === mask?.frameAt ? minFrame(size) : undefined;

  const drag = (e: React.PointerEvent, i: number, kind: "move" | "resize") => {
    const stage = stageRef.current;
    if (!mask || !stage) return;
    e.preventDefault();
    e.stopPropagation();
    // A second finger, on this rectangle or another, or while the photo is moved: the rectangle would follow a photo
    // that is not still, and uncover what it hides.
    if (!e.isPrimary || dragging.current || pan.current) return;
    mask.onSelect(i);
    const { width, height } = stage.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY, rect: mask.rects[i] };
    const target = e.currentTarget as HTMLElement;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      return; // the pointer is gone already (NotFoundError): no drag
    }
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = (ev.clientX - start.x) / width;
      const dy = (ev.clientY - start.y) / height;
      mask.onChange(
        i,
        kind === "move"
          ? moveRect(start.rect, dx, dy)
          : resizeRect(start.rect, dx, dy, smallest(i)),
      );
    };
    const stop = () => {
      dragging.current = null;
      target.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", undo);
      window.removeEventListener("pointerdown", second, true);
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId === e.pointerId) stop();
    };
    // It was the first finger of a pinch, or the browser took it over: the rectangle is back where it was.
    const undo = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      stop();
      mask.onUndo();
    };
    const second = (ev: PointerEvent) => {
      if (ev.pointerType !== "touch" || e.pointerType !== "touch") return;
      stop();
      mask.onUndo();
    };
    dragging.current = stop;
    target.addEventListener("pointermove", move);
    // On the window: a rectangle removed mid-drag (Delete) no longer gets its finger's release.
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", undo);
    window.addEventListener("pointerdown", second, true);
  };

  const onRectKey = (e: React.KeyboardEvent, i: number) => {
    if (!mask) return;
    const d = KEYS[e.key];
    if (d) {
      e.preventDefault();
      const r = mask.rects[i];
      mask.onChange(
        i,
        e.shiftKey
          ? resizeRect(r, d[0], d[1], smallest(i))
          : moveRect(r, d[0], d[1]),
      );
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      dragging.current?.(); // the next rectangle takes its number: the drag must not go on with that one
      mask.onRemove(i);
    }
  };

  // A certificate or a bevis shows its buyer and seller: never in the picture Tyck till takes.
  const canvas = (
    <span data-tyck-till="dolj" style={{ display: "block" }}>
      <canvas
        ref={canvasRef}
        style={{ filter: `contrast(${contrast}%)` }}
        role="img"
        aria-label={
          onRotate
            ? image
              ? "Originalet"
              : "Fotot hämtas"
            : t(image ? "queueDetail.original" : "queueDetail.loading")
        }
      />
    </span>
  );

  if (!onRotate)
    return (
      <div className={styles.caseViewport}>
        {failed ? (
          <p role="status" className={styles.error}>
            {t("queueDetail.failed")}
          </p>
        ) : (
          <button
            type="button"
            className={styles.casePhoto}
            aria-label={t(
              zoom > MIN_ZOOM ? "queueDetail.zoomOut" : "queueDetail.zoomIn",
            )}
            aria-pressed={zoom > MIN_ZOOM}
            onClick={() => {
              if (!onOpen?.()) setZoom(zoom > MIN_ZOOM ? MIN_ZOOM : ZOOMS[1]);
            }}
          >
            {canvas}
          </button>
        )}
      </div>
    );

  return (
    <>
      <div className={styles.toolbar}>
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          onClick={() => onRotate(-1)}
        >
          ⟲ Vrid vänster
        </button>
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          onClick={() => onRotate(1)}
        >
          ⟳ Vrid höger
        </button>
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          aria-label="Zooma ut"
          disabled={zoom <= MIN_ZOOM}
          onClick={() => zoomTo((z) => stepZoom(z, -1))}
        >
          −
        </button>
        <output aria-live="polite">{Math.round(zoom * 100)} %</output>
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          aria-label="Zooma in"
          disabled={zoom >= MAX_ZOOM}
          onClick={() => zoomTo((z) => stepZoom(z, 1))}
        >
          +
        </button>
        {onStraighten && (
          <>
            <label>
              Räta upp
              <input
                type="range"
                min={-15}
                max={15}
                step={0.1}
                value={straighten}
                disabled={straightenLocked}
                aria-valuetext={`${degrees(straighten)} medurs`}
                onChange={(e) => onStraighten(Number(e.target.value))}
              />
              <output>{degrees(straighten)}</output>
            </label>
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              disabled={straightenLocked || straighten === 0}
              onClick={() => onStraighten(0)}
            >
              Nollställ
            </button>
          </>
        )}
        {onFindPaper && (
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            disabled={busy}
            onClick={onFindPaper}
          >
            Hitta pappret
          </button>
        )}
        <label>
          Kontrast
          <input
            type="range"
            className={styles.contrast}
            min={50}
            max={300}
            step={10}
            value={contrast}
            onChange={(e) => setContrast(Number(e.target.value))}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={pencil}
            onChange={(e) => setPencil(e.target.checked)}
          />
          Förstärk blyerts
        </label>
      </div>
      {note}
      {!failed && (
        <div className={styles.photoHint}>
          <span>
            {!image
              ? "Fotot hämtas."
              : zoom > MIN_ZOOM
                ? "Dra för att flytta fotot."
                : "Klicka på fotot där du vill förstora."}
          </span>
          {zoom > MIN_ZOOM && (
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              onClick={() => {
                zoomTo(MIN_ZOOM);
                viewportRef.current?.focus({ preventScroll: true }); // the button goes
              }}
            >
              Visa hela fotot
            </button>
          )}
        </div>
      )}
      <div
        ref={viewportRef}
        className={styles.viewport}
        data-zoomed={zoom > MIN_ZOOM}
        tabIndex={0}
        role="region"
        aria-label="Fotot. Piltangenterna flyttar bilden när den är inzoomad."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(e) => {
          if (pan.current?.id === e.pointerId) pan.current = null;
        }}
        onKeyDown={onPanKey}
      >
        {failed ? (
          <p className={styles.error}>Fotot kunde inte hämtas.</p>
        ) : (
          <div
            ref={stageRef}
            className={styles.stage}
            style={
              {
                "--zoom": zoom,
                "--ratio": size ? size.width / size.height : 1,
              } as React.CSSProperties
            }
          >
            {canvas}
            {image && mark && corners && (
              <svg
                aria-hidden
                className={styles.mark}
                data-field={mark.field}
                viewBox="0 0 1 1"
                preserveAspectRatio="none"
              >
                <polygon points={corners.join(" ")} />
                <polygon points={corners.join(" ")} />
              </svg>
            )}
            {image &&
              mask?.rects.map((r, i) => (
                <button
                  // The frame keeps its own key: when it is removed, focus does not land on a box Delete would take.
                  key={
                    i === mask.frameAt
                      ? "frame"
                      : i -
                        (mask.frameAt !== undefined && i > mask.frameAt ? 1 : 0)
                  }
                  type="button"
                  className={`${styles.rect} ${mask.frame ? styles.frame : ""} ${i === mask.frameAt ? styles.copyFrame : ""}`}
                  aria-pressed={mask.selected === i}
                  aria-label={`${mask.frame ? "Ramen runt utsnittet" : i === mask.frameAt ? "Ramen runt kopian" : boxLabel(i, mask)}. Piltangenterna flyttar, Skift och piltangenterna ändrar storleken, Delete tar bort.`}
                  style={{
                    left: `${r.x * 100}%`,
                    top: `${r.y * 100}%`,
                    width: `${r.w * 100}%`,
                    height: `${r.h * 100}%`,
                  }}
                  onFocus={() => mask.onSelect(i)}
                  onPointerDown={(e) => drag(e, i, "move")}
                  onKeyDown={(e) => onRectKey(e, i)}
                >
                  <span
                    className={styles.handle}
                    onPointerDown={(e) => drag(e, i, "resize")}
                  />
                </button>
              ))}
          </div>
        )}
      </div>
    </>
  );
}

export function CasePhotos({
  itemId,
  documents,
  onOpen,
  trips,
}: {
  itemId: number;
  documents: InboxDocument[];
  onOpen?: () => boolean;
  trips?: number;
}) {
  const mode = useMode();
  const { t } = useTranslation();
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, documents.length - 1);
  const photo = documents[index];
  if (!photo) return null;
  const apiBase =
    mode === "demo" && process.env.NEXT_PUBLIC_API_TEST_URL
      ? process.env.NEXT_PUBLIC_API_TEST_URL
      : "/api";

  return (
    <section
      className={styles.caseSection}
      aria-label={t("queueDetail.photos")}
    >
      <h3>{t("queueDetail.photos")}</h3>
      {photo.has_original === false ? (
        <p>{t("queueDetail.erased")}</p>
      ) : (
        <PhotoViewer
          key={photo.id}
          src={`${apiBase}/v2/inkorg/${itemId}/dokument/${photo.id}/original`}
          rotation={photo.rotation}
          straighten={photo.straighten}
          onOpen={onOpen}
          trips={trips}
        />
      )}
      <div className={styles.photoNav}>
        <span aria-live="polite">
          {t("queueDetail.photoCount", {
            index: index + 1,
            total: documents.length,
          })}
        </span>
        {photo.has_original !== false && (
          <span>{t("queueDetail.enlarge")}</span>
        )}
        {documents.length > 1 && (
          <div role="group" aria-label={t("queueDetail.selectPhoto")}>
            {documents.map((d, i) => (
              <button
                type="button"
                key={d.id}
                aria-current={i === index}
                aria-label={t("queueDetail.photo", { index: i + 1 })}
                onClick={() => setSelected(i)}
              >
                {i + 1}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
