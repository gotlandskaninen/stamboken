import "@testing-library/jest-dom/vitest";
import { noteUnload } from "@/hooks/useBackStep";
import "@/i18n";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

// The shared registration form in the report's wrapper.
vi.mock("@/app/(app)/stamboken/(dashboard)/arsrapport/rabbitActions", () => ({
  uploadPhoto: vi.fn(),
  registerRabbit: vi.fn(),
  findRabbit: vi.fn(async () => undefined),
  getFormSetup: vi.fn(async () => ({
    ok: true,
    data: { farger: ["viltgrå"], aktor: "code-12" },
  })),
  suggestNumber: vi.fn(async () => null),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inskick/ny/prepare", () => ({
  prepare: vi.fn(async (file: File) => file),
}));

import {
  AddRabbitDialog,
  PHOTO_FIRST,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/AddRabbit";
import { prepare } from "@/app/(app)/stamboken/(dashboard)/inskick/ny/prepare";
import { initialCertForm } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
import { individualItem } from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";
import type { IndividualSearch } from "@/components/herd/IndividualAutocomplete";
import {
  findRabbit,
  getFormSetup,
  registerRabbit,
  suggestNumber,
  uploadPhoto,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/rabbitActions";
import { ReportWatch } from "@/app/(app)/stamboken/(dashboard)/arsrapport/reportError";

const KEY = "arsrapport:kanin:prod:code-12:G9001:2025"; // the link's code 12: a draft is the actor's own
const upload = vi.mocked(uploadPhoto);
const register = vi.mocked(registerRabbit);
const find = vi.mocked(findRabbit);
const setup = vi.mocked(getFormSetup);
const suggest = vi.mocked(suggestNumber);
const prepared = vi.mocked(prepare);
const search = vi.fn<IndividualSearch>(async () => []);
vi.mock("@/redux/api/apiSlice", () => ({
  useFetchIndividualsQuery: () => ({ isFetching: false }),
}));

beforeEach(() => {
  localStorage.clear();
  // jsdom has no object URLs: the thumbnail's
  URL.createObjectURL = vi.fn(() => "blob:thumb");
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  cleanup();
  // a closed dialog's history.back() lands as a popstate later: not in the next test
  await new Promise((resolve) => setTimeout(resolve, 20));
  // reset, not clear: a failed test's unused ...Once answers must not reach the next one
  vi.resetAllMocks();
});

const input = (label: RegExp | string) => screen.getByLabelText(label);
const type = (label: RegExp | string, value: string) =>
  fireEvent.change(input(label), { target: { value } });
const photoFile = (name = "intyg.jpg") =>
  new File([new Uint8Array([0xff, 0xd8, 0xff])], name, {
    type: "image/jpeg",
  });
// Ta foto av intyget before a photo, Byt foto after one
const choosePhoto = (file = photoFile()) =>
  fireEvent.change(
    screen.queryByLabelText("Ta foto av intyget") ?? input("Byt foto"),
    { target: { files: [file] } },
  );
// the browser's Back: the event comes from outside React
const back = () =>
  act(() => {
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
// Spara is never greyed out: without an uploaded photo it saves nothing, says so at the photo field (`text`, or the
// upload's own error) and moves the focus there.
function sparaAsksForPhoto(text: string | null = PHOTO_FIRST) {
  const calls = register.mock.calls.length;
  const spara = screen.getByRole("button", { name: "Spara" });
  expect(spara).toBeEnabled();
  fireEvent.click(spara);
  expect(register).toHaveBeenCalledTimes(calls);
  const photo = input("Ta foto av intyget");
  expect(document.activeElement).toBe(photo);
  if (text) {
    expect(photo).toHaveAttribute("aria-invalid", "true");
    expect(
      document.getElementById(photo.getAttribute("aria-describedby")!),
    ).toHaveTextContent(text);
  }
}
const uploaded = (item_id: number) =>
  ({ ok: true, data: { item_id, document_id: item_id + 100 } }) as const;

function open(
  onClose = vi.fn(),
  env?: "demo" | "prod",
  initialNumber?: string,
) {
  render(
    <AddRabbitDialog
      herd="G9001"
      year={2025}
      env={env}
      initialNumber={initialNumber}
      search={search}
      onClose={onClose}
    />,
  );
  return onClose;
}
// close the open dialog and let its history.back() land before the next one opens
async function closeAll() {
  cleanup();
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
}
// open, and wait for the form's setup (colours, the actor, a saved draft)
async function opened(
  onClose = vi.fn(),
  env?: "demo" | "prod",
  initialNumber?: string,
) {
  open(onClose, env, initialNumber);
  await waitFor(() => expect(setup).toHaveBeenCalled());
  await act(async () => {});
  return onClose;
}
const pending = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

describe("the photo", () => {
  it("is taken with a large button, or chosen as a file, and shown as a thumbnail with Byt foto", async () => {
    upload
      .mockResolvedValueOnce(uploaded(7))
      .mockResolvedValueOnce(uploaded(8));
    await opened();
    const take = input("Ta foto av intyget");
    expect(take).toHaveAttribute("accept", "image/*");
    expect(take).toHaveAttribute("capture", "environment"); // the camera at once on a phone
    const file = input("Välj en fil");
    expect(file).toHaveAttribute("accept", "image/*,.heic,.pdf"); // a PDF too
    expect(file).not.toHaveAttribute("capture");
    expect(screen.queryByRole("img")).toBeNull();
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    const thumb = screen.getByRole("img", { name: "Fotot av intyget" });
    await waitFor(() => expect(thumb).toHaveAttribute("src", "blob:thumb"));
    expect(screen.queryByLabelText("Ta foto av intyget")).toBeNull();
    expect(input("Byt foto")).not.toHaveAttribute("capture"); // a phone offers the camera and the files
    choosePhoto(photoFile("andra.jpg"));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    await screen.findByText("Fotot är uppladdat.");
    await waitFor(() =>
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:thumb"),
    ); // the first photo's copy is freed
    const pdf = new File(["%PDF"], "intyg.pdf", { type: "application/pdf" });
    upload.mockResolvedValueOnce(uploaded(9));
    choosePhoto(pdf);
    await waitFor(() =>
      expect(screen.getByText("intyg.pdf")).toBeInTheDocument(),
    );
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("Spara on an untouched form asks for the photo at its field, and while it uploads asks to wait", async () => {
    const late = pending<Awaited<ReturnType<typeof uploadPhoto>>>();
    upload.mockReturnValueOnce(late.promise);
    await opened();
    sparaAsksForPhoto(PHOTO_FIRST);
    choosePhoto();
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    sparaAsksForPhoto("Fotot laddas upp. Spara när det är klart.");
    await act(async () => late.resolve(uploaded(7)));
    expect(screen.queryByText(PHOTO_FIRST)).toBeNull();
    expect(screen.queryByLabelText("Ta foto av intyget")).toBeNull(); // uploaded: its thumbnail now
  });

  it("a failed upload keeps what was typed, and Försök igen sends only the photo", async () => {
    upload
      .mockResolvedValueOnce({
        ok: false,
        problem: {
          status: 502,
          title: "Bad Gateway",
          detail: "Det gick inte att nå servern. Försök igen.",
        },
      })
      .mockResolvedValueOnce(uploaded(7));
    open();
    type(/^Namn/, "Kulla");
    expect(input(/^Individnummer på pappret/)).toHaveAttribute(
      "placeholder",
      "GXXXX-XXXX",
    );
    type(/^Individnummer på pappret/, "G9001-2511");
    choosePhoto();
    expect(
      await screen.findByText(/Det gick inte att nå servern/),
    ).toBeInTheDocument();
    sparaAsksForPhoto(null); // the upload's error is already there
    fireEvent.click(
      screen.getByRole("button", { name: "Ladda upp fotot igen" }),
    );
    expect(await screen.findByText("Fotot är uppladdat.")).toBeInTheDocument();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[1][2].get("file")).toBe(
      upload.mock.calls[0][2].get("file"),
    );
    expect(register).not.toHaveBeenCalled();
    expect(input(/^Namn/)).toHaveValue("Kulla");
    expect(input(/^Individnummer på pappret/)).toHaveValue("G9001-2511");
    expect(screen.getByRole("button", { name: "Spara" })).toBeEnabled();
  });

  it("the kits too many in the kullista are told at the first Spara, and marked with the next (#931)", async () => {
    const text = "1 unge i kullistan markeras som död …";
    upload.mockResolvedValueOnce(uploaded(7));
    register.mockResolvedValue({
      ok: false,
      problem: {
        status: 422,
        title: "roster_alive_exceeds_6w",
        detail: "Kullen har 5 levande i kullistan …",
        extensions: {
          mark_dead: { litter: 5, count: 1, alive: 4, rows: null, text },
        },
      },
    });
    await opened();
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    type(/^Individnummer på pappret/, "G9001-2511");
    type(/^Intygsnummer/, "P-2511");
    type(/^Födelsedatum/, "2025-05-10");
    type(/^Mor/, "G9001-2411");
    type(/^Far(?!-)/, "G9001-2412");
    fireEvent.click(screen.getByLabelText("Hona"));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    const told = await screen.findByText(text);
    expect(told.parentElement).toHaveTextContent(
      "Inget är sparat än. Stämmer det trycker du på Spara igen.",
    );
    expect(screen.queryByText(/^Kullen har 5 levande/)).toBeNull(); // once, in the box
    expect(register.mock.lastCall?.[2]).not.toHaveProperty("mark_dead");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Spara" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(register).toHaveBeenCalledTimes(2));
    expect(register.mock.lastCall?.[2]).toMatchObject({
      mark_dead: { litter: 5, count: 1, alive: 4 },
    });
  });

  it("the kits too many are seen before they are marked, also after the number's dialog (#931)", async () => {
    const text = "1 unge i kullistan markeras som död …";
    upload.mockResolvedValueOnce(uploaded(7));
    const conflict = {
      ok: false as const,
      problem: {
        status: 409,
        title: "number_conflict",
        detail: "Individnumret på pappersintyget stämmer inte.",
        extensions: {
          check_status: "conflict",
          stamboken_number: "G9001-2511",
          paper_number: "G9001-2521",
          conflicts: [
            { kind: "litter", paper: "2", stamboken: "1", holder: null },
          ],
          choices: ["use_stamboken_number", "paper_is_right"],
          actions: [],
        },
      },
    };
    const tooMany = {
      ok: false as const,
      problem: {
        status: 422,
        title: "roster_alive_exceeds_6w",
        detail: "Kullen har 5 levande i kullistan …",
        extensions: {
          mark_dead: { litter: 5, count: 1, alive: 4, rows: null, text },
        },
      },
    };
    register
      .mockResolvedValueOnce(conflict)
      .mockResolvedValueOnce(tooMany)
      .mockResolvedValue(conflict);
    await opened();
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    type(/^Individnummer på pappret/, "G9001-2521");
    type(/^Intygsnummer/, "P-2511");
    type(/^Födelsedatum/, "2025-05-10");
    type(/^Mor/, "G9001-2411");
    type(/^Far(?!-)/, "G9001-2412");
    fireEvent.click(screen.getByLabelText("Hona"));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    const accept = await screen.findByRole("button", {
      name: "Pappret rättas",
    });
    await waitFor(() => expect(accept).toBeEnabled());
    fireEvent.click(accept);
    await screen.findByText(text);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Pappret rättas" }),
      ).toBeNull(),
    ); // it lay over what was told
    expect(register).toHaveBeenCalledTimes(2);
    expect(register.mock.lastCall?.[2]).not.toHaveProperty("mark_dead");
    // another litter or count: told anew
    type(/^Mor/, "G9001-2413");
    expect(screen.queryByText(text)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(register).toHaveBeenCalledTimes(3));
    expect(register.mock.lastCall?.[2]).not.toHaveProperty("mark_dead");
  });

  it("a photo refused at Spara (purged after a day) is asked for again at the photo field", async () => {
    const gone = "Fotot kan inte användas längre. Ladda upp det igen.";
    upload.mockResolvedValueOnce(uploaded(7));
    register.mockResolvedValueOnce({
      ok: false,
      problem: {
        status: 409,
        title: "Konflikt",
        detail: gone,
        extensions: { field: "photo" },
      },
    });
    await opened();
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    type(/^Individnummer på pappret/, "G9001-2511");
    type(/^Intygsnummer/, "P-2511");
    type(/^Födelsedatum/, "2025-05-10");
    type(/^Mor/, "G9001-2411");
    type(/^Far(?!-)/, "G9001-2412");
    fireEvent.click(screen.getByLabelText("Hona"));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    expect(await screen.findByText(gone)).toBeInTheDocument();
    expect(screen.getAllByText(gone)).toHaveLength(1); // at the photo, not again under the form
    expect(screen.queryByText("Fotot är uppladdat.")).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(input("Ta foto av intyget")),
    );
    expect(
      screen.getByRole("button", { name: "Ladda upp fotot igen" }),
    ).toBeTruthy();
  });

  it("a refusal shows the server's words, the rate limit's too", async () => {
    const limit =
      "Du har laddat upp 60 foton den senaste timmen. Det är gränsen, ett skydd mot missbruk. Du kan fortsätta efter kl. 15.40. Det du skrivit är sparat.";
    upload.mockResolvedValueOnce({
      ok: false,
      problem: { status: 429, title: "För många foton", detail: limit },
    });
    open();
    choosePhoto();
    expect(await screen.findByText(limit, { exact: false })).toBeVisible();
  });

  it("hands the answers to the photo and to Spara to the page, which sees a closed round (#303)", async () => {
    const closed = {
      ok: false as const,
      problem: {
        status: 409,
        title: "Konflikt",
        detail: "Rundan är inte öppen.",
        extensions: { code: "rundan_stangd" },
      },
    };
    const seen: unknown[] = [];
    const watch = <T,>(answer: T) => (seen.push(answer), answer);
    upload.mockResolvedValueOnce(uploaded(7));
    register.mockResolvedValueOnce(closed);
    render(
      <ReportWatch.Provider value={watch}>
        <AddRabbitDialog
          herd="G9001"
          year={2025}
          search={search}
          onClose={vi.fn()}
        />
      </ReportWatch.Provider>,
    );
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    type(/^Individnummer på pappret/, "G9001-2511");
    type(/^Intygsnummer/, "P-2511");
    type(/^Födelsedatum/, "2025-05-10");
    type(/^Mor/, "G9001-2411");
    type(/^Far(?!-)/, "G9001-2412");
    fireEvent.click(screen.getByLabelText("Hona"));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(seen).toEqual([uploaded(7), closed]));
  });

  // Codex P1: a photo replaced while it is still being prepared is never sent, whichever finishes first
  it.each([
    ["the replaced one", ["a", "b"]],
    ["the new one", ["b", "a"]],
  ])(
    "only the last photo chosen is sent and registered, when %s is prepared first",
    async (_, order) => {
      const a = photoFile("a.jpg");
      const b = photoFile("b.jpg");
      const ready = { a: pending<File>(), b: pending<File>() };
      prepared.mockImplementation((file) =>
        file === a ? ready.a.promise : ready.b.promise,
      );
      upload.mockResolvedValueOnce(uploaded(8));
      register.mockResolvedValueOnce({
        ok: true,
        data: { id: 51, number: "G9001-2511", item_id: 8, listed: true },
      });
      const onClose = open();
      choosePhoto(a);
      choosePhoto(b);
      for (const which of order as ("a" | "b")[])
        await act(async () => ready[which].resolve(which === "a" ? a : b));
      expect(
        await screen.findByText("Fotot är uppladdat."),
      ).toBeInTheDocument();
      expect(upload).toHaveBeenCalledTimes(1);
      expect(upload.mock.calls[0][2].get("file")).toBe(b);
      type(/^Individnummer på pappret/, "G9001-2511");
      type(/^Intygsnummer/, "P-2511");
      type(/^Födelsedatum/, "2025-05-10");
      type(/^Mor/, "G9001-2411");
      type(/^Far(?!-)/, "G9001-2412");
      fireEvent.click(screen.getByLabelText("Hona"));
      fireEvent.click(screen.getByRole("button", { name: "Spara" }));
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(register.mock.calls[0][2]).toMatchObject({ item_id: 8 });
    },
  );
});

describe("Back", () => {
  it("closes at once when nothing is typed", () => {
    const onClose = open();
    back();
    expect(onClose).toHaveBeenCalledWith([]);
  });

  it("asks Spara som utkast eller släng? once something is typed, and the draft comes back", async () => {
    const onClose = await opened();
    type(/^Namn/, "Kulla");
    back();
    expect(
      screen.getByText("Spara som utkast eller släng?"),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Spara som utkast" }));
    expect(onClose).toHaveBeenCalledWith([]);
    await closeAll();
    await opened();
    expect(input(/^Namn/)).toHaveValue("Kulla");
  });

  it("Fortsätt fylla i returns to the form as it was, from Avbryt and from Back", async () => {
    upload.mockResolvedValueOnce(uploaded(7));
    const onClose = await opened();
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    type(/^Namn/, "Kulla");
    const push = vi.spyOn(window.history, "pushState");
    // from Avbryt: the history entry is still the dialog's
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt fylla i" }));
    expect(input(/^Namn/)).toHaveValue("Kulla");
    expect(screen.getByText("Fotot är uppladdat.")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    // from Back: the browser took the entry, so it is put back, and Back asks again
    back();
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt fylla i" }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(input(/^Namn/)).toHaveValue("Kulla");
    back();
    expect(
      screen.getByText("Spara som utkast eller släng?"),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBeNull(); // nothing kept by continuing
    push.mockRestore();
  });

  it("Släng forgets what was typed", async () => {
    await opened();
    type(/^Namn/, "Kulla");
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    fireEvent.click(screen.getByRole("button", { name: "Släng" }));
    expect(localStorage.getItem(KEY)).toBeNull();
    await closeAll();
    await opened();
    expect(input(/^Namn/)).toHaveValue("");
  });
});

// Finding 5: a shared computer keeps nothing unless asked, and only the actor's own, for a week, without the photo.
describe("the draft in the browser", () => {
  it("is not kept while typing, nor after a failed upload", async () => {
    upload.mockResolvedValueOnce({
      ok: false,
      problem: { status: 502, title: "Bad Gateway", detail: "Nere." },
    });
    await opened();
    type(/^Namn/, "Kulla");
    choosePhoto();
    await screen.findByText(/Nere\./);
    expect(input(/^Namn/)).toHaveValue("Kulla"); // kept in memory for Försök igen
    expect(localStorage.length).toBe(0);
  });

  it("warns before the tab is left while an uploaded photo is unsent, and says so in the close question", async () => {
    const sent = pending<Awaited<ReturnType<typeof uploadPhoto>>>();
    upload.mockReturnValueOnce(sent.promise);
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    // the warning's own listeners: useBackStep's only notes that the page is leaving
    const unloads = (spy: typeof add) =>
      spy.mock.calls.filter(
        ([type, listener]) =>
          type === "beforeunload" && listener !== noteUnload,
      ).length;
    await opened();
    expect(unloads(add)).toBe(0); // no photo yet
    choosePhoto();
    await waitFor(() => expect(upload).toHaveBeenCalled());
    await act(async () => sent.resolve(uploaded(7))); // runs the effects too
    expect(unloads(add)).toBe(1);
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(
      screen.getByText(
        "Fotot är inte inskickat. Utkastet sparar inte fotot, så du väljer det igen.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Släng" }));
    cleanup();
    expect(unloads(remove)).toBeGreaterThanOrEqual(1);
    add.mockRestore();
    remove.mockRestore();
  });

  it("is kept on Spara som utkast without the photo, and asks for the photo again", async () => {
    upload.mockResolvedValueOnce(uploaded(7));
    await opened(vi.fn(), undefined, "G9001-2511");
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    type(/^Namn/, "Kulla");
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    fireEvent.click(screen.getByRole("button", { name: "Spara som utkast" }));
    const stored = localStorage.getItem(`${KEY}#G9001-2511`)!;
    expect(stored).toContain("Kulla");
    expect(stored).not.toMatch(/item_id|photo|"7"/);
    await closeAll();
    await opened(vi.fn(), undefined, "G9001-2511");
    expect(input(/^Namn/)).toHaveValue("Kulla");
    expect(
      screen.getByText(
        "Utkastet är tillbaka. Ladda upp fotot av intyget igen.",
      ),
    ).toBeInTheDocument();
    sparaAsksForPhoto();
  });

  it("restores the first rabbit's draft after saving a second rabbit's draft", async () => {
    for (const [number, name] of [
      ["G9001-2511", "Kanel"],
      ["G9001-2512", "Kardemumma"],
    ]) {
      await opened(vi.fn(), undefined, number);
      type(/^Namn/, name);
      fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
      fireEvent.click(screen.getByRole("button", { name: "Spara som utkast" }));
      await closeAll();
    }
    await opened(vi.fn(), undefined, "G9001-2511");
    expect(input(/^Namn/)).toHaveValue("Kanel");
  });

  it("a draft from before the colour fields can still be saved (#729)", async () => {
    const form = {
      ...initialCertForm(null),
      paper_number: "G9001-2511",
      paper_certificate: "P-2511",
      birth_date: "2025-05-10",
      mother: "G9001-2411",
      father: "G9001-2412",
      sex: "female",
    };
    const { eye_color, claw_color, belly_color, ...older } = form;
    void [eye_color, claw_color, belly_color];
    localStorage.setItem(
      KEY,
      JSON.stringify({
        saved_at: Date.now(),
        drafts: [{ id: 1, form: older, where: null }],
      }),
    );
    upload.mockResolvedValue(uploaded(7));
    register.mockResolvedValue({
      ok: false,
      problem: { status: 400, title: "Fel", detail: "Nej" },
    });
    await opened();
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    fireEvent.change(screen.getByLabelText("Ögonfärg"), {
      target: { value: "Brun" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await screen.findByText(/Nej/);
    expect(JSON.stringify(register.mock.calls[0])).toContain(
      '"eye_color":"Brun"',
    );
  });

  it("moves a matching older draft once and discards it under its own number", async () => {
    const saved_at = Date.now() - 86400000;
    localStorage.setItem(
      KEY,
      JSON.stringify({
        saved_at,
        drafts: [
          {
            id: 1,
            form: {
              ...initialCertForm(null),
              paper_number: "g9001-2511",
              name: "Kanel",
            },
            where: null,
          },
        ],
      }),
    );
    await opened(vi.fn(), undefined, "G9001-2512");
    expect(input(/^Namn/)).toHaveValue("");
    await closeAll();
    await opened(vi.fn(), undefined, "G9001-2511");
    expect(input(/^Namn/)).toHaveValue("Kanel");
    expect(localStorage.getItem(KEY)).toBeNull();
    const numberedKey = `${KEY}#G9001-2511`;
    expect(JSON.parse(localStorage.getItem(numberedKey)!)).toMatchObject({
      saved_at,
    });
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    fireEvent.click(screen.getByRole("button", { name: "Släng" }));
    expect(localStorage.getItem(numberedKey)).toBeNull();
  });

  it("is another actor's own: a different code or account does not get it", async () => {
    await opened();
    type(/^Namn/, "Kulla");
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    fireEvent.click(screen.getByRole("button", { name: "Spara som utkast" }));
    await closeAll();
    setup.mockImplementation(async () => ({
      ok: true,
      data: { farger: [], fargval: [], aktor: "code-13" },
    }));
    await opened();
    expect(input(/^Namn/)).toHaveValue("");
    expect(localStorage.getItem(KEY)).not.toBeNull(); // still there for code 12
  });

  // Codex P2: the demo copies production's accounts and codes, so the same actor is in both
  it("is the environment's own: the demo's draft is not production's", async () => {
    await opened(vi.fn(), "demo");
    type(/^Namn/, "Kulla");
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    fireEvent.click(screen.getByRole("button", { name: "Spara som utkast" }));
    expect(localStorage.getItem(KEY)).toBeNull();
    await closeAll();
    await opened(vi.fn(), "prod"); // the same code 12, logged in to production
    expect(input(/^Namn/)).toHaveValue("");
    await closeAll();
    await opened(); // the link, which is production's
    expect(input(/^Namn/)).toHaveValue("");
    await closeAll();
    await opened(vi.fn(), "demo");
    expect(input(/^Namn/)).toHaveValue("Kulla");
  });

  it("is gone after seven days", async () => {
    const old = Date.now() - 8 * 24 * 3600 * 1000;
    localStorage.setItem(
      KEY,
      JSON.stringify({
        saved_at: old,
        drafts: [{ id: 1, form: { name: "Kulla" }, where: null }],
      }),
    );
    await opened();
    expect(input(/^Namn/)).toHaveValue("");
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe("the lookups", () => {
  it.each([
    [/^Mor\b/, "Kanel", "G9001-2411", "female"],
    [/^Far\b/, "Peppar", "G9001-2412", "male"],
  ] as const)(
    "%s searches the report by sex and accepts a typed number",
    async (label, name, number, sex) => {
      search.mockResolvedValueOnce([
        individualItem({
          herd: "",
          status: "",
          birth_date: null,
          number,
          name,
          sex,
        }),
      ]);
      await opened();
      const field = screen.getByRole("combobox", { name: label });
      fireEvent.change(field, { target: { value: "G9001" } });
      const option = await screen.findByRole("option", {
        name: (accessible: string) => accessible.includes(name),
      });
      expect(search).toHaveBeenCalledWith("G9001", sex);
      fireEvent.click(option);
      expect(field).toHaveValue(number);
      fireEvent.change(field, { target: { value: "G9001-2499" } });
      fireEvent.blur(field);
      expect(field).toHaveValue("G9001-2499");
      await waitFor(() =>
        expect(find).toHaveBeenCalledWith(
          "G9001",
          2025,
          "G9001-2499",
          undefined,
        ),
      );
    },
  );

  it("says Finns inte i Stamboken only when the rabbit does not exist", async () => {
    find.mockImplementation(async () => undefined); // a 401 or 403: nothing to say
    open();
    type(/^Mor/, "G9001-2411");
    await waitFor(() =>
      expect(find).toHaveBeenCalledWith("G9001", 2025, "G9001-2411", undefined),
    );
    await act(async () => {}); // the answer is in
    expect(screen.queryByText("Finns inte i Stamboken.")).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Lägg till modern från hennes intyg nu",
      }),
    ).toBeNull();
  });

  it("Spara without a Kön says so at the choices, and the server's field error lands there too", async () => {
    upload.mockResolvedValueOnce(uploaded(7));
    register.mockResolvedValueOnce({
      ok: false,
      problem: {
        status: 422,
        title: "Kön saknas",
        detail: "Kön måste anges.",
        extensions: { field: "sex" },
      },
    });
    await opened();
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    type(/^Individnummer på pappret/, "G9001-2511");
    type(/^Intygsnummer/, "P-2511");
    type(/^Födelsedatum/, "2025-05-10");
    type(/^Mor/, "G9001-2411");
    type(/^Far(?!-)/, "G9001-2412");
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    const group = screen.getByRole("group", { name: "Kön" });
    expect(within(group).getByText("Välj hona eller hane.")).toBeTruthy();
    expect(register).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Hane"));
    expect(screen.queryByText("Välj hona eller hane.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    expect(await within(group).findByText("Kön måste anges.")).toBeTruthy();
  });

  it("a draft that holds the old unknown sex comes back with none chosen", async () => {
    await opened();
    type(/^Namn/, "Kulla");
    fireEvent.click(screen.getByLabelText("Hane"));
    back();
    fireEvent.click(screen.getByRole("button", { name: "Spara som utkast" }));
    await closeAll();
    const key = Object.keys(localStorage).find((k) =>
      k.startsWith("arsrapport:kanin:"),
    )!;
    localStorage.setItem(
      key,
      localStorage.getItem(key)!.replace('"sex":"male"', '"sex":"unknown"'),
    );
    await opened();
    expect(input(/^Namn/)).toHaveValue("Kulla");
    expect(screen.getByLabelText("Hane")).not.toBeChecked();
    expect(screen.getByLabelText("Hona")).not.toBeChecked();
  });

  it("has the paper's colour note directly under Färg", async () => {
    await open();
    const note = input("Färganteckning");
    const after = (a: Element, b: Element) =>
      !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(input("Färg"), note)).toBe(true);
    expect(after(note, input("Ögonfärg"))).toBe(true);
  });

  it("is the member's variant: larger fields, and Kön as choices", async () => {
    open();
    const form = input(/^Namn/).closest("form")!;
    expect(form.className).toContain("memberFields");
    const sex = screen.getByRole("group", { name: "Kön" });
    const radios = Array.from(
      sex.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    );
    expect(radios.map((r) => r.closest("label")?.textContent)).toEqual([
      "Hona",
      "Hane",
    ]);
    expect(radios.some((r) => r.checked)).toBe(false); // none chosen at the start
    expect(screen.queryByRole("combobox", { name: "Kön" })).toBeNull();
    fireEvent.click(screen.getByLabelText("Hane"));
    expect(screen.getByLabelText("Hane")).toBeChecked();
    // the paper's number first, the certificate's second, as in the queue
    const labels = Array.from(form.querySelectorAll("label")).map(
      (l) => l.textContent,
    );
    expect(
      labels.findIndex((l) => l?.startsWith("Individnummer på pappret")),
    ).toBeLessThan(labels.findIndex((l) => l?.startsWith("Intygsnummer")));
  });

  it("asks Var är kaninen nu? with the rabbit row's words, in its order", async () => {
    open();
    const group = screen.getByRole("group", { name: "Var är kaninen nu?" });
    const radios = Array.from(
      group.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    );
    expect(radios.map((r) => r.closest("label")?.textContent)).toEqual([
      "Finns kvar",
      "Död",
      "Såld",
    ]);
    fireEvent.click(screen.getByLabelText("Död"));
    expect(screen.getByLabelText("Död")).toBeChecked();
  });

  it("says an empty count alive at 6 weeks counts them all, for a new litter", async () => {
    open();
    expect(
      screen.getByText(
        "Står det inte på intyget, lämna tomt. Då räknas alla som levande tills du bekräftar antalet.",
      ),
    ).toBeInTheDocument();
    expect(input(/^Levande i kullen/)).not.toBeRequired();
  });

  it("the mother's litters fill in the date, the father and the counts", async () => {
    find.mockImplementation(async (_h, _y, number) =>
      number === "G9001-2411"
        ? {
            name: "Mor",
            color: null,
            mother: null,
            father: null,
            litters: [
              {
                id: 5,
                birth_date: "2025-05-10",
                father: "G9001-2412",
                litter_size: 5,
                litter_size6w: 4,
              },
            ],
          }
        : undefined,
    );
    open();
    type(/^Mor/, "G9001-2411");
    fireEvent.mouseDown(await screen.findByRole("combobox", { name: "Kull" }));
    fireEvent.click(
      screen.getByRole("option", {
        name: "Född 2025-05-10, far G9001-2412, 5 födda",
      }),
    );
    expect(input(/^Födelsedatum/)).toHaveValue("2025-05-10");
    expect(input(/^Far(?!-)/)).toHaveValue("G9001-2412");
    expect(input(/^Antal födda/)).toHaveValue(5);
    expect(input(/^Levande i kullen/)).toHaveValue(4);
    // Annan kull: the chosen litter's values go, so another one can be typed
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Kull" }));
    fireEvent.click(screen.getByRole("option", { name: "Annan kull" }));
    expect(input(/^Födelsedatum/)).toHaveValue("");
    expect(input(/^Far(?!-)/)).toHaveValue("");
    expect(input(/^Antal födda/)).toHaveValue(null);
    expect(input(/^Levande i kullen/)).toHaveValue(null);
    expect(input(/^Mor/)).toHaveValue("G9001-2411");
  });

  const withLitter = (litter: Record<string, unknown>) =>
    find.mockImplementation(async (_h, _y, number) =>
      number === "G9001-2411"
        ? {
            name: "Mor",
            color: null,
            mother: null,
            father: null,
            litters: [
              {
                id: 5,
                birth_date: "2025-05-10",
                father: "G9001-2412",
                litter_size: 5,
                litter_size6w: 5,
                ...litter,
              },
            ],
          }
        : undefined,
    );
  const pickTheLitter = async () => {
    fireEvent.mouseDown(await screen.findByRole("combobox", { name: "Kull" }));
    fireEvent.click(screen.getByRole("option", { name: /^Född 2025-05-10/ }));
  };

  it.each([
    ["litter_size", "kullen är full"],
    ["ceiling", "kullen är full"],
    ["no_litter_number", "saknar kullnummer"],
  ])(
    "disables a litter closed by %s and names the reason",
    async (reason, label) => {
      withLitter({ registration_closed: reason });
      open();
      type(/^Mor/, "G9001-2411");
      type(/^Far(?!-)/, "G9001-2412");
      type(/^Födelsedatum/, "2025-05-10");
      fireEvent.mouseDown(
        await screen.findByRole("combobox", { name: "Kull" }),
      );
      expect(
        screen.getByRole("option", {
          name: `Född 2025-05-10, far G9001-2412, 5 födda (${label})`,
          selected: false,
        }),
      ).toHaveAttribute("aria-disabled", "true");
    },
  );

  it("Kull follows Mor and comes before everything it fills in (#536)", async () => {
    withLitter({});
    open();
    type(/^Mor/, "G9001-2411");
    const kull = await screen.findByRole("combobox", { name: "Kull" });
    const fields = [
      input(/^Mor/),
      kull,
      input(/^Far(?!-)/),
      input(/^Födelsedatum/),
      input(/^Antal födda/),
      input(/^Levande i kullen/),
    ];
    const tabOrder = [
      ...screen
        .getByRole("dialog")
        .querySelectorAll<HTMLElement>("input, [role=combobox]"),
    ].filter((el) => fields.includes(el));
    expect(tabOrder).toEqual(fields);
  });

  it("a preliminary count is asked for, not copied from the litter", async () => {
    withLitter({ preliminary: true });
    open();
    type(/^Mor/, "G9001-2411");
    await pickTheLitter();
    expect(input(/^Levande i kullen/)).toHaveValue(null);
    expect(input(/^Levande i kullen/)).toBeRequired();
    expect(
      screen.getByText(
        "Kullens antal är preliminärt. Skriv antalet som står på intyget.",
      ),
    ).toBeInTheDocument();
  });

  // Finding 6
  it("a chosen litter brings Stamboken's number, filled in only where nothing is typed", async () => {
    withLitter({});
    suggest.mockImplementation(async () => "G9001-2511");
    open();
    type(/^Mor/, "G9001-2411");
    await pickTheLitter();
    await waitFor(() =>
      expect(input(/^Individnummer på pappret/)).toHaveValue("G9001-2511"),
    );
    expect(suggest).toHaveBeenCalledWith("G9001", 2025, 5, undefined);
    await closeAll();
    open();
    type(/^Individnummer på pappret/, "G9001-2521"); // as the paper says
    type(/^Mor/, "G9001-2411");
    await pickTheLitter();
    expect(
      await screen.findByText(
        "Börjar med besättningen, till exempel G1274-2611. Intygsnumret skriver du i fältet Intygsnummer. Stamboken föreslår G9001-2511.",
      ),
    ).toBeInTheDocument();
    expect(input(/^Individnummer på pappret/)).toHaveValue("G9001-2521");
  });
});

// Codex P2: a suggestion belongs to the litter that asked for it, and never replaces what the user typed
describe("a litter's suggested number", () => {
  const twoLitters = () =>
    find.mockImplementation(async (_h, _y, number) =>
      number === "G9001-2411"
        ? {
            name: "Mor",
            color: null,
            mother: null,
            father: null,
            litters: [
              { id: 5, birth_date: "2025-05-10", father: "G9001-2412" },
              { id: 6, birth_date: "2025-08-20", father: "G9001-2412" },
            ].map((l) => ({ ...l, litter_size: 5, litter_size6w: 5 })),
          }
        : undefined,
    );
  const pickLitter = async (born: string) => {
    fireEvent.mouseDown(await screen.findByRole("combobox", { name: "Kull" }));
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- born is a test constant, not user input
    fireEvent.click(screen.getByRole("option", { name: new RegExp(born) }));
  };
  const NUMBERS: Record<number, string> = { 5: "G9001-2511", 6: "G9001-2521" };
  const paperNumber = () => input(/^Individnummer på pappret/);

  it("of a litter no longer chosen is dropped, when it comes after the next one's", async () => {
    twoLitters();
    const answers: Record<number, ReturnType<typeof pending<string | null>>> = {
      5: pending(),
      6: pending(),
    };
    suggest.mockImplementation((_h, _y, id) => answers[id].promise);
    open();
    type(/^Mor/, "G9001-2411");
    await pickLitter("2025-05-10");
    await pickLitter("2025-08-20");
    await act(async () => answers[6].resolve(NUMBERS[6]));
    await act(async () => answers[5].resolve(NUMBERS[5]));
    expect(paperNumber()).toHaveValue("G9001-2521");
    expect(screen.queryByText(/Stamboken föreslår G9001-2511/)).toBeNull();
  });

  it("of a litter no longer chosen is dropped, when it comes first", async () => {
    twoLitters();
    const answers: Record<number, ReturnType<typeof pending<string | null>>> = {
      5: pending(),
      6: pending(),
    };
    suggest.mockImplementation((_h, _y, id) => answers[id].promise);
    open();
    type(/^Mor/, "G9001-2411");
    await pickLitter("2025-05-10");
    await pickLitter("2025-08-20");
    await act(async () => answers[5].resolve(NUMBERS[5]));
    expect(paperNumber()).toHaveValue("");
    await act(async () => answers[6].resolve(NUMBERS[6]));
    expect(paperNumber()).toHaveValue("G9001-2521");
  });

  it("replaces the one an earlier litter filled in, never one typed", async () => {
    twoLitters();
    suggest.mockImplementation(async (_h, _y, id) => NUMBERS[id]);
    open();
    type(/^Mor/, "G9001-2411");
    await pickLitter("2025-05-10");
    await waitFor(() => expect(paperNumber()).toHaveValue("G9001-2511"));
    await pickLitter("2025-08-20");
    await waitFor(() => expect(paperNumber()).toHaveValue("G9001-2521"));
    type(/^Individnummer på pappret/, "G9001-2531"); // as the paper says
    await pickLitter("2025-05-10");
    expect(
      await screen.findByText(
        "Börjar med besättningen, till exempel G1274-2611. Intygsnumret skriver du i fältet Intygsnummer. Stamboken föreslår G9001-2511.",
      ),
    ).toBeInTheDocument();
    expect(paperNumber()).toHaveValue("G9001-2531");
  });
});

// Finding 1: an answer belongs to the form that asked, and a registration in progress cannot be cancelled.
describe("a late answer", () => {
  it("of a cancelled mother's upload never reaches the father's form", async () => {
    find.mockImplementation(async () => null); // both parents missing
    const late = pending<Awaited<ReturnType<typeof uploadPhoto>>>();
    upload.mockImplementationOnce(() => late.promise);
    open();
    type(/^Mor/, "G9001-2411");
    type(/^Far(?!-)/, "G9001-2412");
    fireEvent.click(screen.getByLabelText("Hona"));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Lägg till modern från hennes intyg nu",
      }),
    );
    choosePhoto(); // the mother's photo, still on its way
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Lägg till fadern från hans intyg nu",
      }),
    );
    await act(async () => late.resolve(uploaded(7)));
    expect(screen.queryByText("Fotot är uppladdat.")).toBeNull();
    sparaAsksForPhoto();
  });

  it("of a parent's registration: Avbryt waits for it, and the kit's form comes back", async () => {
    find.mockImplementation(async () => null);
    upload.mockResolvedValue(uploaded(9));
    const saving = pending<Awaited<ReturnType<typeof registerRabbit>>>();
    register.mockImplementationOnce(() => saving.promise);
    open();
    type(/^Namn/, "Kulla");
    type(/^Mor/, "G9001-2411");
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Lägg till modern från hennes intyg nu",
      }),
    );
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    type(/^Intygsnummer/, "P-2411");
    type(/^Födelsedatum/, "2024-05-01");
    type(/^Mor/, "G9001-2201");
    type(/^Far(?!-)/, "G9001-2202");
    fireEvent.click(screen.getByLabelText("Hona"));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(register).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Avbryt" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Stäng" })); // waits too
    expect(screen.queryByText("Spara som utkast eller släng?")).toBeNull();
    await act(async () =>
      saving.resolve({
        ok: true,
        data: { id: 50, number: "G9001-2411", item_id: 9, listed: true },
      }),
    );
    await waitFor(() => expect(input(/^Namn/)).toHaveValue("Kulla"));
    expect(input(/^Mor/)).toHaveValue("G9001-2411");
  });
});

// Codex P2: the browser's Back is no way around a registration in progress either
describe("Back while a registration is out", () => {
  const fillKit = () => {
    type(/^Individnummer på pappret/, "G9001-2511");
    type(/^Intygsnummer/, "P-2511");
    type(/^Födelsedatum/, "2025-05-10");
    type(/^Mor/, "G9001-2411");
    type(/^Far(?!-)/, "G9001-2412");
    fireEvent.click(screen.getByLabelText("Hona"));
  };

  it("waits for a parent's registration, and the kit's form comes back", async () => {
    find.mockImplementation(async () => null);
    upload.mockResolvedValueOnce(uploaded(9));
    const saving = pending<Awaited<ReturnType<typeof registerRabbit>>>();
    register.mockImplementationOnce(() => saving.promise);
    const pushState = vi.spyOn(window.history, "pushState");
    const onClose = open();
    type(/^Namn/, "Kulla");
    type(/^Mor/, "G9001-2411");
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Lägg till modern från hennes intyg nu",
      }),
    );
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    type(/^Intygsnummer/, "P-2411");
    type(/^Födelsedatum/, "2024-05-01");
    type(/^Mor/, "G9001-2201");
    type(/^Far(?!-)/, "G9001-2202");
    fireEvent.click(screen.getByLabelText("Hona"));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(register).toHaveBeenCalled());
    pushState.mockClear();
    back();
    expect(screen.queryByText("Spara som utkast eller släng?")).toBeNull();
    expect(pushState).toHaveBeenCalledWith({ backStep: true }, ""); // the entry Back took is back
    await act(async () =>
      saving.resolve({
        ok: true,
        data: { id: 50, number: "G9001-2411", item_id: 9, listed: true },
      }),
    );
    await waitFor(() => expect(input(/^Namn/)).toHaveValue("Kulla"));
    expect(input(/^Mor/)).toHaveValue("G9001-2411");
    expect(onClose).not.toHaveBeenCalled();
    back(); // and Back works again once it is in
    expect(
      screen.getByText("Spara som utkast eller släng?"),
    ).toBeInTheDocument();
    pushState.mockRestore();
  });

  it("waits for the kit's registration, which then closes the dialog", async () => {
    upload.mockResolvedValueOnce(uploaded(7));
    const saving = pending<Awaited<ReturnType<typeof registerRabbit>>>();
    register.mockImplementationOnce(() => saving.promise);
    const historyBack = vi.spyOn(window.history, "back");
    const onClose = open();
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    fillKit();
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(register).toHaveBeenCalled());
    back();
    expect(screen.queryByText("Spara som utkast eller släng?")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    const kit = { id: 51, number: "G9001-2511", item_id: 7, listed: true };
    await act(async () => saving.resolve({ ok: true, data: kit }));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith([[kit, null]]));
    expect(historyBack).toHaveBeenCalledTimes(1); // the entry put back is the one leaving takes
    historyBack.mockRestore();
  });
});

describe("a missing parent", () => {
  it("is added from her own certificate, and the kit's form comes back", async () => {
    let motherIn = false;
    find.mockImplementation(async (_h, _y, number) =>
      number !== "G9001-2411"
        ? undefined
        : motherIn
          ? { name: null, color: null, mother: null, father: null }
          : null,
    );
    upload
      .mockResolvedValueOnce(uploaded(7))
      .mockResolvedValueOnce(uploaded(9));
    register
      .mockResolvedValueOnce({
        ok: true,
        data: { id: 50, number: "G9001-2411", item_id: 9, listed: true },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { id: 51, number: "G9001-2511", item_id: 7, listed: true },
      });
    const onClose = open();
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    type(/^Namn/, "Kulla");
    type(/^Individnummer på pappret/, "G9001-2511");
    type(/^Intygsnummer/, "P-2511");
    type(/^Födelsedatum/, "2025-05-10");
    type(/^Far(?!-)/, "G9001-2412");
    fireEvent.click(screen.getByLabelText("Hona"));
    type(/^Mor/, "G9001-2411");
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Lägg till modern från hennes intyg nu",
      }),
    );

    // the mother's own form: her number and sex from the kit's
    expect(
      screen.getByText(
        "Du lägger nu till modern från hennes intyg. När du har sparat henne kommer du tillbaka till ungen.",
      ),
    ).toBeInTheDocument();
    expect(input(/^Individnummer på pappret/)).toHaveValue("G9001-2411");
    expect(input(/^Namn/)).toHaveValue("");
    sparaAsksForPhoto(); // her own photo first
    choosePhoto();
    await screen.findByText("Fotot är uppladdat.");
    type(/^Intygsnummer/, "P-2411");
    type(/^Födelsedatum/, "2024-05-01");
    type(/^Mor/, "G9001-2201");
    type(/^Far(?!-)/, "G9001-2202");
    fireEvent.click(screen.getByLabelText("Hona"));
    fireEvent.click(screen.getByLabelText("Finns kvar"));
    motherIn = true;
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));

    // the kit again, as it was typed
    await waitFor(() => expect(input(/^Namn/)).toHaveValue("Kulla"));
    expect(register.mock.calls[0][2]).toMatchObject({
      item_id: 9,
      paper_number: "G9001-2411",
      sex: "female",
    });
    expect(input(/^Mor/)).toHaveValue("G9001-2411");
    expect(input(/^Individnummer på pappret/)).toHaveValue("G9001-2511");
    expect(screen.getByText("Fotot är uppladdat.")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("Finns inte i Stamboken.")).toBeNull(),
    );

    fireEvent.click(screen.getByLabelText("Död"));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(register.mock.calls[1][2]).toMatchObject({
      item_id: 7,
      mother: "G9001-2411",
      paper_number: "G9001-2511",
      name: "Kulla",
    });
    expect(onClose.mock.calls[0][0]).toEqual([
      [{ id: 50, number: "G9001-2411", item_id: 9, listed: true }, "hos_mig"],
      [{ id: 51, number: "G9001-2511", item_id: 7, listed: true }, "dod"],
    ]);
    expect(localStorage.getItem(KEY)).toBeNull(); // saved: no draft left
  });
});
