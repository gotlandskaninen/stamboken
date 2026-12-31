import "@testing-library/jest-dom/vitest";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import "@/i18n";
import { ContactPanel } from "@/components/marknad/ContactPanel.client";
import { LitterListing } from "@/components/marknad/LitterListing.client";
import { ListingForm } from "@/components/marknad/ListingForm.client";
import { ListingList } from "@/components/marknad/ListingList";
import { ListingView } from "@/components/marknad/ListingView";
import { MyListings } from "@/components/marknad/MyListings.client";
import { RabbitPhotos } from "@/components/individual/RabbitPhotos";
import type { LitterListingState, OwnListing } from "@/lib/marknad";
import { ModeProvider } from "@/lib/mode-context";
import { UserProvider } from "@/lib/user-context";
import {
  formKit,
  litter,
  litterAd,
  litterUnderlag,
  preview,
  viewer,
} from "./fixtures";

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
const photos = vi.hoisted(() => ({
  listPhotos: vi.fn(),
  addPhoto: vi.fn(),
  changePhoto: vi.fn(),
  removePhoto: vi.fn(),
  refreshRabbitPage: vi.fn(),
}));
vi.mock("@/components/individual/photo-actions", () => photos);
const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh }),
}));

const served = (data = {}) =>
  photos.listPhotos.mockResolvedValue({
    ok: true,
    data: {
      breeding_id: 12,
      photos: [],
      may_edit: true,
      max: 8,
      ...data,
    },
  });
served();

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  served();
});

const user = { id: 5, listings: "prod" } as never;
const wrap = (ui: React.ReactNode, who = user) =>
  render(
    <ModeProvider mode="prod">
      <UserProvider user={who}>{ui}</UserProvider>
    </ModeProvider>,
  );

const state = (over: Partial<LitterListingState>): LitterListingState => ({
  state: "kan",
  id: null,
  expires_at: null,
  mine: false,
  advertiser_name: null,
  ...over,
});

describe("the litter's card in Kullar och parningar", () => {
  const card = (over: Partial<LitterListingState>, expanded = true) =>
    wrap(
      <LitterListing
        listing={state(over)}
        breedingId={12}
        expanded={expanded}
      />,
    );

  it("offers to advertise the litter, without opening the card", async () => {
    card({ state: "kan" }, false);
    expect(
      screen.getByRole("link", { name: "Annonsera kullen" }),
    ).toHaveAttribute("href", "/stamboken/annonser/ny?kull=12");
    expect(photos.listPhotos).not.toHaveBeenCalled();
  });

  it("shows the litter's photos when the card is open", async () => {
    card({ state: "kan" });
    expect(
      await screen.findByRole("button", { name: "Lägg till bilder" }),
    ).toBeInTheDocument();
    expect(photos.listPhotos).toHaveBeenCalledWith(12, "prod");
  });

  it("goes on with a draft", () => {
    card({ state: "utkast", id: 9, mine: true });
    expect(
      screen.getByRole("link", { name: "Fortsätt på annonsen" }),
    ).toHaveAttribute("href", "/stamboken/annonser/9");
  });

  it("shows the advertiser's ad and its last day", () => {
    card({
      state: "publik",
      id: 9,
      mine: true,
      expires_at: "2027-03-01T10:00:00+00:00",
    });
    expect(screen.getByText("Annonserad till 1 mars 2027")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Se annonsen" })).toHaveAttribute(
      "href",
      "/annonser/9",
    );
    expect(
      screen.getByRole("link", { name: "Ändra annonsen" }),
    ).toHaveAttribute("href", "/stamboken/annonser/9");
  });

  it("names who advertises for another of the herd, without Ändra", () => {
    card({
      state: "publik",
      id: 9,
      advertiser_name: "Kim",
      expires_at: "2027-03-01T10:00:00+00:00",
    });
    expect(screen.getByText("Annonsen står på Kim.")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Ändra annonsen" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    [["father"], /^Kullen saknar far och kan inte annonseras/],
    [["mother"], /^Kullen saknar mor och kan inte annonseras/],
    [["mother", "father"], /^Kullen saknar mor och far och kan inte/],
    [["born"], "Rätta kullens födelsedatum, så kan du annonsera den."],
  ])("says what a litter without %s needs", (saknar, text) => {
    card({ state: "saknar", saknar: saknar as never });
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("says nothing on a closed card", () => {
    const lacks = { state: "saknar", saknar: ["father"] } as never;
    expect(card(lacks, false).container).toHaveTextContent("");
  });

  it("says what a draft lacks", () => {
    card({ state: "utkast", id: 9, mine: true, saknar: ["father"] as never });
    expect(screen.getByText(/^Kullen saknar far/)).toBeInTheDocument();
  });

  it("leads back to the herd it was opened from", () => {
    wrap(
      <LitterListing
        listing={state({})}
        breedingId={12}
        herd="G1274"
        expanded={false}
      />,
    );
    expect(
      screen.getByRole("link", { name: "Annonsera kullen" }),
    ).toHaveAttribute("href", "/stamboken/annonser/ny?kull=12&herd=G1274");
  });

  it.each([
    ["a litter with nothing to sell", ["kits"]],
    ["an old litter without parents", ["mother", "father", "kits"]],
  ])("has only the photos on %s", async (_, saknar) => {
    card({ state: "saknar", saknar: saknar as never });
    expect(
      await screen.findByRole("button", { name: "Lägg till bilder" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Kullen saknar/)).not.toBeInTheDocument();
  });

  it.each([
    ["kits", "Det finns inga ungar till salu.", 0],
    [
      "father",
      "Kullen saknar far. Genbanksansvarig hjälper dig att rätta kullen.",
      1,
    ],
  ])("says why an ad rests without %s", (lacking, why, links) => {
    card({
      state: "vilar",
      id: 9,
      mine: true,
      expires_at: "2027-03-01T10:00:00+00:00",
      saknar: [lacking] as never,
    });
    expect(
      screen.getByText("Annonsen visas inte just nu."),
    ).toBeInTheDocument();
    expect(screen.getByText(why)).toBeInTheDocument();
    // without kits its page would say "0 ungar till salu"
    expect(screen.queryAllByRole("link", { name: "Se annonsen" })).toHaveLength(
      links,
    );
  });

  it("says why when the kits in the ad are gone but the litter has others", () => {
    card({
      state: "vilar",
      id: 9,
      mine: true,
      expires_at: "2027-03-01T10:00:00+00:00",
    });
    expect(
      screen.getByText("Ungarna i annonsen är inte till salu längre."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Se annonsen" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Ändra annonsen" }),
    ).toBeInTheDocument();
  });

  it("says why the account may not advertise, and offers nothing", () => {
    card({ state: "ej_kopplad" });
    expect(
      screen.getByText(/inte till ett aktivt medlemskap/),
    ).toBeInTheDocument();
    cleanup();
    card({ state: "ingen_ratt" });
    expect(screen.getByText(/får inte annonsera/)).toBeInTheDocument();
    expect(photos.listPhotos).not.toHaveBeenCalled();
  });

  it.each([
    ["the flag off", { id: 5 }],
    ["the other mode", { id: 5, listings: "demo" }],
  ])("shows nothing with %s", (_, who) => {
    const { container } = wrap(
      <LitterListing listing={state({})} breedingId={12} expanded />,
      who as never,
    );
    expect(container).toHaveTextContent("");
  });

  it("keeps its clicks from the card around it", () => {
    const toggle = vi.fn();
    wrap(
      <div onClick={toggle}>
        <LitterListing listing={state({})} breedingId={12} expanded={false} />
      </div>,
    );
    fireEvent.click(screen.getByRole("link", { name: "Annonsera kullen" }));
    expect(toggle).not.toHaveBeenCalled();
  });
});

describe("a litter's photos", () => {
  const shown = () => wrap(<RabbitPhotos litterId={12} mayEdit />);

  it("says where they belong, not that they follow a sale", async () => {
    shown();
    await screen.findByRole("button", { name: "Lägg till bilder" });
    fireEvent.change(screen.getByTestId("photo-files"), {
      target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] },
    });
    expect(
      screen.getByText(
        "Bilderna hör till kullen och stannar på kullen. Alla kan se de bilder som har valts i kullens annons. Fotografens namn ser bara inloggade medlemmar.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/nya ägaren/)).not.toBeInTheDocument();
  });

  it("reads a litter's list and names its pictures after it", async () => {
    served({ photos: [{ id: "p1", first: true }] });
    shown();
    expect(
      await screen.findByAltText("Bild 1 av 1 på kullen"),
    ).toBeInTheDocument();
  });

  it("has no profile photo, only one that is shown first", async () => {
    served({ photos: [{ id: "p1", first: true }, { id: "p2" }] });
    shown();
    fireEvent.click(
      await screen.findByRole("button", { name: /^Visa bild 1.*Först$/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Visa bild 2/ }));
    expect(
      await screen.findByRole("button", { name: "Visa först" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/rofilbild/)).not.toBeInTheDocument();
  });

  it("says that the litter is full", async () => {
    served({
      photos: Array.from({ length: 8 }, (_, i) => ({ id: `p${i}` })),
    });
    shown();
    expect(
      await screen.findByText(
        "Kullen har åtta bilder. Ta bort en om du vill lägga till en ny.",
      ),
    ).toBeInTheDocument();
  });
});

describe("the form of a litter's ad", () => {
  const form = (
    underlag = litterUnderlag(),
    props: Partial<React.ComponentProps<typeof ListingForm>> = {},
  ) =>
    wrap(
      <ListingForm account={5} host="prod" underlag={underlag} {...props} />,
    );
  const see = () =>
    act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Förhandsgranska" }));
    });
  const ok = () => {
    actions.createListing.mockResolvedValue({
      ok: true,
      id: 9,
      state: "utkast",
      updated_at: "x",
    });
    actions.previewListing.mockResolvedValue({ ok: true, ...preview() });
  };
  const kits = () =>
    within(
      screen.getByRole("group", { name: "Vilka ungar är till salu?" }),
    ).getAllByRole("checkbox") as HTMLInputElement[];

  it("sends the ticked kits of the litter, and neither rabbits nor the number's tick", async () => {
    ok();
    form(
      litterUnderlag([
        formKit(3),
        formKit(4, { sex: null, color: null, label: "Lilla" }),
        formKit(5, { fate: "kept_unregistered", preselected: false }),
        formKit(6, { fate: "died", selectable: false, preselected: false }),
      ]),
    );
    expect(kits().map((box) => box.checked)).toEqual([true, true, false]);
    expect(screen.getByText("Oklart om hona eller hane")).toBeInTheDocument();
    expect(
      screen.getByText(/Skriv inte köparens namn där/),
    ).toBeInTheDocument();
    // the roster's place and name, to tell kits that are alike from each other
    expect(kits()[1]).toHaveAccessibleName(/^Unge 4, Lilla/);
    expect(screen.getByText(/^Född 2 november 2026/)).toBeInTheDocument();
    expect(
      screen.getByText("Enligt kullistan ska du behålla den."),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Pris i kronor per unge (om du vill)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Ungarna får intyg innan de säljs."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Visa individnumret för alla"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/ungarnas namn\/märkning, kön och färg/),
    ).toBeInTheDocument();
    await see();
    const sent = actions.createListing.mock.calls[0][1];
    expect(sent).toMatchObject({ litter: 12, kits: [3, 4] });
    expect(sent).not.toHaveProperty("individuals");
    expect(sent).not.toHaveProperty("show_number");
  });

  it.each([1, 12])("lists a litter with %i kits", (n) => {
    form(litterUnderlag(Array.from({ length: n }, (_, i) => formKit(i + 1))));
    expect(kits()).toHaveLength(n);
  });

  it("keeps the text and drops a kit that was registered meanwhile", async () => {
    actions.createListing.mockResolvedValue({
      ok: false,
      status: 400,
      field: "kits",
      error: "Du kan bara välja ungar i kullen som är till salu.",
    });
    const view = form();
    fireEvent.change(screen.getByLabelText("Berätta om ungarna"), {
      target: { value: "Fina ungar" },
    });
    await see();
    expect(refresh).toHaveBeenCalled();
    view.rerender(
      <ModeProvider mode="prod">
        <UserProvider user={user}>
          <ListingForm
            account={5}
            host="prod"
            underlag={litterUnderlag([
              formKit(3),
              formKit(4, { selectable: false, preselected: false }),
            ])}
          />
        </UserProvider>
      </ModeProvider>,
    );
    expect(kits()).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("till salu");
    expect(screen.getByLabelText("Berätta om ungarna")).toHaveValue(
      "Fina ungar",
    );
    ok();
    await see();
    expect(actions.createListing.mock.calls[1][1].kits).toEqual([3]);
  });

  it("asks for a kit before anything is saved", async () => {
    ok();
    form(litterUnderlag([formKit(3, { preselected: false })]));
    await see();
    expect(screen.getByRole("alert")).toHaveTextContent("Välj minst en unge.");
    expect(actions.createListing).not.toHaveBeenCalled();
    fireEvent.click(kits()[0]);
    await see();
    expect(actions.createListing.mock.calls[0][1].kits).toEqual([3]);
  });

  it("keeps the refusal on the page when the draft was just made", async () => {
    ok();
    actions.previewListing.mockResolvedValue({
      ok: false,
      status: 409,
      field: "kits",
      error: "Välj minst en unge.",
    });
    form();
    await see();
    expect(window.location.pathname).toBe("/stamboken/annonser/9");
    expect(screen.getByRole("alert")).toHaveTextContent("Välj minst en unge.");
    // the address is the draft's now: a refresh would open its page, without the text
    expect(refresh).not.toHaveBeenCalled();
  });

  it("says at the kits that the litter lacks a father", async () => {
    actions.createListing.mockResolvedValue({
      ok: false,
      status: 400,
      field: "litter",
      error: "Far saknas. Genbanksansvarig hjälper dig att rätta kullen.",
    });
    form();
    await see();
    expect(
      screen.getByRole("group", { name: "Vilka ungar är till salu?" })
        .parentElement,
    ).toHaveTextContent("Far saknas.");
  });

  it("goes back to the litter's card in the same herd", () => {
    form(litterUnderlag(), { backHerd: "G9002" });
    expect(screen.getByRole("link", { name: "Avbryt" })).toHaveAttribute(
      "href",
      "/stamboken/min-besattning?tab=breeding&breeding=12&herd=G9002",
    );
  });

  it("opens a saved ad with its own ticks, and sends them back", async () => {
    actions.previewListing.mockResolvedValue({ ok: true, ...preview() });
    actions.updateListing.mockResolvedValue({
      ok: true,
      updated_at: "y",
    });
    form(litterUnderlag([formKit(3), formKit(4), formKit(5)]), {
      ad: {
        id: 9,
        state: "publik",
        updated_at: "x",
        fields: {
          litter: 12,
          kits: [4],
          body: "Tama.",
          town: "Visby",
          region: "Gotland",
          price: 300,
          audience: "medlem",
          show_phone: false,
          show_email: false,
          koharen: false,
        },
      },
    });
    expect(kits().map((box) => box.checked)).toEqual([false, true, false]);
    fireEvent.click(kits()[0]);
    await see();
    expect(actions.previewListing).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ litter: 12, kits: [4, 3], price: 300 }),
    );
  });

  it("keeps its own draft, apart from the rabbit with the same id", () => {
    form();
    fireEvent.change(screen.getByLabelText("Berätta om ungarna"), {
      target: { value: "Fina ungar" },
    });
    expect(sessionStorage.getItem("marknad:5:prod:kull12")).toContain(
      "Fina ungar",
    );
  });
});

describe("what a reader gets of a litter's ad", () => {
  const view = (ad = litterAd()) =>
    wrap(<ListingView listing={ad} contact={null} onTestHost={false} />);

  it("shows the litter, its kits and its parents", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27") });
    view();
    vi.useRealTimers();
    expect(screen.getByText(/400 kr per unge/)).toBeInTheDocument();
    expect(
      screen.getByText(
        "Född 2 november 2026, 7 veckor. 7 ungar föddes, 2 är till salu.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("2 ungar till salu")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Ungar till salu" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "Unge 1, BusenHona, viltgrå",
      "Unge 3Oklart om hona eller hane",
    ]);
    expect(screen.getByText("Alva")).toBeInTheDocument();
    expect(screen.getByText("Bertil")).toBeInTheDocument();
    expect(
      screen.getByText("Ungarna får intyg innan de säljs."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: /Kull efter Alva och Bertil/ }),
    ).toBeInTheDocument();
  });

  it.each([
    ["2026-12-13", true], // 41 days old
    ["2026-12-14", false],
  ])("on %s, says when the kits may move: %s", (today, says) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${today}T12:00:00Z`) });
    view();
    vi.useRealTimers();
    const text =
      "Ungarna kan flytta tidigast 14 december 2026, när de är 6 veckor.";
    expect(!!screen.queryByText(text)).toBe(says);
  });

  it("says one kit, and leaves out an unknown litter size", () => {
    view(
      litterAd({
        litter: litter({
          size: undefined,
          kits: [
            {
              position: 9,
              label: null,
              sex: "male",
              color: "mycket mörk viltgrå",
            },
          ],
          father: null,
        }),
      }),
    );
    expect(screen.getByText("1 unge till salu")).toBeInTheDocument();
    expect(screen.queryByText(/föddes/)).not.toBeInTheDocument();
    expect(screen.getByText("Okänd")).toBeInTheDocument();
  });

  it("is in the list with its first photo and the number to sell", () => {
    wrap(<ListingList listings={[litterAd()]} onTestHost={false} />);
    expect(
      screen.getByRole("img", { name: "Bild på Kull efter Alva och Bertil" }),
    ).toHaveAttribute("src", expect.stringContaining("/bild/l1"));
    expect(
      screen.getByText("gotlandskanin, 2 ungar till salu i Testby"),
    ).toBeInTheDocument();
    expect(screen.getByText("400 kr per unge")).toBeInTheDocument();
    expect(screen.getByText(/^Ålder: /)).toBeInTheDocument();
  });

  it("asks the buyer to meet the kits", () => {
    wrap(
      <ContactPanel
        litter
        listingId={7}
        breed="gotlandskanin"
        audience="alla"
        viewer={viewer()}
        account="ingen"
        sender={null}
        canChangeEmail={false}
        rabbits={0}
      />,
    );
    expect(
      screen.getByText("Träffa ungarna, och gärna mamman, innan du betalar."),
    ).toBeInTheDocument();
  });

  it("speaks of the kits to who may not write", () => {
    wrap(
      <ContactPanel
        litter
        listingId={7}
        breed="gotlandskanin"
        audience="besattning"
        viewer={viewer({ may_contact: false })}
        account="ingen"
        sender={null}
        canChangeEmail={false}
        rabbits={0}
      />,
    );
    expect(screen.getByText(/ungarna kommer till/)).toBeInTheDocument();
    expect(screen.queryByText(/kaninen/)).not.toBeInTheDocument();
  });
});

describe("Mina annonser", () => {
  const row = (reason: OwnListing["reason"]) =>
    wrap(
      <MyListings
        account={5}
        host="prod"
        listings={[
          {
            id: 9,
            kind: "salj",
            title:
              "Kull efter G1-24001 Alva och G1-24002, född 2 november 2026",
            ended_note: null,
            state: "vilar",
            reason,
            extendable: false,
            expires_at: "2027-03-01T10:00:00+00:00",
            advertiser_name: "Kim",
            mine: true,
          },
        ]}
      />,
    );

  it.each([
    ["kull_slut", "Det finns inga ungar till salu. Ingen annan ser annonsen."],
    [
      "kull_ofullstandig",
      "Kullen saknar mor, far eller födelsedatum. Genbanksansvarig hjälper dig att rätta kullen.",
    ],
  ])("says why a litter's ad rests: %s", async (reason, text) => {
    row(reason as OwnListing["reason"]);
    expect(screen.getByText(text)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Ändra" })).toBeInTheDocument(),
    );
  });
});
