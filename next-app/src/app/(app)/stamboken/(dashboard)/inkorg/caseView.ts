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
  const end =
    box.getBoundingClientRect().bottom -
    (part?.dataset.cut === "true" ? FADE : 0);
  return el.getBoundingClientRect().bottom > end + 1;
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
        const over = part.scrollHeight > part.clientHeight + 1;
        part.dataset.cut = String(over);
        return over;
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
