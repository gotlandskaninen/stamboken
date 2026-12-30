import "@testing-library/jest-dom/vitest";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  act,
  waitFor,
  within,
} from "@testing-library/react";
import "@/i18n";
import { NOT_SENT } from "@/lib/marknad";
import { HostGate } from "@/components/marknad/HostGate.client";
import { listPhotos } from "@/components/individual/photo-actions";
import { ListingForm } from "@/components/marknad/ListingForm.client";
import { ModeProvider } from "@/lib/mode-context";
import { fields, formRabbit, preview, rabbit, underlag } from "./fixtures";

const actions = vi.hoisted(() => ({
  createListing: vi.fn(),
  updateListing: vi.fn(),
  previewListing: vi.fn(),
  publishListing: vi.fn(),
  extendListing: vi.fn(),
  isPublished: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/annonser/actions", () => actions);
vi.mock("@/app/(app)/(public)/annonser/actions", () => ({}));
vi.mock("@/components/shell/ModeSwitch.client", () => ({
  useModeSwitch: () => ({ label: "Byt till stamboken" }),
  ModeSwitchButton: () => <button type="button">Byt till stamboken</button>,
}));
const lost = vi.hoisted(() => vi.fn());
vi.mock("@/components/individual/photoText", async (original) => ({
  ...(await original<object>()),
  lost,
}));
vi.mock("@/components/individual/photo-actions", () => ({
  listPhotos: vi.fn(async (number: string) => ({
    ok: true,
    data: {
      photos: [],
      individual_id: number === "G9001-2601" ? 1 : 2,
      may_edit: true,
      max: 8,
    },
  })),
  refreshRabbitPage: vi.fn(),
}));
const { replace, refresh } = vi.hoisted(() => ({
  replace: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, refresh }),
}));

type Props = React.ComponentProps<typeof ListingForm>;
const form = (props: Partial<Props> = {}) =>
  render(
    <ModeProvider mode="prod">
      <ListingForm
        account={5}
        host="prod"
        underlag={underlag()}
        rabbitId={1}
        {...props}
      />
    </ModeProvider>,
  );
const published = (over = {}) => ({
  id: 7,
  state: "publik" as const,
  updated_at: "2026-12-01T10:00:00.123456+00:00",
  fields: fields(),
  ...over,
});
const draft = (over = {}) => published({ state: "utkast", ...over });
const saved = (updated_at: string, over = {}) => ({
  ok: true,
  id: 7,
  state: "utkast",
  updated_at,
  ...over,
});

const text = () =>
  screen.getByRole("textbox", { name: /^Berätta om/ }) as HTMLTextAreaElement;
const write = (value: string) =>
  fireEvent.change(text(), { target: { value } });
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
/** A button is disabled until the last press is answered. */
const pressWhenReady = async (name: string) => {
  await waitFor(() =>
    expect(screen.getByRole("button", { name })).toBeEnabled(),
  );
  press(name);
};
const radio = (name: RegExp) =>
  screen.getByRole("radio", { name }) as HTMLInputElement;
const herds = () => radio(/^Genbanksbesättningar/);
const all = () => radio(/^Alla/);

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({
        towns: [["Testby", "Testlän", 57.6, 18.3, ["62155"]]],
      }),
    })),
  );
  actions.createListing.mockResolvedValue(saved("t1"));
  actions.updateListing.mockResolvedValue(saved("t2"));
  actions.previewListing.mockResolvedValue({ ok: true, ...preview() });
  actions.publishListing.mockResolvedValue(saved("t3", { state: "publik" }));
  lost.mockResolvedValue({ ok: false, status: 0, detail: "" });
  actions.isPublished.mockResolvedValue(false);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("who the seller sells to", () => {
  it("preselects herds for a valuable rabbit and shows the advice; never changes a choice made", () => {
    const two = underlag({
      rabbits: [
        formRabbit(),
        formRabbit({
          id: 2,
          number: "G9001-2602",
          name: "Bertil",
          valuable: true,
        }),
      ],
    });
    form({ underlag: two });
    expect(all().checked).toBe(true);
    press("Lägg till fler kaniner");
    fireEvent.click(screen.getByRole("checkbox", { name: /^Bertil/ }));
    expect(herds().checked).toBe(true);
    expect(
      screen.getByText(
        "Bertil är värdefull för aveln. Sälj helst till en annan besättning.",
      ),
    ).toBeTruthy();
    fireEvent.click(all());
    fireEvent.click(screen.getByRole("checkbox", { name: /^Bertil/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /^Bertil/ }));
    expect(all().checked).toBe(true);
  });

  it("a rabbit without a certificate cannot be added, and one in the ad says what to do", () => {
    const two = (greta: object) =>
      underlag({
        rabbits: [
          formRabbit(greta),
          formRabbit({
            id: 2,
            number: "G9001-2602",
            name: "Bertil",
            certificate: null,
            badge: null,
          }),
        ],
      });
    const notice = () =>
      screen.queryByRole("link", {
        name: "Greta saknar intyg och kan inte annonseras. Klicka på Utfärda digitalt intyg på kaninens sida. Finns inte knappen hjälper genbanksansvarig dig.",
      });
    form({ underlag: two({}) });
    expect(notice()).toBeNull();
    press("Lägg till fler kaniner");
    const bertil = screen.getByRole("checkbox", {
      name: /^Bertil.*Saknar intyg/,
    });
    expect(bertil).toBeDisabled();
    expect(bertil.closest("label")!.className).toMatch(/off/);
    cleanup();
    form({ underlag: two({ certificate: null, badge: null }) });
    expect(notice()?.getAttribute("href")).toBe(
      "/stamboken/individ/G9001-2601",
    );
  });

  it("a rabbit that lost its certificate can be taken out of the ad", () => {
    form({
      underlag: underlag({
        rabbits: [
          formRabbit(),
          formRabbit({
            id: 2,
            number: "G9001-2602",
            name: "Bertil",
            certificate: null,
          }),
        ],
      }),
      ad: draft({ fields: fields({ individuals: [1, 2] }) }),
    });
    press("Lägg till fler kaniner");
    expect(screen.getByRole("checkbox", { name: /^Bertil/ })).toBeEnabled();
    expect(screen.getByText(/Bertil saknar intyg och/)).toBeTruthy();
    press("Ta bort Bertil ur annonsen");
    expect(screen.queryByText(/Bertil saknar intyg och/)).toBeNull();
    const box = screen.getByRole("checkbox", { name: /^Bertil/ });
    expect(box).not.toBeChecked();
    expect(box).toBeDisabled();
  });

  it("the number tick is off, and the explanation names the herd", () => {
    form();
    const tick = screen.getByRole("checkbox", {
      name: /Visa individnumret för alla/,
    }) as HTMLInputElement;
    expect(tick.checked).toBe(false);
    expect(
      screen.getByText(/Numret visar vilken besättning kaninen kommer från\./),
    ).toBeTruthy();
  });
});

describe("what is written is kept", () => {
  it("the text is back after a new sign-in", () => {
    form();
    write("Snäll och nyfiken.");
    fireEvent.click(screen.getByRole("radio", { name: /^Medlemmar/ }));
    cleanup();
    form();
    expect(text().value).toBe("Snäll och nyfiken.");
    expect(radio(/^Medlemmar/).checked).toBe(true);
    expect(sessionStorage.getItem("marknad:5:prod:kanin1")).toContain("Snäll");
  });

  it("another account in the tab starts empty", () => {
    form();
    write("Min text");
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Mitt telefonnummer/ }),
    );
    cleanup();
    form({ account: 6 });
    expect(text().value).toBe("");
    expect(
      (
        screen.getByRole("checkbox", {
          name: /Mitt telefonnummer/,
        }) as HTMLInputElement
      ).checked,
    ).toBe(false);
  });

  it.each([400, 409, 503])(
    "keeps the text on 400, 409 and 503: %i",
    async (status) => {
      actions.createListing.mockResolvedValue({
        ok: false,
        status,
        error: "Servern säger nej.",
        ...(status === 400 && { field: "body" }),
      });
      form();
      write("Det här ska finnas kvar.");
      press("Förhandsgranska");
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Servern säger nej.",
      );
      expect(text().value).toBe("Det här ska finnas kvar.");
      if (status === 400)
        await waitFor(() => expect(document.activeElement).toBe(text()));
      expect(actions.previewListing).not.toHaveBeenCalled();
    },
  );

  it("says beside the text what a breeder wants to know", () => {
    form();
    const tip = screen.getByText(/hur stor kullen var/);
    expect(text().getAttribute("aria-describedby")?.split(" ")).toContain(
      tip.id,
    );
  });

  it("counts the text", () => {
    form();
    write("a".repeat(1850));
    expect(
      screen.getByText(`${(1850).toLocaleString("sv-SE")} av 2 000 tecken`, {
        normalizer: (s) => s,
      }),
    ).toBeTruthy();
  });
});

describe("preview and publish", () => {
  it("a new ad is POSTed, then previewed, and a second try does not POST again", async () => {
    actions.previewListing.mockResolvedValueOnce({
      ok: false,
      status: 400,
      error: "Välj en ort.",
      field: "town",
    });
    form();
    press("Förhandsgranska");
    expect(await screen.findByRole("alert")).toHaveTextContent("Välj en ort.");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("combobox", { name: "Ort" }),
      ),
    );
    expect(window.location.pathname).toBe("/stamboken/annonser/7");
    await pressWhenReady("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    expect(actions.createListing).toHaveBeenCalledTimes(1);
    expect(actions.updateListing).toHaveBeenCalledWith(
      7,
      expect.anything(),
      "t1",
    );
  });

  it("an edited draft is saved before the preview", async () => {
    form({ rabbitId: undefined, ad: draft() });
    write("Ny text");
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    expect(actions.updateListing.mock.invocationCallOrder[0]).toBeLessThan(
      actions.previewListing.mock.invocationCallOrder[0],
    );
    expect(actions.updateListing.mock.calls[0][1].body).toBe("Ny text");
  });

  it("a published ad sends no PATCH before Spara ändringarna", async () => {
    form({ rabbitId: undefined, ad: published() });
    expect(text().value).toBe("Lugn hona.");
    write("Ny text");
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    expect(actions.updateListing).not.toHaveBeenCalled();
    await pressWhenReady("Spara ändringarna");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/annonser/7"));
    expect(actions.updateListing).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ body: "Ny text" }),
      "2026-12-01T10:00:00.123456+00:00",
    );
    expect(sessionStorage.getItem("marknad:5:prod:7")).toBeNull();
  });

  it("publishing sends the previewed updated_at", async () => {
    actions.publishListing.mockResolvedValueOnce({
      ok: false,
      status: 409,
      error: "Annonsen har ändrats sedan du öppnade den.",
    });
    form();
    write("Kvar efter 409");
    fireEvent.click(herds()); // chosen, so publishing has nothing more to store
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    await pressWhenReady("Publicera");
    expect(await screen.findByRole("alert")).toHaveTextContent("har ändrats");
    expect(actions.publishListing).toHaveBeenCalledWith(7, "t1");
    await pressWhenReady("Ändra");
    expect(text().value).toBe("Kvar efter 409");
    // the text is in the saved draft now
    expect(sessionStorage.length).toBe(0);
    await pressWhenReady("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    await pressWhenReady("Publicera");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/annonser/7"));
    expect(actions.publishListing).toHaveBeenLastCalledWith(7, "t2");
    expect(sessionStorage.length).toBe(0);
  });

  it("the preview uses the server's answer", async () => {
    const answer = preview({
      title: "Rubrik bara från servern",
      audience: "besattning",
    });
    answer.utan_konto.viewer.may_contact = false;
    // a member is told the numbers
    for (const view of [answer.medlem, answer.besattning])
      view.rabbits = [rabbit({ number: "G9001-2601" })];
    actions.previewListing.mockResolvedValue({ ok: true, ...answer });
    form({ rabbitId: undefined, ad: draft() });
    press("Förhandsgranska");
    const title = await screen.findByRole("heading", {
      name: "Rubrik bara från servern",
    });
    // the photos can be looked through; only the contact part is dead
    expect(title.closest("[inert]")).toBeNull();
    expect(document.querySelector("[inert]")).toHaveTextContent("Säljs till");
    const views = screen.getByRole("group", { name: "Visa annonsen för" });
    // the server answered medlem and besättning the same: one button for the two
    expect(
      within(views)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Utan konto", "Medlem"]);
  });
});

describe("photos and certificate", () => {
  it("offers the upload for an unchecked paper certificate only", () => {
    const offer = () =>
      screen.queryByRole("link", {
        name: /Ladda upp ett foto av intyget/,
      });
    form({
      underlag: underlag({
        rabbits: [formRabbit({ certificate: "papper", badge: null })],
      }),
    });
    expect(offer()?.getAttribute("href")).toBe("/stamboken/individ/G9001-2601");
    for (const other of [
      { certificate: "papper" as const, badge: "papper" as const },
      { certificate: "digital" as const, badge: null },
      { certificate: null, badge: null },
    ]) {
      cleanup();
      form({ underlag: underlag({ rabbits: [formRabbit(other)] }) });
      expect(offer()).toBeNull();
    }
  });

  it("two rabbits have two headings and two ids", async () => {
    form({
      underlag: underlag({
        rabbits: [
          formRabbit(),
          formRabbit({ id: 2, number: "G9001-2602", name: "Bertil" }),
        ],
      }),
      rabbitId: undefined,
      ad: draft({ fields: fields({ individuals: [1, 2] }) }),
    });
    const first = await screen.findByRole("heading", {
      name: "Bilder på Greta",
    });
    const second = await screen.findByRole("heading", {
      name: "Bilder på Bertil",
    });
    expect(first.id).not.toBe(second.id);
    expect(
      screen.getByText(
        "En bild som du tar bort försvinner direkt. Vilka bilder annonsen visar gäller när du har publicerat eller sparat den.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Välj bara bilder som du har tagit själv eller får använda, och där de som syns har sagt ja.",
      ),
    ).toBeTruthy();
  });
});

describe("the host's environment", () => {
  it("shows no form in the other mode, only the switch and the way to Mina annonser", () => {
    render(
      <ModeProvider mode="demo">
        <HostGate host="prod">
          <p>Formuläret</p>
        </HostGate>
      </ModeProvider>,
    );
    expect(screen.queryByText("Formuläret")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Byt till stamboken" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Till Mina annonser" }),
    ).toHaveAttribute("href", "/stamboken/annonser");
  });
});

/** An answer that comes when the test says. */
const later = <T,>(value: T) => {
  let answer!: () => void;
  const promise = new Promise<T>((resolve) => (answer = () => resolve(value)));
  return { promise, answer };
};
const kept = (key: string) => sessionStorage.getItem(key);
const heading = () => screen.getByRole("heading", { level: 1 });

describe("Back and old text", () => {
  it("publishing leaves no form behind in the history", async () => {
    form({ ad: draft() });
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    await pressWhenReady("Publicera");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/annonser/7"));
  });

  it("a new ad's form at a saved ad's address is fetched again, not shown", () => {
    window.history.replaceState(null, "", "/stamboken/annonser/7");
    form();
    expect(refresh).toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Förhandsgranska" }),
    ).toBeNull();
  });

  it("Spara ändringarna sends what was previewed, and keeps what was typed since", async () => {
    const slow = later({ ok: true, ...preview() });
    actions.previewListing.mockReturnValue(slow.promise);
    form({ ad: published() });
    write("Det här förhandsgranskas.");
    press("Förhandsgranska");
    write("Det här skrevs under tiden.");
    slow.answer();
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    await pressWhenReady("Spara ändringarna");
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(actions.updateListing.mock.calls[0][1].body).toBe(
      "Det här förhandsgranskas.",
    );
    expect(JSON.parse(kept("marknad:5:prod:7")!)).toMatchObject({
      body: "Det här skrevs under tiden.",
      base: "t2",
    });
  });

  it("a saved draft keeps no text of its own", async () => {
    form();
    write("Ett nytt utkast.");
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    expect(kept("marknad:5:prod:kanin1")).toBeNull();
    expect(kept("marknad:5:prod:7")).toBeNull();
  });

  it("a new ad's kept text has no saved version to go back to", () => {
    sessionStorage.setItem(
      "marknad:5:prod:kanin1",
      JSON.stringify({ body: "Enda kopian." }),
    );
    form();
    expect(text().value).toBe("Enda kopian.");
    expect(
      screen.queryByRole("button", { name: "Ta bort ändringarna" }),
    ).toBeNull();
  });

  it("text typed after a save whose answer never came is found on the draft", () => {
    const start = "marknad:5:prod:kanin1";
    const left = JSON.stringify({ body: "Skrivet efteråt." });
    sessionStorage.setItem(start, left);
    form({ ad: published() });
    expect(text().value).toBe(fields().body);
    cleanup();
    form({ ad: draft() });
    expect(text().value).toBe("Skrivet efteråt.");
    expect(
      screen.getByText("Du har ändringar som inte är sparade."),
    ).toBeInTheDocument();
    expect(kept(start)).toBeNull();
    press("Ta bort ändringarna");
    cleanup();
    form({ ad: draft() });
    expect(text().value).toBe(fields().body);
  });

  it("kept text on a draft is announced and can be thrown away", () => {
    const old = draft().updated_at;
    sessionStorage.setItem(
      "marknad:5:prod:7",
      JSON.stringify({ body: "Kvar sedan förut.", base: old }),
    );
    form({ ad: draft() });
    expect(text().value).toBe("Kvar sedan förut.");
    expect(
      screen.getByText("Du har ändringar som inte är sparade."),
    ).toBeInTheDocument();
    press("Ta bort ändringarna");
    expect(text().value).toBe(fields().body);
    expect(kept("marknad:5:prod:7")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Ta bort ändringarna" }),
    ).toBeNull();
  });

  const changed =
    "Annonsen har ändrats sedan du skrev det här. Sparar du ersätts den.";
  const unsaved = "Du har ändringar som inte är sparade.";

  it("text written on an older version is announced as such and can be saved", async () => {
    sessionStorage.setItem(
      "marknad:5:prod:7",
      JSON.stringify({ body: "Kvar sedan förut.", base: "t0" }),
    );
    form({ ad: draft() });
    expect(screen.getByText(changed)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ta bort ändringarna" }),
    ).toBeInTheDocument();
    write("Kvar och mer.");
    cleanup();
    form({ ad: draft() }); // still says it after more typing and a reload
    expect(screen.getByText(changed)).toBeInTheDocument();
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    expect(actions.updateListing.mock.calls[0][2]).toBe(draft().updated_at);
  });

  it("an ad extended elsewhere after the text was written can still be saved", async () => {
    form({ ad: published() });
    write("Osparat.");
    expect(JSON.parse(kept("marknad:5:prod:7")!).base).toBe(
      published().updated_at,
    );
    expect(screen.queryByText(unsaved)).toBeNull();
    cleanup();
    form({ ad: published({ updated_at: "t9" }) });
    expect(screen.getByText(changed)).toBeInTheDocument();
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    await pressWhenReady("Spara ändringarna");
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(actions.updateListing.mock.calls[0][2]).toBe("t9");
  });

  it("text written on this version gets the ordinary notice", () => {
    form({ ad: published() });
    write("Osparat.");
    cleanup();
    form({ ad: published() });
    expect(screen.getByText(unsaved)).toBeInTheDocument();
    expect(screen.queryByText(changed)).toBeNull();
  });

  it("a saved draft takes the notice with it", async () => {
    form({ ad: draft() });
    write("Osparat.");
    cleanup();
    form({ ad: draft() });
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    expect(kept("marknad:5:prod:7")).toBeNull();
    await pressWhenReady("Ändra");
    expect(screen.queryByText(unsaved)).toBeNull();
  });

  it("Ta bort ändringarna takes the error too, and focuses the heading", async () => {
    actions.updateListing.mockResolvedValue({
      ok: false,
      status: 400,
      field: "body",
      error: "Texten går inte.",
    });
    sessionStorage.setItem(
      "marknad:5:prod:7",
      JSON.stringify({ body: "Kvar.", base: draft().updated_at }),
    );
    form({ ad: draft() });
    press("Förhandsgranska");
    await screen.findByRole("alert");
    await waitFor(() => expect(document.activeElement).toBe(text()));
    press("Ta bort ändringarna");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(heading());
  });

  it("after a refused publishing, the stored audience's updated_at is sent", async () => {
    actions.updateListing
      .mockResolvedValueOnce(saved("t2"))
      .mockResolvedValue(saved("t3"));
    actions.publishListing.mockResolvedValue({
      ok: false,
      status: 409,
      error: "Försök igen.",
    });
    form();
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    await pressWhenReady("Publicera");
    await screen.findByRole("alert");
    await pressWhenReady("Ändra");
    press("Förhandsgranska");
    await waitFor(() => expect(actions.updateListing).toHaveBeenCalledTimes(2));
    expect(actions.updateListing.mock.calls[1][2]).toBe("t2");
  });
});

describe("what the browser and the review found", () => {
  const pickTown = () => {
    const input = screen.getByRole("combobox", { name: "Ort" });
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "Testby, Testlän" }));
  };
  const typeTown = (value: string) =>
    fireEvent.change(screen.getByRole("combobox", { name: "Ort" }), {
      target: { value },
    });

  it("an error leaves when its field changes", async () => {
    actions.createListing.mockResolvedValue({
      ok: false,
      status: 400,
      field: "town",
      error: "Välj en ort.",
    });
    form();
    press("Förhandsgranska");
    await screen.findByRole("alert");
    write("En annan ruta.");
    expect(screen.getByRole("alert")).toHaveTextContent("Välj en ort.");
    typeTown("Te");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the same town can be picked again", async () => {
    form();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => {});
    typeTown("Test");
    pickTown();
    typeTown("Test");
    pickTown();
    expect(
      (screen.getByRole("combobox", { name: "Ort" }) as HTMLInputElement).value,
    ).toBe("Testby, Testlän");
  });

  it("a preselected audience is not saved as chosen, and publishing stores it", async () => {
    form();
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    expect(actions.createListing.mock.calls[0][1].audience).toBeNull();
    expect(actions.previewListing.mock.calls[0][1].audience).toBe("alla");
    await pressWhenReady("Publicera");
    await waitFor(() => expect(actions.publishListing).toHaveBeenCalled());
    expect(actions.updateListing.mock.calls[0][1].audience).toBe("alla");
    expect(actions.publishListing).toHaveBeenCalledWith(7, "t2");
  });

  it.each([
    ["2020-01-01T10:00:00+00:00", /^Annonsen gick ut /],
    ["2999-01-01T10:00:00+00:00", /^Annonsen ligger uppe till /],
  ])("the preview's last day %s", async (expires_at, says) => {
    const answer = preview();
    for (const view of Object.values(answer)) view.expires_at = expires_at;
    actions.previewListing.mockResolvedValue({ ok: true, ...answer });
    form({ ad: published({ state: "utgangen" }) });
    press("Förhandsgranska");
    expect(await screen.findByText(says)).toBeInTheDocument();
  });

  it("Ändra after a refusal without a field focuses the form's heading", async () => {
    actions.publishListing.mockResolvedValue({
      ok: false,
      status: 409,
      error: "Försök igen.",
    });
    form({ ad: draft() });
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    await pressWhenReady("Publicera");
    await screen.findByRole("alert");
    await pressWhenReady("Ändra");
    expect(document.activeElement).toBe(heading());
  });

  it("taking a rabbit out leaves focus on the ones left", () => {
    const two = underlag({
      rabbits: [
        formRabbit(),
        formRabbit({
          id: 2,
          number: "G9001-2602",
          name: "Bertil",
        }),
      ],
    });
    form({
      underlag: two,
      ad: draft({ fields: fields({ individuals: [1, 2] }) }),
    });
    press("Ta bort Bertil ur annonsen");
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Det här hämtas från Stamboken" }),
    );
  });
});

describe("rules that hold", () => {
  const preview_ = () =>
    screen.findByRole("heading", { name: "Så här ser annonsen ut" });
  const input = (name: string) => screen.getByRole("textbox", { name });

  it("Publicera is disabled while pending, and the preview's heading has focus", async () => {
    // answered at the end: React holds every later transition while one is open
    let answer!: (value: unknown) => void;
    actions.publishListing.mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    form({ ad: draft() });
    press("Förhandsgranska");
    const shown = await preview_();
    await waitFor(() => expect(document.activeElement).toBe(shown));
    await pressWhenReady("Publicera");
    expect(screen.getByRole("button", { name: "Publicera" })).toBeDisabled();
    await act(async () => answer(saved("t3", { state: "publik" })));
  });

  it("sends a price that is not a number as written, and finds a typed town's county", async () => {
    form();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => {});
    fireEvent.change(screen.getByRole("combobox", { name: "Ort" }), {
      target: { value: "testby" },
    });
    fireEvent.change(input("Pris i kronor (om du vill)"), {
      target: { value: "400 kr" },
    });
    press("Förhandsgranska");
    await waitFor(() => expect(actions.createListing).toHaveBeenCalled());
    expect(actions.createListing.mock.calls[0][0]).toBe("konto-5");
    expect(actions.createListing.mock.calls[0][1]).toMatchObject({
      price: "400 kr",
      town: "Testby",
      region: "Testlän",
    });
  });

  it.each([
    ["prod", "/api/v2/marknad/orter"],
    ["demo", "/api-test/v2/marknad/orter"],
  ] as const)("asks for the towns of the %s host", (host, url) => {
    render(
      <ModeProvider mode={host}>
        <ListingForm
          account={5}
          host={host}
          underlag={underlag()}
          rabbitId={1}
        />
      </ModeProvider>,
    );
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(url);
  });

  it("says when the message did not get through", async () => {
    actions.createListing.mockRejectedValue(new TypeError("Failed to fetch"));
    form();
    press("Förhandsgranska");
    expect(await screen.findByRole("alert")).toHaveTextContent(NOT_SENT);
  });

  it("the last rabbit cannot be unticked", () => {
    form({
      underlag: underlag({
        rabbits: [formRabbit(), formRabbit({ id: 2, name: "Bertil" })],
      }),
    });
    press("Lägg till fler kaniner");
    expect(screen.getByRole("checkbox", { name: /^Greta/ })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: /^Bertil/ })).toBeEnabled();
  });
});

describe("the final round", () => {
  const shown = () =>
    screen.findByRole("heading", { name: "Så här ser annonsen ut" });
  const town = () =>
    screen.getByRole("combobox", { name: "Ort" }) as HTMLInputElement;
  const writeTown = (value: string) =>
    fireEvent.change(town(), { target: { value } });
  const loaded = async () => {
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => {});
  };

  it("fetches the page again after a saved draft, but not for a new ad", async () => {
    form({ ad: draft() });
    press("Förhandsgranska");
    await shown();
    expect(refresh).toHaveBeenCalledTimes(1);
    cleanup();
    refresh.mockClear();
    form();
    press("Förhandsgranska");
    await shown();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a stored draft without an audience is preselected as a new ad", async () => {
    form({ ad: draft({ fields: fields({ audience: null }) }) });
    expect(all()).toBeChecked();
    press("Förhandsgranska");
    await waitFor(() => expect(actions.previewListing).toHaveBeenCalled());
    // still not stored as the seller's choice
    expect(actions.updateListing.mock.calls[0][1].audience).toBeNull();
    expect(actions.previewListing.mock.calls[0][1].audience).toBe("alla");
  });

  it.each(["Testby, Testlän", "621 55", "testby"])(
    "accepts the town written as %s",
    async (value) => {
      form({ underlag: underlag({ town: null, region: null }) });
      await loaded();
      writeTown(value);
      press("Förhandsgranska");
      await waitFor(() => expect(actions.createListing).toHaveBeenCalled());
      expect(actions.createListing.mock.calls[0][1]).toMatchObject({
        town: "Testby",
        region: "Testlän",
      });
    },
  );

  it("lists the town for a postcode written with a space", async () => {
    form({ underlag: underlag({ town: null, region: null }) });
    await loaded();
    writeTown("621 55");
    expect(
      screen.getByRole("option", { name: "Testby, Testlän" }),
    ).toBeInTheDocument();
  });

  it("promises no mail to a seller without an e-mail", async () => {
    form({ underlag: underlag({ email: null }) });
    expect(
      screen.getByText(/Köpare når dig på telefonnumret/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Du får meddelandet som ett mejl/)).toBeNull();
    press("Förhandsgranska");
    await shown();
    expect(screen.getByText(/Du får ingen påminnelse/)).toBeInTheDocument();
    expect(screen.queryByText(/Vi mejlar dig en vecka innan/)).toBeNull();
  });

  it("says that the seller is signed out, with the way back", async () => {
    lost.mockResolvedValue({ ok: false, status: 401, detail: "" });
    actions.createListing.mockRejectedValue(new TypeError("turned away"));
    window.history.replaceState(
      null,
      "",
      "/stamboken/annonser/ny?kanin=x&id=1",
    );
    form();
    write("Min text");
    press("Förhandsgranska");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Du är utloggad. Det du har skrivit finns kvar.",
    );
    expect(screen.getByRole("link", { name: "Logga in" })).toHaveAttribute(
      "href",
      `/auth/sign-in?return_to=${encodeURIComponent("/stamboken/annonser/ny?kanin=x&id=1")}`,
    );
    expect(sessionStorage.getItem("marknad:5:prod:kanin1")).toContain(
      "Min text",
    );
  });

  it("keeps a pasted text that is too long, with the count marked", () => {
    form();
    const long = "a".repeat(2001);
    expect(text()).not.toHaveAttribute("maxlength");
    write(long);
    expect(text().value).toBe(long);
    expect(screen.getByText(/av 2 000 tecken/).className).toMatch(/error/);
    write("kort");
    expect(screen.getByText(/av 2 000 tecken/).className).not.toMatch(/error/);
  });

  it("greys a rabbit that another ad has, with the reason", () => {
    form({
      underlag: underlag({
        rabbits: [
          formRabbit(),
          formRabbit({
            id: 2,
            number: "G9001-2602",
            name: "Bertil",
            taken: true,
          }),
        ],
      }),
    });
    press("Lägg till fler kaniner");
    const box = screen.getByRole("checkbox", { name: /^Bertil/ });
    expect(box).toBeDisabled();
    expect(box.closest("label")).toHaveTextContent(
      "Finns redan i en annan annons",
    );
    expect(box.closest("label")!.className).toMatch(/off/);
  });

  it("writes a rabbit without a name once", () => {
    form({
      underlag: underlag({
        rabbits: [
          formRabbit(),
          formRabbit({ id: 2, number: "G9001-2602", name: null }),
        ],
      }),
    });
    press("Lägg till fler kaniner");
    const label = screen
      .getByRole("checkbox", { name: /G9001-2602/ })
      .closest("label")!;
    expect(label.textContent!.split("G9001-2602")).toHaveLength(2);
  });

  it("goes to the ad when the answer to Publicera was lost", async () => {
    actions.publishListing.mockResolvedValue({
      ok: false,
      status: 409,
      error: "Annonsen har ändrats sedan du öppnade den.",
    });
    actions.isPublished.mockResolvedValue(true);
    form({ ad: draft() });
    press("Förhandsgranska");
    await shown();
    await pressWhenReady("Publicera");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/annonser/7"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("labels the switch of the preview where it is seen", async () => {
    const answer = preview();
    answer.medlem.title = "Testa, för medlemmar";
    actions.previewListing.mockResolvedValue({ ok: true, ...answer });
    form();
    press("Förhandsgranska");
    await shown();
    expect(screen.getByText("Visa annonsen för")).toBeVisible();
    expect(
      screen.getByRole("group", { name: "Visa annonsen för" }),
    ).toBeInTheDocument();
  });
});

describe("a picture that fails in the preview", () => {
  const UNSEEN = "Bilden kunde inte visas här, men den kan synas i annonsen.";

  it("keeps its place and says so, also for a parent", async () => {
    const answer = preview({
      rabbits: [
        rabbit({
          photos: [{ id: "p1", photographer: null }],
          father: {
            name: "Faro",
            color: "gul",
            photo: { id: "f1", photographer: null },
          },
        }),
      ],
    });
    actions.previewListing.mockResolvedValue({ ok: true, ...answer });
    form();
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    // the answer's last render is done; act() loses an event sent before it
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Publicera" })).toBeEnabled(),
    );
    fireEvent.error(screen.getByRole("img", { name: /^Bild 1 av 1/ }));
    fireEvent.error(screen.getByRole("img", { name: /^Far: Faro/ }));
    expect(screen.getAllByText(UNSEEN)).toHaveLength(2);
  });
});

describe("choosing the ad's photos (#841)", () => {
  it("sends what the seller ticked and unticked", async () => {
    const shared = {
      first: false,
      allowed: false,
      photographer: null,
      large: false,
      may_tick: true,
      may_untick: true,
    };
    vi.mocked(listPhotos).mockResolvedValue({
      ok: true,
      data: {
        individual_id: 1,
        may_edit: true,
        max: 8,
        photos: [
          { ...shared, id: "p1", in_ad_from_start: true },
          { ...shared, id: "p2", in_ad_from_start: false },
        ],
      },
    });
    form();
    const one = await screen.findByRole("checkbox", { name: "Bild 1" });
    const two = screen.getByRole("checkbox", { name: "Bild 2" });
    expect(one).toBeChecked();
    expect(two).not.toBeChecked();
    fireEvent.click(one);
    fireEvent.click(two);
    press("Förhandsgranska");
    await waitFor(() =>
      expect(actions.createListing).toHaveBeenCalledWith(
        "konto-5",
        expect.objectContaining({ photos: { p1: false, p2: true } }),
      ),
    );
  });
});

it("sends every listed photo, so that what is ticked is what is saved (#841)", async () => {
  vi.mocked(listPhotos).mockResolvedValueOnce({
    ok: true,
    data: {
      individual_id: 1,
      may_edit: true,
      max: 8,
      photos: [
        {
          id: "p1",
          first: true,
          allowed: true,
          photographer: null,
          large: false,
          may_tick: true,
          may_untick: true,
          in_ad_from_start: true,
        },
      ],
    },
  });
  form();
  await screen.findByRole("checkbox", { name: "Bild 1" });
  press("Förhandsgranska");
  await waitFor(() =>
    expect(actions.createListing).toHaveBeenCalledWith(
      "konto-5",
      expect.objectContaining({ photos: { p1: true } }),
    ),
  );
});

it("keeps the saved ad's choice over a kept draft that lacks it (#841)", async () => {
  const one = {
    first: false,
    allowed: false,
    photographer: null,
    large: false,
    may_tick: true,
    may_untick: true,
    in_ad_from_start: true,
  };
  vi.mocked(listPhotos).mockResolvedValueOnce({
    ok: true,
    data: {
      individual_id: 1,
      may_edit: true,
      max: 8,
      photos: [
        { ...one, id: "p1" },
        { ...one, id: "p2" },
      ],
    },
  });
  const ad = published({
    fields: fields({ photos: { p1: true, p2: true } }),
  });
  // kept in the tab before p2 was there
  sessionStorage.setItem(
    "marknad:5:prod:7",
    JSON.stringify({ photos: { p1: true }, base: ad.updated_at }),
  );
  form({ ad });
  expect(await screen.findByRole("checkbox", { name: "Bild 2" })).toBeChecked();
});
