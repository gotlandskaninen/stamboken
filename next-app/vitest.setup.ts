import { afterEach } from "vitest";
import { configure } from "@testing-library/react";

// findBy* and waitFor give up after 1 s by default, too short on a busy runner.
configure({ asyncUtilTimeout: 10_000 });

// jsdom lays nothing out and has no ResizeObserver
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// A dialog's history.back() (useBackStep) lands as a popstate later: let it, before the next test's dialog opens
afterEach(async () => {
  if (typeof window !== "undefined" && window.history.state?.backStep)
    await new Promise((resolve) => setTimeout(resolve, 20));
});
