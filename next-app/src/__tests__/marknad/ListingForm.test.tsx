import "@testing-library/jest-dom/vitest";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import "@/i18n";
import { HostGate } from "@/components/marknad/HostGate.client";
import { ListingForm } from "@/components/marknad/ListingForm.client";
import { ModeProvider } from "@/lib/mode-context";
import { fields, formRabbit, preview, rabbit, underlag } from "./fixtures";

const actions = vi.hoisted(() => ({
  createListing: vi.fn(),
  updateListing: vi.fn(),
  previewListing: vi.fn(),
  publishListing: vi.fn(),
  extendListing: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/annonser/actions", () => actions);
vi.mock("@/app/(app)/(public)/annonser/actions", () => ({}));
vi.mock("@/components/shell/ModeSwitch.client", () => ({
  useModeSwitch: () => ({ label: "Byt till stamboken" }),
  ModeSwitchButton: () => <button type="button">Byt till stamboken</button>,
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
const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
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

  it("greys out herds for a rabbit without a certificate, with the reason", () => {
    form({
      underlag: underlag({
        rabbits: [
          formRabbit({ certificate: null, badge: null, valuable: true }),
        ],
      }),
    });
    expect(herds().disabled).toBe(true);
    expect(all().checked).toBe(true);
    expect(
      screen.getByText(
        /Greta saknar intyg och kan därför inte säljas till en annan besättning\. Skapa intyget först\./,
      ),
    ).toBeTruthy();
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
      if (status === 400) expect(document.activeElement).toBe(text());
      expect(actions.previewListing).not.toHaveBeenCalled();
    },
  );

  it("counts the text and stops at 2,000", () => {
    form();
    write("a".repeat(1850));
    expect(
      screen.getByText(`${(1850).toLocaleString("sv-SE")} av 2 000 tecken`, {
        normalizer: (s) => s,
      }),
    ).toBeTruthy();
    expect(text().maxLength).toBe(2000);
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
    expect(document.activeElement).toBe(
      screen.getByRole("combobox", { name: "Ort" }),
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
    await waitFor(() => expect(push).toHaveBeenCalledWith("/annonser/7"));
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
    press("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    await pressWhenReady("Publicera");
    expect(await screen.findByRole("alert")).toHaveTextContent("har ändrats");
    expect(actions.publishListing).toHaveBeenCalledWith(7, "t1");
    await pressWhenReady("Ändra");
    expect(text().value).toBe("Kvar efter 409");
    expect(sessionStorage.getItem("marknad:5:prod:7")).toContain("Kvar");
    await pressWhenReady("Förhandsgranska");
    await screen.findByRole("heading", { name: "Så här ser annonsen ut" });
    await pressWhenReady("Publicera");
    await waitFor(() => expect(push).toHaveBeenCalledWith("/annonser/7"));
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
      screen.getByText("Ändringar av bilderna gäller direkt."),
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
