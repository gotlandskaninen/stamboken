import type { Page } from "@playwright/test";

/** NewVersion waits a minute before it reloads an untouched page (#693): here a moment. Before the page is opened. */
export const shortWait = (page: Page) =>
  page.addInitScript(() => {
    const original = window.setTimeout;
    window.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) =>
      original(fn, ms === 60_000 ? 300 : ms, ...rest)) as typeof setTimeout;
  });
