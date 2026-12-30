import type React from "react";
import {
  describe,
  it,
  expect,
  afterEach,
  vi,
  beforeAll,
  beforeEach,
} from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import {
  MAX_RABBITS,
  SalesCertificateDialog,
} from "@/components/individual/SalesCertificateDialog";

const mode = vi.hoisted(() => ({ value: "prod" }));
const herdQuery = vi.hoisted(() => vi.fn());
const contactQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/mode-context", () => ({ useMode: () => mode.value }));
const account = vi.hoisted(() => ({ id: 7 }));
vi.mock("@/lib/user-context", () => ({ useUser: () => account }));
vi.mock("@/redux/api/apiSlice", () => ({
  useFetchHerdQuery: herdQuery,
  useFetchBevisContactQuery: contactQuery,
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
  }: {
    href: string;
    children: React.ReactNode;
  }) => <a href={href}>{children}</a>,
}));

const KONTAKT = {
  phone: "070-000 00 00",
  email: "kim@example.com",
  address: "",
};
const contact = (show: boolean | null, kontakt = KONTAKT) =>
  contactQuery.mockReturnValue({
    data: { kalla: "egen", show, kontakt, saljare: 7 },
    isLoading: false,
  });

beforeAll(async () => {
  await import("@/i18n");
});

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
URL.createObjectURL = vi.fn(() => "blob:bevis");
URL.revokeObjectURL = vi.fn();
const saved = vi
  .spyOn(HTMLAnchorElement.prototype, "click")
  .mockImplementation(() => {}); // jsdom does not download

beforeEach(() => contact(true)); // chosen in Min profil: no question

afterEach(() => {
  cleanup();
  mode.value = "prod";
  account.id = 7;
  herdQuery.mockReset();
  fetchMock.mockReset();
  vi.mocked(URL.createObjectURL).mockClear();
  saved.mockClear();
});

const RABBITS = [
  { number: "G1-2112", name: "Saga", alive: true },
  { number: "G1-2111", name: "Majken", alive: true },
  { number: "G1-2010", name: "Borta", alive: false },
  { number: null, name: "Unge", alive: true }, // a kit on the litter list, not numbered yet
];

/** Answer one of the dialog's questions, by its wording. */
function choose(question: RegExp, answer: "Ja" | "Nej") {
  fireEvent.click(
    within(screen.getByRole("group", { name: question })).getByLabelText(
      answer,
    ),
  );
}
/** Printed ahead knowing neither the buyer nor the day: both questions answered Nej. */
function answerAhead() {
  choose(/köparens namn och adress/, "Nej");
  choose(/säljdagen/, "Nej");
}
const AHEAD = { besattning: "G1", saljare: 7, pa_plats: false };

function open(individuals: unknown[] = RABBITS, answered = true) {
  herdQuery.mockReturnValue({
    data: { individuals },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  render(
    <SalesCertificateDialog
      open
      onClose={vi.fn()}
      herd="G1"
      individualNumber="G1-2112"
    />,
  );
  if (answered) answerAhead();
}

const downloadButton = () =>
  screen.getByRole("button", {
    name: "Ladda ner försäljningsbevis (PDF)",
  }) as HTMLButtonElement;
/** What the download posts, after a click: always to the one address, the rest in the body. */
async function fetched() {
  fetchMock.mockResolvedValue(
    new Response(new Blob(["%PDF"]), {
      status: 200,
      headers: {
        "Content-Disposition":
          "attachment; filename=G1-2112_forsaljningsbevis.pdf; filename*=UTF-8''G1-2112_forsaljningsbevis.pdf",
      },
    }),
  );
  fireEvent.click(downloadButton());
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect([url, init.method]).toEqual(["/api/v2/forsaljningsbevis.pdf", "POST"]);
  return JSON.parse(init.body as string);
}
const checked = (label: string) =>
  (screen.getByLabelText(label) as HTMLInputElement).checked;

describe("SalesCertificateDialog", () => {
  it("lists the herd's living rabbits and starts from the one it was opened from", async () => {
    open();
    expect(herdQuery).toHaveBeenCalledWith(
      { herd: "G1", mode: "prod" },
      { skip: false, refetchOnMountOrArgChange: true },
    );
    expect(checked("G1-2111 Majken")).toBe(false);
    expect(checked("G1-2112 Saga")).toBe(true);
    expect(screen.queryByLabelText("G1-2010 Borta")).toBeNull();
    expect(screen.queryByText(/Unge/)).toBeNull();
    expect(await fetched()).toEqual({ ...AHEAD, nummer: ["G1-2112"] });
    expect(URL.createObjectURL).toHaveBeenCalled();
    expect(saved).toHaveBeenCalledOnce();
    expect((saved.mock.contexts[0] as HTMLAnchorElement).download).toBe(
      "G1-2112_forsaljningsbevis.pdf",
    );
  });

  it("puts several rabbits for one buyer on one download, in the list's order", async () => {
    open();
    fireEvent.click(screen.getByLabelText("G1-2111 Majken"));
    expect(await fetched()).toEqual({
      ...AHEAD,
      nummer: ["G1-2111", "G1-2112"],
    });
  });

  it("keeps the herd it listed the rabbits in if the page moves the rabbit meanwhile", async () => {
    herdQuery.mockReturnValue({
      data: { individuals: RABBITS },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const dialog = (herd: string) => (
      <SalesCertificateDialog
        open
        onClose={vi.fn()}
        herd={herd}
        individualNumber="G1-2112"
      />
    );
    const { rerender } = render(dialog("G1"));
    answerAhead();
    rerender(dialog("G2")); // the page refreshed: the rabbit now stands in G2
    expect(await fetched()).toEqual({ ...AHEAD, nummer: ["G1-2112"] });
    expect(herdQuery).not.toHaveBeenCalledWith(
      { herd: "G2", mode: "prod" },
      expect.anything(),
    );
  });

  it("still sends a chosen rabbit that the reloaded list no longer shows", async () => {
    open();
    fireEvent.click(screen.getByLabelText("G1-2111 Majken"));
    // the list comes back from the server without Saga, sold meanwhile
    herdQuery.mockReturnValue({
      data: { individuals: RABBITS.filter((r) => r.number !== "G1-2112") },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    // off and on again: two renders with the new list, and Majken still chosen
    fireEvent.click(screen.getByLabelText("G1-2111 Majken"));
    fireEvent.click(screen.getByLabelText("G1-2111 Majken"));
    expect(screen.queryByLabelText("G1-2112 Saga")).toBeNull();
    expect(await fetched()).toEqual({
      ...AHEAD,
      nummer: ["G1-2111", "G1-2112"],
    });
    // still shown, so that the seller can take it off after the server's refusal
    fetchMock.mockReset();
    fireEvent.click(
      screen.getByLabelText("G1-2112 (finns inte längre i listan)"),
    );
    expect(screen.queryByLabelText(/^G1-2112/)).toBeNull();
    expect(await fetched()).toEqual({ ...AHEAD, nummer: ["G1-2111"] });
  });

  it("prints what the seller knows of the buyer and the day, after both questions", async () => {
    open(RABBITS, false);
    choose(/köparens namn och adress/, "Ja");
    fireEvent.change(screen.getByLabelText("Köparens namn"), {
      target: { value: "Olle Provberg" },
    });
    for (const [label, value] of [
      [/^Gatuadress/, "Byvägen 5"],
      [/^Postnummer/, "62254"],
      [/^Postort/, "Roma"],
    ] as const)
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    choose(/säljdagen/, "Ja");
    fireEvent.change(screen.getByLabelText("Säljdatum"), {
      target: { value: "2027-03-17" },
    });
    expect(await fetched()).toEqual({
      ...AHEAD,
      nummer: ["G1-2112"],
      kopare: {
        namn: "Olle Provberg",
        adress: "Byvägen 5, 622 54 Roma",
        nr: "",
      },
      datum: "2027-03-17",
    });
  });

  it("says at each question left unanswered what is missing, and moves there", async () => {
    // modern-web-guidance (forms): let the seller press the button and show what is missing, not a grey button
    open(RABBITS, false);
    expect(downloadButton().disabled).toBe(false);
    const buyer = screen.getByRole("radiogroup", {
      name: "Vet du köparens namn och adress?",
    });
    const day = screen.getByRole("radiogroup", { name: "Vet du säljdagen?" });
    for (const group of [buyer, day]) {
      expect(group.getAttribute("aria-required")).toBe("true");
    }
    fireEvent.click(downloadButton());
    const missing = screen.getAllByText("Svara Ja eller Nej.");
    expect(missing).toHaveLength(2);
    expect([buyer, day].map((g) => g.getAttribute("aria-describedby"))).toEqual(
      missing.map((m) => m.id),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(within(buyer).getByLabelText("Ja")),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    choose(/köparens namn och adress/, "Nej");
    expect(screen.getAllByText("Svara Ja eller Nej.")).toHaveLength(1);
    choose(/säljdagen/, "Nej");
    expect(screen.queryByText("Svara Ja eller Nej.")).toBeNull();
    expect(await fetched()).toEqual({ ...AHEAD, nummer: ["G1-2112"] });
  });

  it("stops at the one thing still missing, and moves there", async () => {
    open(RABBITS, false);
    const day = screen.getByRole("radiogroup", { name: "Vet du säljdagen?" });
    choose(/köparens namn och adress/, "Nej"); // only the day unanswered
    fireEvent.click(downloadButton());
    expect(screen.getAllByText("Svara Ja eller Nej.")).toHaveLength(1);
    await waitFor(() =>
      expect(document.activeElement).toBe(within(day).getByLabelText("Ja")),
    );
    choose(/säljdagen/, "Ja"); // answered, but the date left empty
    fireEvent.click(downloadButton());
    const date = screen.getByLabelText("Säljdatum");
    await waitFor(() => expect(document.activeElement).toBe(date));
    expect(
      screen.getByText(
        "Fyll i säljdatumet, eller välj Nej så fyller ni i det för hand.",
      ),
    ).toBeTruthy();
    choose(/köparens namn och adress/, "Ja"); // the buyer's name filled, the address not
    fireEvent.change(screen.getByLabelText("Köparens namn"), {
      target: { value: "Olle Provberg" },
    });
    fireEvent.change(date, { target: { value: "2027-03-17" } });
    fireEvent.click(downloadButton());
    const address = screen.getByLabelText(/^Gatuadress/);
    await waitFor(() => expect(document.activeElement).toBe(address));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("prints nothing on a Ja with the buyer or the day left empty, and says what to do", async () => {
    // Jonas 2026-12-08: a Ja is a promise that the sheet carries them; else Nej, and they are written by hand
    open(RABBITS, false);
    choose(/köparens namn och adress/, "Ja");
    choose(/säljdagen/, "Ja");
    fireEvent.change(screen.getByLabelText("Köparens namn"), {
      target: { value: "  " },
    });
    fireEvent.click(downloadButton());
    expect(
      await screen.findByText(
        "Fyll i köparens namn och postadress, eller välj Nej så fyller ni i dem för hand.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Fyll i säljdatumet, eller välj Nej så fyller ni i det för hand.",
      ),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    const name = screen.getByLabelText("Köparens namn");
    const address = screen.getByLabelText(/^Gatuadress/);
    for (const [label, value] of [
      [/^Gatuadress/, "Byvägen 5"],
      [/^Postnummer/, "62254"],
      [/^Postort/, "Roma"],
    ] as const)
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    // the address filled first: the name is the one field still empty
    expect(address.getAttribute("aria-invalid")).toBe("false");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    const message = screen.getByText(
      "Fyll i köparens namn och postadress, eller välj Nej så fyller ni i dem för hand.",
    );
    expect(name.getAttribute("aria-describedby")).toBe(message.id);
    fireEvent.change(name, { target: { value: "Olle Provberg" } });
    fireEvent.change(screen.getByLabelText("Säljdatum"), {
      target: { value: "2027-03-17" },
    });
    expect(screen.queryByText(/eller välj Nej så fyller ni i/)).toBeNull(); // filled in: the errors go
    expect(await fetched()).toMatchObject({
      kopare: { namn: "Olle Provberg", adress: "Byvägen 5, 622 54 Roma" },
      datum: "2027-03-17",
    });
  });

  it("shows the server's refusal instead of a broken file", async () => {
    open();
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ detail: "G1-2112 är rapporterad som död." }),
        { status: 400 },
      ),
    );
    fireEvent.click(downloadButton());
    expect((await screen.findByTestId("bevis-error")).textContent).toBe(
      "G1-2112 är rapporterad som död.",
    );
    expect(saved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("G1-2111 Majken")); // a new choice clears the old refusal
    expect(screen.queryByTestId("bevis-error")).toBeNull();
  });

  it("offers no download when no rabbit is chosen", () => {
    open();
    fireEvent.click(screen.getByLabelText("G1-2112 Saga"));
    expect(downloadButton().disabled).toBe(true);
  });

  it("stops at as many rabbits as one download takes", async () => {
    const many = Array.from({ length: MAX_RABBITS + 1 }, (_, i) => ({
      number: `G1-${3000 + i}`,
      name: null,
      alive: true,
    }));
    many[0].number = "G1-2112"; // the one the dialog opens with
    open(many);
    for (const r of many.slice(1, MAX_RABBITS))
      fireEvent.click(screen.getByLabelText(r.number));
    const last = screen.getByLabelText(many[MAX_RABBITS].number);
    expect((last as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("G1-3001")); // one fewer frees the rest again
    expect((last as HTMLInputElement).disabled).toBe(false);
    fireEvent.click(screen.getByLabelText("G1-3001"));
    expect((await fetched()).nummer).toHaveLength(MAX_RABBITS);
  });

  it("asks about the seller's contact while no choice is made in Min profil", async () => {
    contact(null);
    open();
    screen.getByText("070-000 00 00, kim@example.com");
    fireEvent.click(downloadButton()); // an answer first, said at the question
    const question = screen.getByRole("radiogroup", {
      name: /kontaktuppgifter/,
    });
    expect(question.getAttribute("aria-describedby")).toBe(
      screen.getByText("Svara Ja eller Nej.").id,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      screen.getByRole("link", { name: "Min profil" }).getAttribute("href"),
    ).toBe("/stamboken/profil");
    choose(/kontaktuppgifter/, "Ja");
    expect(await fetched()).toEqual({
      ...AHEAD,
      nummer: ["G1-2112"],
      kontakt: "ja",
    });
  });

  it("asks again when a refetch shows another account", () => {
    contact(null);
    herdQuery.mockReturnValue({
      data: { individuals: RABBITS },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const { rerender } = render(
      <SalesCertificateDialog
        open
        onClose={vi.fn()}
        herd="G1"
        individualNumber="G1-2112"
      />,
    );
    answerAhead();
    choose(/kontaktuppgifter/, "Ja");
    expect(downloadButton().disabled).toBe(false);
    // another login in the same browser: the contact now is another account's
    contactQuery.mockReturnValue({
      data: { kalla: "egen", show: null, kontakt: KONTAKT, saljare: 8 },
      isLoading: false,
    });
    rerender(
      <SalesCertificateDialog
        open
        onClose={vi.fn()}
        herd="G1"
        individualNumber="G1-2112"
      />,
    );
    expect(downloadButton().disabled).toBe(true);
    expect(
      (
        within(
          screen.getByRole("group", { name: /kontaktuppgifter/ }),
        ).getByLabelText("Ja") as HTMLInputElement
      ).checked,
    ).toBe(false);
  });

  it("blocks printing when a fetch answers for another account than the page's", () => {
    contactQuery.mockReturnValue({
      data: { kalla: "egen", show: true, kontakt: KONTAKT, saljare: 8 }, // another login, then a retry
      isLoading: false,
    });
    open();
    expect(downloadButton().disabled).toBe(true);
    screen.getByText(/Ladda om sidan/);
  });

  it("keeps the account it was opened for when a refresh changes the page's user", () => {
    herdQuery.mockReturnValue({
      data: { individuals: RABBITS },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const dialog = () => (
      <SalesCertificateDialog
        open
        onClose={vi.fn()}
        herd="G1"
        individualNumber="G1-2112"
      />
    );
    const { rerender } = render(dialog());
    answerAhead();
    expect(downloadButton().disabled).toBe(false);
    account.id = 8; // the page's user and the fetch both become another account
    contactQuery.mockReturnValue({
      data: { kalla: "egen", show: true, kontakt: KONTAKT, saljare: 8 },
      isLoading: false,
    });
    rerender(dialog());
    expect(downloadButton().disabled).toBe(true);
    screen.getByText(/Ladda om sidan/);
  });

  it("does not print without knowing whose certificate it is, and offers a retry", () => {
    const refetch = vi.fn();
    contactQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch,
    });
    open();
    expect(downloadButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("says what the choice in Min profil does, and asks nothing", () => {
    contact(false);
    open();
    screen.getByText(/Dina kontaktuppgifter står inte med på beviset/);
    expect(
      screen.queryByRole("group", { name: /kontaktuppgifter/ }),
    ).toBeNull();
    expect(downloadButton().disabled).toBe(false);
  });

  it("asks nothing for an organisation's or a household's contact, and says whose it is", () => {
    const shown = (kalla: string, show: boolean | null, kontakt = KONTAKT) =>
      contactQuery.mockReturnValue({
        data: { kalla, show, kontakt, saljare: 7 },
        isLoading: false,
      });
    shown("organisation", true);
    open();
    expect(contactQuery).toHaveBeenCalledWith("G1", expect.anything());
    screen.getByText("Organisationens kontaktuppgifter står med på beviset.");
    expect(
      screen.queryByRole("group", { name: /kontaktuppgifter/ }),
    ).toBeNull();
    expect(downloadButton().disabled).toBe(false);
    cleanup();
    shown("hushall", null, { phone: "", email: "", address: "" });
    open();
    screen.getByText(/be huvudmedlemmen tillåta det under sin profil/);
    expect(
      screen.queryByRole("group", { name: /kontaktuppgifter/ }),
    ).toBeNull();
    expect(downloadButton().disabled).toBe(false);
    cleanup();
    shown("hushall", true);
    open();
    screen.getByText(/Huvudmedlemmen har tillåtit det/);
  });

  it("asks nothing when there is no contact to print", () => {
    contact(null, { phone: "", email: "", address: "" });
    open();
    expect(screen.queryByTestId("bevis-contact")).toBeNull();
    expect(downloadButton().disabled).toBe(false);
  });

  it("says that a buyer who uses Stamboken needs no certificate", () => {
    open();
    screen.getByText(/Använder köparen Stamboken behövs inget bevis/);
  });

  it("sends the test environment to the real Stamboken", () => {
    mode.value = "demo";
    open(RABBITS, false);
    expect(herdQuery).toHaveBeenCalledWith(
      { herd: "G1", mode: "prod" },
      { skip: true, refetchOnMountOrArgChange: true },
    );
    expect(screen.queryByRole("button", { name: /Ladda ner/ })).toBeNull();
    screen.getByText(/i den riktiga Stamboken, inte i testmiljön/);
  });
});
