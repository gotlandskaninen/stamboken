import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";

// Read when apiSlice is imported: with it demo goes to /api-test.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_API_TEST_URL = "/api-test";
});
vi.mock("next/navigation", () => ({
  usePathname: () => "/stamboken/provparning",
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

import { apiSlice } from "@/redux/api/apiSlice";
import { MODE_COOKIE, type Mode } from "@/lib/mode";
import { ModeProvider } from "@/lib/mode-context";
import { UserProvider } from "@/lib/user-context";
import { pickedFromIndividual } from "@/lib/provparning";
import { ProvparningClient } from "@/components/provparning/ProvparningClient";

const QUERY = "genebank=1&hona=G1-2101&hane=G1-2102&hane=G1-2103";
const animal = (number: string | null) => ({
  number,
  name: null,
  f: null,
  mk: null,
  pedigree: null,
});
const rabbit = (number: string, sex: string) =>
  pickedFromIndividual({ number, name: null, sex, herd: "G1", alive: true });

// The same rabbits in both environments, with different limits.
const LIMITS = {
  "/api/v2/testbreed": { good_max: 4, check_max: 6 },
  "/api-test/v2/testbreed": { good_max: 15, check_max: 100 },
};
const asked = vi.fn();

function open(mode: Mode) {
  const store = configureStore({
    reducer: {
      [apiSlice.reducerPath]: apiSlice.reducer,
      auth: () => ({ isAuthenticated: false }),
    },
    middleware: (getDefault) => getDefault().concat(apiSlice.middleware),
  });
  const page = () => (
    <Provider store={store}>
      <UserProvider user={{ is_owner: null } as never}>
        <ModeProvider mode={mode}>
          <ProvparningClient
            genebanks={[{ id: 1, name: "Gotlandskanin" }]}
            requestedQuery={QUERY}
            initialGenebankId={1}
            initialFemale={rabbit("G1-2101", "female")}
            initialMales={[
              rabbit("G1-2102", "male"),
              rabbit("G1-2103", "male"),
            ]}
          />
        </ModeProvider>
      </UserProvider>
    </Provider>
  );
  const { rerender } = render(page());
  // Next's router renders again after a replaceState; the mock does not.
  return () => rerender(page());
}

describe("Provparning after a switch of environment in another tab", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", `/stamboken/provparning?${QUERY}`);
    vi.stubGlobal(
      "fetch",
      vi.fn(async ({ url, body }: { url: string; body: string }) => {
        if (!(url in LIMITS)) return new Response("{}");
        const request = JSON.parse(body);
        asked(url, request);
        return new Response(
          JSON.stringify({
            genebank_id: 1,
            thresholds: LIMITS[url as keyof typeof LIMITS],
            female: animal("G1-2101"),
            results: request.males.map((m: { number: string }) => ({
              male: animal(m.number),
              offspring_f: 12.5,
              verdict: "good",
              relation: null,
              common_ancestors: [],
            })),
          }),
          { headers: { "content-type": "application/json" } },
        );
      }),
    );
    // fetchBaseQuery's timeout signal is rejected by undici's Request under jsdom (see apiSlice.test.ts).
    vi.stubGlobal(
      "Request",
      class {
        url: string;
        body: string;
        constructor(url: string, init: { body?: string }) {
          this.url = url;
          this.body = init.body ?? "";
        }
        clone() {
          return this;
        }
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    document.cookie = `${MODE_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    window.history.replaceState(null, "", "/");
  });

  it.each([
    ["prod", "demo", "/api/v2/testbreed", "bra upp till 4 %"],
    ["demo", "prod", "/api-test/v2/testbreed", "bra upp till 15 %"],
  ] as const)("a %s page does not ask %s", async (page, now, url, limits) => {
    document.cookie = `${MODE_COOKIE}=${page}; path=/`;
    const routed = open(page);
    expect(await screen.findByText(new RegExp(limits))).toBeDefined();
    const body = {
      genebank_id: 1,
      female: "G1-2101",
      males: [{ number: "G1-2102" }, { number: "G1-2103" }],
    };
    expect(asked.mock.calls).toEqual([[url, body]]); // the environment is not in the body

    document.cookie = `${MODE_COOKIE}=${now}; path=/`;
    fireEvent.click(screen.getAllByRole("button", { name: /Ta bort/ })[0]);
    routed();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Miljön har bytts. Ladda om sidan.",
    );
    expect(asked).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(new RegExp(limits))).toBeNull();
  });
});
