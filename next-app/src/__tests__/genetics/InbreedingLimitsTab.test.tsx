import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";

import { apiSlice } from "@/redux/api/apiSlice";
import { MODE_COOKIE, type Mode } from "@/lib/mode";
import { ModeProvider } from "@/lib/mode-context";
import InbreedingLimitsTab from "@/components/genetics/InbreedingLimitsTab";

type Limits = { good_max: number; check_max: number | null };

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type":
        status < 400 ? "application/json" : "application/problem+json",
    },
  });

// The server: what a GET answers, and what a PUT answers and was sent.
let stored: Limits;
let put: (body: Limits & { shown: Limits }) => Response;
const sent = vi.fn();
let litters: () => Response; // what the litters' mean answers
const mean = (body: object) => () =>
  answer(200, { year: 2025, mean: 4.6, litters: 210, uncounted: 0, ...body });

const makeStore = () =>
  configureStore({
    // baseQueryWithErrorHandling reads the login state on a 401
    reducer: {
      [apiSlice.reducerPath]: apiSlice.reducer,
      auth: () => ({ isAuthenticated: false }),
    },
    middleware: (getDefault) => getDefault().concat(apiSlice.middleware),
  });

function open(genebankId = 1, store = makeStore(), mode: Mode = "prod") {
  return render(
    <Provider store={store}>
      <ModeProvider mode={mode}>
        <InbreedingLimitsTab genebankId={genebankId} />
      </ModeProvider>
    </Provider>,
  );
}

const good = () => screen.findByLabelText<HTMLInputElement>(/Bra upp till/);
const check = () => screen.getByLabelText<HTMLInputElement>(/Utred närmare/);
const type = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });
const use = () => screen.findByRole("button", { name: "Använd som gräns" });
const save = () =>
  fireEvent.click(screen.getByRole("button", { name: "Spara" }));

describe("InbreedingLimitsTab", () => {
  beforeEach(() => {
    stored = { good_max: 4, check_max: 6 };
    litters = mean({});
    put = ({ good_max, check_max }) => answer(200, { good_max, check_max });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (request: Request) => {
        if (request.url.endsWith("/litter-inbreeding")) return litters();
        if (request.method !== "PUT") return answer(200, stored);
        const body = JSON.parse(await request.text());
        sent(request.url, body);
        return put(body);
      }),
    );
    // fetchBaseQuery's timeout signal is rejected by undici's Request under jsdom (see apiSlice.test.ts).
    vi.stubGlobal(
      "Request",
      class {
        url: string;
        method: string;
        body: string;
        constructor(url: string, init: { method?: string; body?: string }) {
          this.url = url;
          this.method = init.method ?? "GET";
          this.body = init.body ?? "";
        }
        clone() {
          return this;
        }
        async text() {
          return this.body;
        }
      },
    );
  });
  afterEach(() => {
    cleanup();
    document.cookie = `${MODE_COOKIE}=; max-age=0`;
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("shows an empty upper limit and saves it as none", async () => {
    stored = { good_max: 15, check_max: null };
    open(2);
    expect((await good()).value).toBe("15");
    expect(check().value).toBe("");
    type(await good(), "14,5");
    save();
    await screen.findByText(/Gränserna är sparade/);
    expect(sent).toHaveBeenCalledWith(
      expect.stringContaining("/v2/genetics/2/inbreeding-limits"),
      { good_max: 14.5, check_max: null, shown: stored },
    );
  });

  it("sends the limits it was opened with, and after a save the saved ones", async () => {
    open();
    type(await good(), "5");
    save();
    await screen.findByText(/Gränserna är sparade/);
    type(check(), "7");
    expect(screen.queryByText(/Gränserna är sparade/)).toBeNull();
    save();
    await screen.findByText(/Gränserna är sparade/);
    expect(sent.mock.calls.map(([, body]) => body)).toEqual([
      { good_max: 5, check_max: 6, shown: { good_max: 4, check_max: 6 } },
      { good_max: 5, check_max: 7, shown: { good_max: 5, check_max: 6 } },
    ]);
  });

  it("says why the server refused, and keeps what was typed", async () => {
    put = () =>
      answer(409, {
        detail:
          "Gränserna har ändrats sedan sidan öppnades. Ladda om sidan och försök igen.",
      });
    open();
    type(await good(), "5");
    save();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Ladda om sidan",
    );
    expect((await good()).value).toBe("5");
  });

  it("never sends text that is not a number: an unreadable upper limit is not 'none'", async () => {
    open();
    for (const text of ["sex", "-6", "6 %", "1e1"]) {
      type(await good(), "4");
      type(check(), text);
      save();
      expect(screen.getByText(/Skriv ett tal i procent/)).toBeDefined();
      expect(check().getAttribute("aria-invalid")).toBe("true");
    }
    type(check(), "6");
    type(await good(), "");
    save();
    expect(screen.getByText(/Skriv ett tal i procent/)).toBeDefined();
    expect(sent).not.toHaveBeenCalled();
  });

  it.each([
    ["prod", "demo"],
    ["demo", "prod"],
  ] as const)(
    "sends nothing from a %s page after a switch to %s in another tab",
    async (page, now) => {
      document.cookie = `${MODE_COOKIE}=${page}`;
      open(1, makeStore(), page);
      type(await good(), "5");
      document.cookie = `${MODE_COOKIE}=${now}`;
      save();
      expect((await screen.findByRole("alert")).textContent).toBe(
        "Miljön har bytts. Ladda om sidan.",
      );
      expect(sent).not.toHaveBeenCalled();
      expect((await good()).value).toBe("5");
    },
  );

  it("asks the server again each time it is opened", async () => {
    const store = makeStore();
    const { unmount } = open(1, store);
    await use();
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 10)); // the entry is dropped in a timer
    stored = { good_max: 5, check_max: null };
    litters = mean({ mean: 3.1 }); // a parent was corrected meanwhile
    open(1, store);
    expect((await good()).value).toBe("5");
    fireEvent.click(await use());
    expect((await good()).value).toBe("3,1");
  });

  it("shows the litters' mean, and the button only fills in the field", async () => {
    litters = mean({ uncounted: 3 });
    open();
    fireEvent.click(await use());
    expect(document.body.textContent).toContain(
      "Kullarna som föddes 2025 har i genomsnitt inavelsgraden 4,6\u00a0%. Det bygger på 210 kullar. 3 kullar där en förälder saknas räknas inte med.",
    );
    expect(screen.getByText(/inte en regel från föreningen/)).toBeDefined();
    expect((await good()).value).toBe("4,6");
    expect(check().value).toBe("6");
    expect(sent).not.toHaveBeenCalled();
    save();
    await screen.findByText(/Gränserna är sparade/);
    expect(sent.mock.calls[0][1]).toEqual({
      good_max: 4.6,
      check_max: 6,
      shown: { good_max: 4, check_max: 6 },
    });
    // the next click is about other values than the saved ones
    fireEvent.click(await use());
    expect(screen.queryByText(/Gränserna är sparade/)).toBeNull();
  });

  it("says that a mean above the upper limit was refused", async () => {
    litters = mean({ mean: 7.2 });
    put = () =>
      answer(400, {
        detail: "Utred närmare upp till kan inte vara lägre än Bra upp till.",
      });
    open();
    fireEvent.click(await use());
    save();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "kan inte vara lägre",
    );
    expect(screen.queryByText(/Gränserna är sparade/)).toBeNull();
    expect((await good()).value).toBe("7,2");
  });

  it("offers no button without a litter to count", async () => {
    litters = mean({ mean: null, litters: 0, uncounted: 1 });
    open();
    expect(
      await screen.findByText(
        "Det finns inga kullar från 2025 att räkna på. 1 kull där en förälder saknas räknas inte med.",
      ),
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Använd som gräns" }),
    ).toBeNull();
  });

  it("keeps the form when the mean cannot be read, and tries again", async () => {
    litters = () => answer(503, { detail: "Inte beräknat" });
    open();
    expect(
      await screen.findByText(/Kullarnas genomsnitt gick inte att hämta/),
    ).toBeDefined();
    type(await good(), "5");
    litters = mean({ mean: 4, litters: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(
      await screen.findByText(/4,0\s%\. Det bygger på 1 kull\./),
    ).toBeDefined();
    expect((await good()).value).toBe("5");
  });

  it("shows no form when the limits cannot be read", async () => {
    vi.stubGlobal("fetch", async () => answer(403, { detail: "Nej" }));
    open();
    expect(await screen.findByText(/inte behörighet/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Spara" })).toBeNull();
  });
});
