import { toSvg } from "html-to-image";

// Marks what never goes into the picture or the description: the code of a
// certificate, a buyer's name and address. Open suggestions always count.
export const HIDE = '[data-tyck-till="dolj"], [role="listbox"]';
// Marks a list whose choice is a person or an address: hidden as a filled-in field.
const PRIVATE_CHOICE = '[data-tyck-till="ifyllt"]';
const HIDDEN_TEXT = "dolt";
const FILLED_TEXT = "ifyllt";
const MAX_SIDE = 2000;
const BACKGROUND = "#F4F1EA";
const NO_IMAGE =
  "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/** The dialog on top, if one is open: each MUI dialog is added last in body. */
export function openDialog(): HTMLElement | null {
  return (
    [...document.querySelectorAll<HTMLElement>(".MuiDialog-paper")].at(-1) ??
    null
  );
}

// What a tap may land on: the nearest of these around the element under the finger.
const PICKABLE =
  "button, a, input, textarea, select, label, li, tr, .facts > div, h1, h2, p, img, .card";

// A stat cell (a value with its .sb-stat-label) is one thing to point at.
const STAT_LABEL = ":scope > .sb-stat-label";

export function pickable(hit: Element): Element {
  const cell = [hit, hit.parentElement].find((n) =>
    n?.querySelector(STAT_LABEL),
  );
  return cell ?? hit.closest(PICKABLE) ?? hit;
}

function kindOf(el: Element): string {
  if (el.matches("button")) return "knappen";
  if (el.matches("a")) return "länken";
  if (el.matches("h1, h2")) return "rubriken";
  if (el.matches("input, textarea, select")) return "fältet";
  if (el.matches("li, tr, .facts > div")) return "raden";
  if (el.matches("img")) return "bilden";
  if (el.matches(".card")) return "rutan";
  return "texten";
}

const CONTROLS = "input, textarea, select";
const SCROLLER = ".MuiDialogContent-root";
const DATE_PARTS = ".MuiPickersSectionList-root";
// Fields that are not inputs. MUI's own select shows a choice.
const EDITABLE =
  '[contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="spinbutton"], [role="combobox"]:not(.MuiSelect-select)';
// The calendar button of a date field is named by the date chosen (MUI's aria-label).
const TYPED = `${EDITABLE}, ${DATE_PARTS}, .MuiInputAdornment-root`;

// Elements that render on their own line or in their own cell. The clone is
// detached, so innerText cannot tell, and textContent glues their text.
const BLOCKS = "div, p, li, td, th, dt, dd, h1, h2, h3, h4, h5, h6, tr, br";

// The text of an element without some of its parts, a space between blocks.
// A stat cell (value above, .sb-stat-label below) reads label first:
// "Besättningar: inga".
function textWithout(el: Element, selector: string): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll(selector).forEach((n) => n.remove());
  clone.querySelectorAll(BLOCKS).forEach((n) => {
    n.before(" ");
    n.after(" ");
  });
  const label = clone.querySelector(STAT_LABEL);
  if (!label) return clone.textContent ?? "";
  const name = (label.textContent ?? "").trim();
  label.remove();
  return `${name}: ${clone.textContent ?? ""}`;
}

// A field is named by its label, never by what is typed or chosen in it (an
// e-mail address, a code, the names in a list of handlers).
function fieldName(el: HTMLInputElement): string {
  const label = el.labels?.[0];
  return (
    el.getAttribute("aria-label") ||
    (label &&
      !label.closest(HIDE) &&
      textWithout(label, `${CONTROLS}, ${HIDE}`)) ||
    el.getAttribute("placeholder") ||
    ""
  );
}

export function describe(el: Element): string {
  if (el.closest(HIDE)) return "en dold uppgift";
  // A part of a field that is no input (MUI's date field): named by the field's label.
  const typed = !el.matches(CONTROLS) && el.closest(TYPED);
  const label =
    typed && typed.closest(".MuiFormControl-root")?.querySelector("label");
  let t = (
    typed
      ? label
        ? textWithout(label, HIDE)
        : ""
      : el.matches(CONTROLS)
        ? fieldName(el as HTMLInputElement)
        : el.getAttribute("aria-label") ||
          textWithout(el, `${HIDE}, ${CONTROLS}, ${TYPED}`) ||
          el.getAttribute("alt") ||
          ""
  )
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > 50) t = t.slice(0, 50) + "…";
  return (typed ? "fältet" : kindOf(el)) + (t ? ` ”${t}”` : "");
}

function fit(w: number, h: number): [number, number] {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  return [Math.round(w * k), Math.round(h * k)];
}

function jpeg(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve(null);
  draw(ctx);
  return new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.85));
}

// Inputs that show a choice or a label, not something typed.
const NOT_TYPED =
  "[type=checkbox], [type=radio], [type=button], [type=submit], [type=reset]";

/**
 * Hides in the copy what the sender has not agreed to show: a filled-in field
 * says only that it is filled in. Ticks and choices in lists stay. A field of
 * an unknown kind is hidden too. `fields` are the page's own inputs, textareas
 * and selects in the order of the copy's: the copy does not know what is chosen.
 */
export function hideFilledIn(copy: ParentNode, fields: Element[]) {
  copy.querySelectorAll(HIDE).forEach((n) => {
    n.textContent = HIDDEN_TEXT;
    n.removeAttribute("src"); // a photo: its box and its alt text stay
    n.removeAttribute("srcset");
  });
  copy.querySelectorAll(CONTROLS).forEach((n, i) => {
    const field = fields[i] as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement;
    if (n.localName === "select") {
      const at = (field as HTMLSelectElement).selectedIndex;
      const chosen = n.querySelectorAll("option")[at];
      if (chosen && field.value && n.closest(PRIVATE_CHOICE))
        chosen.textContent = FILLED_TEXT;
      chosen?.setAttribute("selected", "");
      n.replaceChildren(...(chosen ? [chosen] : []));
    } else if (n.matches(NOT_TYPED)) {
      n.toggleAttribute("checked", (field as HTMLInputElement).checked);
    } else if (!field.value && !(n.getAttribute("value") || n.textContent)) {
      return; // empty in the copy, and on the page when it is masked
    } else if (n.localName === "textarea") {
      n.textContent = FILLED_TEXT;
    } else {
      n.setAttribute("type", "text"); // a date or a number cannot hold the word
      n.setAttribute("value", FILLED_TEXT);
    }
  });
  // MUI's date field is a list of editable parts: the format (ÅÅÅÅ-MM-DD) until one has a value.
  copy.querySelectorAll(DATE_PARTS).forEach((n) => {
    if (n.querySelector("[aria-valuenow]")) n.textContent = FILLED_TEXT;
  });
  copy.querySelectorAll(EDITABLE).forEach((n) => {
    if (!n.closest(DATE_PARTS) && n.textContent?.trim())
      n.textContent = FILLED_TEXT;
  });
}

const FONT = "data-tyck-font";

/** Notes the size of every text: html-to-image makes it smaller in the copy. Gives back what removes the notes. */
function noteFonts(root: HTMLElement): () => void {
  const all = [root, ...root.querySelectorAll("*")];
  const sizes = all.map((el) => getComputedStyle(el).fontSize);
  all.forEach((el, i) => el.setAttribute(FONT, sizes[i]));
  return () => all.forEach((el) => el.removeAttribute(FONT));
}

/**
 * Undoes what the copy's inline styles do to the look: text of another size
 * breaks elsewhere, a width rounded down wraps the last button of a row that just
 * holds them, a placeholder gets the colour of typed text, and a progress bar with
 * a background or a border, even none, is drawn without its own look.
 */
function lookAsShown(copy: XMLDocument, fields: Element[]) {
  copy.querySelectorAll<HTMLElement>(`[${FONT}]`).forEach((n) => {
    n.style.fontSize = n.getAttribute(FONT)!;
    if (n.style.flexWrap === "wrap")
      n.style.minWidth = `calc(${n.style.width} + 0.1px)`;
  });
  copy.querySelectorAll<HTMLElement>("progress").forEach((n) => {
    for (const name of [...n.style])
      if (/^(background|border)/.test(name)) n.style.removeProperty(name);
  });
  copy.querySelectorAll<HTMLElement>(CONTROLS).forEach((n, i) => {
    if (!n.hasAttribute("placeholder")) return;
    const { color, opacity } = getComputedStyle(fields[i], "::placeholder");
    n.style.setProperty("--tyck-color", color);
    n.style.setProperty("--tyck-opacity", opacity);
  });
  const style = copy.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent =
    "::placeholder { color: var(--tyck-color); -webkit-text-fill-color: currentcolor; opacity: var(--tyck-opacity); }";
  copy.documentElement.append(style);
}

const PINNED = "data-tyck-pin";
const SCROLLED = "data-tyck-scroll";

/**
 * The copy is laid out unscrolled in a box of the page's size. Notes on what the
 * window shows elsewhere (stuck or scrolled) the CSS that puts its copy there.
 * Gives back what removes the notes.
 */
function pin(root: HTMLElement): () => void {
  const page = root.getBoundingClientRect();
  const noted: Element[] = [];
  root.querySelectorAll<HTMLElement>("*").forEach((el) => {
    const { position, zIndex, overflowX, overflowY } = getComputedStyle(el);
    let css = "";
    if (position === "fixed") {
      const r = el.getBoundingClientRect();
      css = `position:fixed;top:${r.top - page.top}px;left:${r.left - page.left}px;right:auto;bottom:auto;width:${r.width}px;height:${r.height}px;margin:0;transform:none;box-sizing:border-box;`;
    } else if (position === "sticky") {
      // How far it is stuck from its place in the flow: read with it unstuck.
      const stuck = el.getBoundingClientRect();
      const was = el.style.position;
      el.style.position = "static";
      const flow = el.getBoundingClientRect();
      el.style.position = was;
      css = `position:relative;top:${stuck.top - flow.top}px;left:${stuck.left - flow.left}px;right:auto;bottom:auto;`;
      // The scrolled rows beside it are moved by a transform, which paints them above it.
      if (zIndex === "auto") css += "z-index:1;";
    }
    if (css) el.setAttribute(PINNED, css);
    // A scroller is noted also at its top: the picture would draw its scrollbars.
    const scrolls = /auto|scroll/.test(`${overflowX} ${overflowY}`);
    if (scrolls || el.scrollTop || el.scrollLeft)
      el.setAttribute(SCROLLED, `${-el.scrollLeft}px,${-el.scrollTop}px`);
    if (css || el.hasAttribute(SCROLLED)) noted.push(el);
  });
  return () =>
    noted.forEach((el) => {
      el.removeAttribute(PINNED);
      el.removeAttribute(SCROLLED);
    });
}

function moveAsNoted(copy: ParentNode) {
  copy.querySelectorAll<HTMLElement>(`[${SCROLLED}]`).forEach((n) => {
    n.style.overflow = "hidden";
    const by = n.getAttribute(SCROLLED)!;
    if (by === "0px,0px") return; // a transform would change what paints on top
    for (const child of n.children)
      (child as HTMLElement).style.transform = `translate(${by})`;
  });
  // After the scrolling: a stuck or fixed part stays where the window has it.
  const moved = `[${SCROLLED}]:not([${SCROLLED}="0px,0px"])`;
  copy.querySelectorAll<HTMLElement>(`[${PINNED}]`).forEach((n) => {
    if (n.getAttribute(PINNED)!.startsWith("position:fixed")) {
      n.style.transform = "none";
      // The transform would place it from the scrolled content and clip it to the box.
      for (let box; (box = n.parentElement?.closest(moved)); ) box.after(n);
    }
    n.style.cssText += `;${n.getAttribute(PINNED)}`;
  });
}

/**
 * A region about 4:5 around `el`, so the preview stays readable on a phone, as
 * JPEG within MAX_SIDE. Null when the browser cannot draw the page. Everything
 * that differs from the page is done in the copy: the page only has the notes
 * for it while it is made.
 */
export function captureAround(
  el: Element,
  root: HTMLElement,
): Promise<Blob | null> {
  return capture(root, el);
}

type Part = { left: number; top: number; width: number; height: number };
type Zoomed = Part & { scrollX: number; scrollY: number };

/** The part of the window that a zoom with two fingers shows, and the page's scroll; null without a zoom. */
export function zoomedPart(): Zoomed | null {
  const v = window.visualViewport;
  if (!v || v.scale <= 1) return null;
  return {
    left: v.offsetLeft,
    top: v.offsetTop,
    width: v.width,
    height: v.height,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
  };
}

// At once, also on a page that scrolls smoothly.
const scrollPage = (left: number, top: number) =>
  window.scrollTo({ left, top, behavior: "instant" });

/**
 * What the window shows now, an open dialog and the page behind it, hidden and
 * encoded as in captureAround. Only `zoomed` of it, at its scroll, if given.
 */
export function captureView(
  zoomed: Zoomed | null = null,
): Promise<Blob | null> {
  return capture(document.body, null, zoomed);
}

/** The next copy of `img`, made by html-to-image, is an empty picture with its box. */
function copyBlank(img: HTMLImageElement) {
  img.cloneNode = () => {
    delete (img as Partial<HTMLImageElement>).cloneNode;
    const copy = img.cloneNode() as HTMLImageElement;
    copy.removeAttribute("srcset");
    copy.src = NO_IMAGE;
    return copy;
  };
}

async function capture(
  root: HTMLElement,
  el: Element | null,
  zoomed: Zoomed | null = null,
): Promise<Blob | null> {
  let unpin = () => {};
  let unnote = () => {};
  try {
    // Panning in the zoomed sheet may scroll the page: measured where it was, and
    // scrolled back before anything is painted.
    const { scrollX, scrollY } = window;
    const moved =
      zoomed && (zoomed.scrollX !== scrollX || zoomed.scrollY !== scrollY);
    if (moved) scrollPage(zoomed.scrollX, zoomed.scrollY);
    // Measured with the scroll that the copy gets, before the page can move.
    const pr = root.getBoundingClientRect();
    const er = el?.getBoundingClientRect();
    const view = el
      ? null
      : {
          left: 0,
          top: 0,
          width: document.documentElement.clientWidth,
          height: window.innerHeight,
        };
    // A page shorter than the window still has its dialog in the middle of it.
    const height = view ? Math.max(pr.height, view.height - pr.top) : pr.height;
    if (view) unpin = pin(root);
    if (moved) scrollPage(scrollX, scrollY);
    unnote = noteFonts(root);
    const fields: Element[] = [];
    const scrolled: number[] = [];
    const copyOf = (blankBroken: boolean) => {
      fields.length = scrolled.length = 0;
      return toSvg(root, {
        ...(height > pr.height && { height }),
        // A dialog's margin would push it out of the picture, and its limits are counted from the window.
        style: { margin: "0", maxHeight: "none", maxWidth: "none" },
        // A picture that cannot be fetched keeps its box.
        imagePlaceholder: NO_IMAGE,
        // next/image has one path for all its pictures: only the query tells them apart.
        includeQueryParams: true,
        // Called for each node in the order of the copy. What is hidden keeps its
        // empty box, so that the rest stays where `el` was measured.
        filter: (n: Node) => {
          if (n.parentElement?.closest(HIDE)) return false;
          if (!(n instanceof Element)) return true;
          // Next's scripts carry the page's data, a buyer's name too: never drawn, but in the copy.
          if (n.matches("[data-tyck-ui], [data-tyck-own], script"))
            return false;
          // Copied as a picture of what they show, not as an empty box.
          if (n.matches("canvas, video, iframe") && n.matches(HIDE))
            return false;
          if (blankBroken && n instanceof HTMLImageElement && !n.naturalWidth)
            copyBlank(n);
          if (n.matches(CONTROLS)) fields.push(n);
          if (n.matches(SCROLLER)) scrolled.push(n.scrollTop);
          return true;
        },
      });
    };
    const svg = await copyOf(false).catch((err) => {
      // An error page came in place of a picture: those that the page does not show
      // are copied as empty boxes. shortcut: one that it does show still stops the
      // picture, until html-to-image can be told what to do on an error.
      if (!(err instanceof Event)) throw err;
      return copyOf(true);
    });
    const copy = new DOMParser().parseFromString(
      decodeURIComponent(svg.slice(svg.indexOf(",") + 1)),
      "image/svg+xml",
    );
    if (copy.querySelector("parsererror")) throw new Error("parsererror");
    // Before the hiding, which may take fields out of the copy.
    lookAsShown(copy, fields);
    hideFilledIn(copy, fields);
    moveAsNoted(copy);
    // The copy is not scrolled: its content is moved there instead.
    copy.querySelectorAll<HTMLElement>(SCROLLER).forEach((n, i) => {
      if (view) return; // moved as noted
      n.style.overflow = "hidden";
      for (const child of n.children)
        (child as HTMLElement).style.transform =
          `translateY(${-scrolled[i]}px)`;
    });
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      new XMLSerializer().serializeToString(copy),
    )}`;
    await image.decode();

    // The part of the copy that the picture shows.
    const seen = zoomed ?? view;
    let part = seen && {
      ...seen,
      left: seen.left - pr.left,
      top: seen.top - pr.top,
    };
    if (!part) {
      const h = Math.min(
        window.innerHeight,
        Math.round(pr.width * 1.25),
        pr.height || Infinity,
      );
      const middle = er!.top - pr.top + er!.height / 2;
      part = {
        left: 0,
        top: Math.max(0, Math.min(middle - h / 2, pr.height - h)),
        width: pr.width,
        height: h,
      };
    }
    const { left, top } = part;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const [w, oh] = fit(part.width * ratio, part.height * ratio);
    const k = w / part.width;
    return await jpeg(w, oh, (ctx) => {
      ctx.fillStyle = BACKGROUND;
      ctx.fillRect(0, 0, w, oh);
      ctx.drawImage(image, 0 - left * k, 0 - top * k, pr.width * k, height * k);
    });
  } catch (err) {
    console.warn("Bildtagningen misslyckades", err);
    return null;
  } finally {
    unpin();
    unnote();
  }
}

/**
 * JPEG, 2000 px at most on the longest side. What the browser cannot draw
 * (HEIC in Chrome) goes unchanged; the API takes it.
 */
export async function shrink(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    // "from-image" applies the EXIF orientation; the JPEG has none.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }
  try {
    const [w, h] = fit(bitmap.width, bitmap.height);
    return (
      (await jpeg(w, h, (ctx) => ctx.drawImage(bitmap, 0, 0, w, h))) ?? file
    );
  } finally {
    bitmap.close();
  }
}
