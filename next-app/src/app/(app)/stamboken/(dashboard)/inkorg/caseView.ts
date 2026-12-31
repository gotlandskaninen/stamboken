import { createContext } from "react";

/** #868: from 1100 px the open case is cut to the window, or full, with the list away. */
export const CaseView = createContext<{
  /** Shows the whole case; false where there is nothing to switch (under 1100 px, or full already). */
  open: () => boolean;
  /** Back from the whole case to the list beside it; false when the link should close the case instead. */
  back: () => boolean;
} | null>(null);

const FORM = "form, textarea"; // nobody writes in a box that is cut

export const hasForm = (article: Element) => !!article.querySelector(FORM);

/**
 * Why the cut case cannot stay cut: a form is open in it, or what must be seen does not fit. Marks the case
 * `data-cut` when something of it is left out, which shows "Visa hela ärendet".
 */
export function fitCase(article: HTMLElement): "fit" | "form" | null {
  if (hasForm(article)) return "form";
  delete article.dataset.cut; // measured without the button
  const text = article.querySelector("[data-case-text]");
  if (text && text.scrollHeight > text.clientHeight + 1)
    article.dataset.cut = "true";
  if (article.scrollHeight > article.clientHeight + 1) return "fit";
  const out = Array.from(article.querySelectorAll("[data-keep]")).some(
    (keep) =>
      keep.getBoundingClientRect().bottom >
      (keep.closest("[data-case-text]") ?? article).getBoundingClientRect()
        .bottom +
        1,
  );
  return out ? "fit" : null;
}
