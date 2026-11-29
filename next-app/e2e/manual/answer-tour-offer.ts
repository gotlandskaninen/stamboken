import type { Page } from "@playwright/test";

// The first-login tour offer takes a row on the start page and pushes the page
// down; answered for every user, as a returning reader has it.
export function answerTourOffer(page: Page) {
  return page.addInitScript(() => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      return key.startsWith("sb-tour-answered-") ? "1" : get.call(this, key);
    };
  });
}
