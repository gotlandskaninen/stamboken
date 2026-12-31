import { createContext } from "react";

/** #868: from 1100 px the open case is cut to the window, or full, with the list away. */
export const CaseView = createContext<{
  /** Shows the whole case; false where there is nothing to switch (under 1100 px, or full already). */
  open: () => boolean;
  /** Back from the whole case to the list beside it; false when the link should close the case instead. */
  back: () => boolean;
} | null>(null);

const FORM = "form, textarea"; // nobody writes in a box that is cut
const FADE = 32; // the height of the fade in inkorg.module.css

export const hasForm = (article: Element) => !!article.querySelector(FORM);

/** Whether `el` lies, wholly or in part, in what is cut from the case. */
export function isCutAway(el: Element) {
  const part = el.closest<HTMLElement>("[data-cuts]");
  const box = part ?? el.closest("[data-case-text]");
  if (!box) return false;
  const { top, bottom } = box.getBoundingClientRect();
  const at = el.getBoundingClientRect();
  return (
    at.bottom > bottom - (part?.dataset.cut === "true" ? FADE : 0) + 1 ||
    (part?.dataset.skipped === "true" && at.top < top + FADE - 1)
  );
}

/** Of several messages the latest is the one to read: the earlier are cut first, as far as its beginning. */
function skipEarlier(part: HTMLElement) {
  part.style.setProperty("--skip", "0px");
  const over = part.scrollHeight - part.clientHeight;
  const [first, last] = [part.firstElementChild, part.lastElementChild];
  const lead =
    first && last
      ? last.getBoundingClientRect().top - first.getBoundingClientRect().top
      : 0;
  const skip = over > 1 ? Math.min(over, lead) : 0;
  part.style.setProperty("--skip", `${skip}px`);
  part.dataset.skipped = String(skip > 0);
  return skip > 0;
}

/**
 * Why the cut case cannot stay cut: a form is open in it, or what must be seen (`data-keep`) or was just unfolded does
 * not fit. Marks what is cut (`data-cuts`) with `data-cut`, and the case with `data-whole` when nothing is, which
 * takes "Visa hela ärendet" away.
 */
export function fitCase(article: HTMLElement): "fit" | "form" | null {
  if (hasForm(article)) return "form";
  const cut = () =>
    Array.from(article.querySelectorAll<HTMLElement>("[data-cuts]")).filter(
      (part) => {
        const skipped = part.dataset.cuts === "latest" && skipEarlier(part);
        const over = part.scrollHeight > part.clientHeight + 1;
        // "all": not even a line of it shows
        part.dataset.cut =
          over && part.clientHeight < FADE ? "all" : String(over);
        return over || skipped;
      },
    ).length > 0;
  article.dataset.whole = "true"; // measured without the button
  if (cut()) {
    delete article.dataset.whole;
    cut(); // the button takes room too
  }
  if (article.scrollHeight > article.clientHeight + 1) return "fit";
  return Array.from(
    article.querySelectorAll(
      '[data-keep], [data-cuts][data-cut="true"] details[open]',
    ),
  ).some(isCutAway)
    ? "fit"
    : null;
}
