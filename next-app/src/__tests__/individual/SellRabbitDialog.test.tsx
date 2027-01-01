import React from "react";
import { describe, it, expect, afterEach, vi, beforeAll } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";
import { SellRabbitDialog } from "@/components/individual/SellRabbitDialog";
import type { GenebankHerd } from "@/utils/saleRules";

const { findBuyerMember } = vi.hoisted(() => ({ findBuyerMember: vi.fn() }));
vi.mock("@/components/individual/buyerMemberActions", () => ({
  findBuyerMember,
}));

beforeAll(async () => {
  await import("@/i18n");
});

afterEach(cleanup);

const HERDS: GenebankHerd[] = [
  { herd: "G1", herd_name: "Egna", is_active: true },
  { herd: "G2", herd_name: "Grannen", is_active: true },
  { herd: "GX1", herd_name: null, is_active: true },
];

function dialog(
  props: Partial<React.ComponentProps<typeof SellRabbitDialog>> = {},
) {
  return (
    <LocalizationProvider dateAdapter={AdapterDateFns}>
      <SellRabbitDialog
        open
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        loadHerds={async () => ({ success: true as const, herds: HERDS })}
        individualName="Majken"
        individualNumber="G1-2111"
        currentHerd={{ herd: "G1", herd_name: "Egna" }}
        birthDate="2021-02-01"
        herdTracking={[{ date: "2021-02-01" }]}
        isRegistered
        isSaving={false}
        {...props}
      />
    </LocalizationProvider>
  );
}

function renderDialog(isRegistered: boolean, onConfirm = vi.fn()) {
  render(dialog({ isRegistered, onConfirm }));
  return onConfirm;
}

async function openHerdOptions() {
  const input = screen.getByRole("combobox");
  fireEvent.mouseDown(input);
  return screen.findAllByRole("option");
}

describe("SellRabbitDialog", () => {
  it("opens the sales certificate from the sale, and says when none is needed (#340)", () => {
    const onPrintCertificate = vi.fn();
    render(dialog({ onPrintCertificate }));
    screen.getByText(/Använder köparen Stamboken behövs inget bevis/);
    fireEvent.click(
      screen.getByRole("button", { name: "Skriv ut försäljningsbevis" }),
    );
    expect(onPrintCertificate).toHaveBeenCalledOnce();
  });

  it("does not mention the certificate where none can be printed", () => {
    render(dialog());
    expect(screen.queryByTestId("sell-certificate")).toBeNull();
  });

  it("shows the title and offers other herds, not the current one", async () => {
    renderDialog(true);
    expect(screen.getByText("Sälj Majken")).toBeTruthy();
    const options = await openHerdOptions();
    expect(options.map((o) => o.textContent)).toEqual([
      "GX1 – Utanför genbanken",
      "G2 – Grannen",
    ]);
  });

  it("limits an unregistered rabbit to the outside-genebank herd", async () => {
    renderDialog(false);
    const options = await openHerdOptions();
    expect(options.map((o) => o.textContent)).toEqual([
      "GX1 – Utanför genbanken",
    ]);
  });

  it("submits herd and ISO date after choosing a herd and acknowledging", async () => {
    const onConfirm = renderDialog(true);
    const options = await openHerdOptions();
    fireEvent.click(options[1]);
    const confirm = screen.getByRole("button", {
      name: "Bekräfta försäljning",
    });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() =>
      expect((confirm as HTMLButtonElement).disabled).toBe(false),
    );
    expect(screen.getByTestId("sell-summary").textContent).toContain(
      "G2 – Grannen",
    );
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0][0]).toBe("G2");
    expect(onConfirm.mock.calls[0][1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("starts from a purchase notice's buyer herd and date, and still asks for the acknowledgement", async () => {
    const onConfirm = vi.fn();
    render(dialog({ onConfirm, initial: { herd: "G2", date: "2025-05-14" } }));
    await waitFor(() =>
      expect(screen.getByTestId("sell-summary").textContent).toContain(
        "G2 – Grannen",
      ),
    );
    fireEvent.click(screen.getByRole("checkbox"));
    const confirm = screen.getByRole("button", {
      name: "Bekräfta försäljning",
    });
    await waitFor(() =>
      expect((confirm as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(confirm);
    expect(onConfirm.mock.calls[0].slice(0, 2)).toEqual(["G2", "2025-05-14"]);
  });

  it("leaves the herd unchosen when the notice names one the picker does not offer", async () => {
    render(dialog({ initial: { herd: "G1", date: "2025-05-14" } })); // the seller's own herd
    await openHerdOptions();
    expect(screen.queryByTestId("sell-summary")).toBeNull();
  });

  describe("what happens to the photos (#703)", () => {
    const ANY =
      /följer med till den nya ägaren|Köparen får inte bild|på kaninens sida i Stamboken/;
    async function sell(
      photos: number,
      herd?: "G2" | "GX1",
      kind?: RegExp,
      props: Partial<React.ComponentProps<typeof SellRabbitDialog>> = {},
    ) {
      const countPhotos = vi.fn(async () => photos);
      render(dialog({ countPhotos, ...props }));
      await waitFor(() => expect(countPhotos).toHaveBeenCalled());
      const options = await openHerdOptions();
      if (!herd) return;
      fireEvent.click(options[herd === "GX1" ? 0 : 1]);
      if (kind) fireEvent.click(screen.getByRole("radio", { name: kind }));
    }
    const member = { memberLookup: { genebankId: 1, reader: true } };

    it.each([
      [
        "a herd in the association",
        "G2",
        undefined,
        "Kaninens 3 bilder följer med till den nya ägaren, som får använda dem i Stamboken och i sina annonser. Ta bort dem du inte vill lämna över innan du säljer. Har någon annan tagit en bild behöver du ha fått ja av den personen.",
        "Kaninens bild följer med till den nya ägaren, som får använda den i Stamboken och i sina annonser. Ta bort den innan du säljer om du inte vill lämna över den. Har någon annan tagit bilden behöver du ha fått ja av den personen.",
      ],
      [
        "a buyer outside the association",
        "GX1",
        /ingen e-post/,
        "Köparen får inte bilderna. De ligger kvar på kaninens sida i Stamboken.",
        "Köparen får inte bilden. Den ligger kvar på kaninens sida i Stamboken.",
      ],
      [
        "a member without a herd",
        "GX1",
        /Medlem utan besättning/,
        "Bilderna ligger kvar på kaninens sida i Stamboken. Startar köparen en besättning och kaninen flyttas dit följer de med.",
        "Bilden ligger kvar på kaninens sida i Stamboken. Startar köparen en besättning och kaninen flyttas dit följer den med.",
      ],
    ] as const)("%s", async (_, herd, kind, many, single) => {
      await sell(3, herd, kind, member);
      expect(screen.getByText(many)).toBeTruthy();
      expect(screen.getAllByText(ANY)).toHaveLength(1);
      cleanup();
      await sell(1, herd, kind, member);
      expect(screen.getByText(single)).toBeTruthy();
      expect(screen.getAllByText(ANY)).toHaveLength(1);
    });

    it("says nothing once the member chosen turns out to have a herd", async () => {
      findBuyerMember.mockResolvedValue({
        ok: true,
        items: [
          {
            member_id: 7,
            name: "Anna T.",
            herds: [{ genebank_id: 1, herd: "G2" }],
          },
        ],
      });
      await sell(3, "GX1", /Medlem utan besättning/, {
        memberLookup: { genebankId: 1, reader: false },
      });
      expect(screen.getByText(ANY)).toBeTruthy();
      fireEvent.change(screen.getByLabelText("Medlemsnummer"), {
        target: { value: "7" },
      });
      fireEvent.change(screen.getByLabelText("Efternamn"), {
        target: { value: "Testsson" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Hitta medlemmen" }));
      await screen.findByText("Anna T.");
      expect(screen.queryByText(ANY)).toBeNull();
    });

    it.each([
      ["no buyer yet", 3, undefined, {}],
      ["no kind of buyer yet", 3, "GX1", {}],
      ["no photos, or none that could be counted", 0, "G2", {}],
      ["a move to the seller's own herd", 3, "G2", { ownHerds: ["G1", "G2"] }],
    ] as const)("says nothing: %s", async (_, photos, herd, props) => {
      await sell(photos, herd, undefined, props as object);
      expect(screen.queryByText(ANY)).toBeNull();
    });
  });

  describe("buyer outside the association", () => {
    const CONSENT =
      "Köparen har kryssat ja: föreningen får spara e-post och telefon så länge köparen har kaninen";
    const OPTIN =
      "Köparen har kryssat ja: föreningen får kontakta köparen om medlemskap";

    afterEach(() => vi.useRealTimers());

    // The buyer's choice follows the sale's year (#273): before 2026 e-mail or none,
    // 2026 and later the bevis too (the way without one stays open after 2027, #501).
    async function chooseOutside(
      onConfirm = vi.fn(),
      canResellOutside = false,
      mode: "epost" | "utan" | "bevis" = "epost",
      today = mode === "bevis" ? "2028-03-01" : "2026-12-31",
    ) {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(`${today}T12:00:00Z`));
      render(dialog({ onConfirm, canResellOutside }));
      const options = await openHerdOptions();
      fireEvent.click(options[0]); // GX1
      if (mode === "bevis")
        fireEvent.click(screen.getByRole("radio", { name: "Ja" }));
      if (mode === "epost")
        fireEvent.click(
          screen.getByRole("radio", { name: "Nej, men köparen har e-post" }),
        );
      if (mode === "utan")
        fireEvent.click(
          screen.getByRole("radio", {
            name: "Nej, och köparen har ingen e-post: såld utanför genbanken",
          }),
        );
      return onConfirm;
    }
    const type = (label: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const confirmButton = () =>
      screen.getByRole("button", {
        name: "Bekräfta försäljning",
      }) as HTMLButtonElement;
    const acknowledge = () =>
      fireEvent.click(
        screen.getByRole("checkbox", { name: /Jag har tagit del/ }),
      );

    it("asks for name and town only for the outside herd", async () => {
      render(dialog());
      const options = await openHerdOptions();
      fireEvent.click(options[1]); // G2
      expect(screen.queryByLabelText(/Köparens namn/)).toBeNull();
      fireEvent.mouseDown(screen.getByRole("combobox"));
      fireEvent.click((await screen.findAllByRole("option"))[0]);
      expect(
        screen.getByText("Fick köparen försäljningsbeviset?"),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole("radio", { name: "Ja" }));
      expect(screen.getByLabelText(/Köparens namn/)).toBeTruthy();
      expect(screen.getByLabelText(/^Postort/)).toBeTruthy();
    });

    it("offers the bevis in 2026, with three options", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
      render(dialog());
      const options = await openHerdOptions();
      fireEvent.click(options[0]); // GX1
      expect(
        screen.getByText("Fick köparen försäljningsbeviset?"),
      ).toBeTruthy();
      expect(
        screen
          .getAllByRole("radio")
          .map((r) => r.closest("label")?.textContent),
      ).toEqual([
        "Ja",
        "Nej, men köparen har e-post",
        "Nej, och köparen har ingen e-post: såld utanför genbanken",
      ]);
    });

    it("asks 'Har köparen e-post?' for a 2025 sale", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2025-05-14T12:00:00Z"));
      render(dialog());
      fireEvent.click((await openHerdOptions())[0]); // GX1
      expect(screen.getByText("Har köparen e-post?")).toBeTruthy();
      expect(screen.getAllByRole("radio")).toHaveLength(2);
    });

    it("requires name, town, address and e-mail before an owner can confirm the sale", async () => {
      await chooseOutside();
      acknowledge();
      expect(confirmButton().disabled).toBe(true);
      type(/Köparens namn/, "Anna Köpare");
      expect(confirmButton().disabled).toBe(true);
      type(/^Postort/, "Visby");
      expect(confirmButton().disabled).toBe(true);
      type(/^Gatuadress/, "Väg 1");
      type(/^Postnummer/, "623 55");
      expect(confirmButton().disabled).toBe(true);
      type(/^E-post/, "anna@example.org");
      await waitFor(() => expect(confirmButton().disabled).toBe(false));
    });

    it("sends the e-mail buyer as notice_only", async () => {
      const onConfirm = await chooseOutside();
      type(/Köparens namn/, " Anna Köpare ");
      type(/^Postort/, "Visby");
      type(/^Gatuadress/, "Väg 1");
      type(/^Postnummer/, "623 55");
      type(/^E-post/, "anna@example.org");
      acknowledge();
      await waitFor(() => expect(confirmButton().disabled).toBe(false));
      fireEvent.click(confirmButton());
      expect(onConfirm).toHaveBeenCalledWith("GX1", expect.any(String), {
        name: "Anna Köpare",
        town: "Visby",
        postal_address: "Väg 1, 623 55 Visby",
        email: "anna@example.org",
        notice_only: true,
      });
    });

    it("sends not_recorded and asks for no fields when the buyer has no e-mail", async () => {
      const onConfirm = await chooseOutside(vi.fn(), false, "utan");
      expect(screen.queryByLabelText(/Köparens namn/)).toBeNull();
      acknowledge();
      await waitFor(() => expect(confirmButton().disabled).toBe(false));
      fireEvent.click(confirmButton());
      expect(onConfirm).toHaveBeenCalledWith("GX1", expect.any(String), {
        not_recorded: true,
      });
    });

    it("asks from 2027 why there is no bevis, before the sale can be confirmed (#501)", async () => {
      const onConfirm = await chooseOutside(
        vi.fn(),
        false,
        "utan",
        "2027-01-01",
      );
      acknowledge();
      expect(confirmButton().disabled).toBe(true);
      type(/^Varför saknas försäljningsbeviset/, "aldrig_skrivet");
      await waitFor(() => expect(confirmButton().disabled).toBe(false));
      fireEvent.click(confirmButton());
      expect(onConfirm).toHaveBeenCalledWith("GX1", "2027-01-01", {
        not_recorded: true,
        no_proof_reason: "aldrig_skrivet",
      });
    });

    it("keeps the choice from 2028, and shows the proof note after Ja", async () => {
      await chooseOutside(vi.fn(), false, "bevis");
      expect(screen.getAllByRole("radio")).toHaveLength(3);
      expect(
        screen.getByText(
          "Ge köparen försäljningsbeviset. Där står föreningens information till köparen.",
        ),
      ).toBeTruthy();
    });

    it("lets a manager confirm without the address (old papers)", async () => {
      await chooseOutside(vi.fn(), true, "bevis");
      acknowledge();
      type(/Köparens namn/, "Anna Köpare");
      type(/^Postort/, "Visby");
      await waitFor(() => expect(confirmButton().disabled).toBe(false));
    });

    it("shows the address always, e-mail and phone only after a yes", async () => {
      await chooseOutside(vi.fn(), false, "bevis");
      const labels: [string, RegExp][] = [
        ["Gatuadress", /^Gatuadress/],
        ["E-post", /^E-post/],
        ["Telefon", /^Telefon/],
      ];
      const shown = () =>
        labels
          .filter(([, label]) => screen.queryByLabelText(label) !== null)
          .map(([name]) => name);
      expect(shown()).toEqual(["Gatuadress"]);
      fireEvent.click(screen.getByRole("checkbox", { name: OPTIN }));
      expect(shown()).toEqual(["Gatuadress", "E-post", "Telefon"]);
      fireEvent.click(screen.getByRole("checkbox", { name: OPTIN }));
      fireEvent.click(screen.getByRole("checkbox", { name: CONSENT }));
      expect(shown()).toEqual(["Gatuadress", "E-post", "Telefon"]);
    });

    it("sends the buyer, without fields hidden by an unticked box", async () => {
      const onConfirm = await chooseOutside(vi.fn(), false, "bevis");
      type(/Köparens namn/, " Anna Köpare ");
      type(/^Postort/, "Visby");
      type(/^Gatuadress/, "Väg 1"); // no yes needed for the address
      type(/^Postnummer/, "623 55");
      fireEvent.click(screen.getByRole("checkbox", { name: CONSENT }));
      type(/E-post/, "anna@example.org");
      type(/^Telefon/, "0700000000");
      fireEvent.click(screen.getByRole("checkbox", { name: CONSENT })); // takes it back
      fireEvent.click(screen.getByRole("checkbox", { name: OPTIN }));
      acknowledge();
      await waitFor(() => expect(confirmButton().disabled).toBe(false));
      fireEvent.click(confirmButton());
      expect(onConfirm).toHaveBeenCalledWith("GX1", expect.any(String), {
        name: "Anna Köpare",
        town: "Visby",
        contact_consent: false,
        membership_optin: true,
        postal_address: "Väg 1, 623 55 Visby",
        email: "anna@example.org",
        phone: "0700000000",
      });
    });

    it("drops e-mail and phone when both boxes are unticked, keeps the address", async () => {
      const onConfirm = await chooseOutside(vi.fn(), false, "bevis");
      type(/Köparens namn/, "Anna Köpare");
      type(/^Postort/, "Visby");
      type(/^Gatuadress/, "Väg 1");
      type(/^Postnummer/, "623 55");
      fireEvent.click(screen.getByRole("checkbox", { name: CONSENT }));
      type(/E-post/, "anna@example.org");
      type(/^Telefon/, "0700000000");
      fireEvent.click(screen.getByRole("checkbox", { name: CONSENT })); // takes it back, no other yes
      acknowledge();
      await waitFor(() => expect(confirmButton().disabled).toBe(false));
      fireEvent.click(confirmButton());
      const sent = onConfirm.mock.calls[0][2];
      expect(sent).toMatchObject({
        postal_address: "Väg 1, 623 55 Visby",
        contact_consent: false,
        membership_optin: false,
      });
      expect(sent.email ?? "").toBe("");
      expect(sent.phone ?? "").toBe("");
    });

    it("offers GX1 again for a rabbit already in GX1, to a manager only", async () => {
      const inGx1 = { currentHerd: { herd: "GX1", herd_name: null } };
      const { unmount } = render(dialog(inGx1));
      expect((await openHerdOptions()).map((o) => o.textContent)).not.toContain(
        "GX1 – Utanför genbanken",
      );
      unmount();
      render(dialog({ ...inGx1, canResellOutside: true }));
      expect((await openHerdOptions())[0].textContent).toBe(
        "GX1 – Utanför genbanken",
      );
    });
  });

  it("starts from a clean slate on every opening", async () => {
    const { rerender } = render(dialog());
    const options = await openHerdOptions();
    fireEvent.click(options[1]);
    fireEvent.click(screen.getByRole("checkbox"));
    expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe(
      "G2 – Grannen",
    );
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(
      true,
    );

    rerender(dialog({ open: false }));
    rerender(dialog({ open: true }));

    await waitFor(() =>
      expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe(""),
    );
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it("closes on Escape when idle", () => {
    const onClose = vi.fn();
    render(dialog({ onClose }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores Escape and backdrop clicks while saving", () => {
    const onClose = vi.fn();
    render(dialog({ onClose, isSaving: true }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    const backdrop = document.querySelector(".MuiBackdrop-root");
    expect(backdrop).toBeTruthy();
    fireEvent.mouseDown(backdrop!);
    fireEvent.click(backdrop!);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows the problem detail inline as an alert", () => {
    render(dialog({ error: "Individen finns redan i den besättningen." }));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Individen finns redan");
  });

  it("shows no error alert by default", () => {
    render(dialog());
    expect(screen.queryByTestId("sell-error")).toBeNull();
  });

  describe("Idag action", () => {
    const originalTz = process.env.TZ;

    afterEach(() => {
      vi.useRealTimers();
      if (originalTz === undefined) delete process.env.TZ;
      else process.env.TZ = originalTz;
    });

    it("selects today in Stockholm, not in the browser's timezone", async () => {
      // 17:00Z = 2026-10-01 19:00 in Stockholm but already 2026-10-02 in Kiritimati (UTC+14).
      process.env.TZ = "Pacific/Kiritimati";
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-10-01T17:00:00Z"));
      expect(new Date().getDate()).toBe(2);

      const onConfirm = renderDialog(true);
      const openPicker = () =>
        fireEvent.click(screen.getByRole("button", { name: /choose date/i }));

      // Move off today first, so the Idag click is what selects it.
      openPicker();
      fireEvent.click(
        await screen.findByRole("button", { name: /previous month/i }),
      );
      // The month slide can render both months for a while (slow under
      // load); October 15 is in the future and disabled, so pick the enabled
      // 15th — September's.
      const fifteenth = await waitFor(() => {
        const day = screen
          .getAllByRole("gridcell", { name: "15" })
          .find((el) => !(el as HTMLButtonElement).disabled);
        expect(day).toBeDefined();
        return day as HTMLElement;
      });
      fireEvent.click(fifteenth);
      await waitFor(
        () => expect(screen.queryByRole("gridcell", { name: "15" })).toBeNull(),
        { timeout: 10_000 },
      );

      openPicker();
      fireEvent.click(
        await screen.findByRole("button", { name: /idag|today/i }),
      );

      const options = await openHerdOptions();
      fireEvent.click(options[1]);
      fireEvent.click(screen.getByRole("checkbox"));
      const confirm = screen.getByRole("button", {
        name: "Bekräfta försäljning",
      });
      await waitFor(() =>
        expect((confirm as HTMLButtonElement).disabled).toBe(false),
      );
      fireEvent.click(confirm);
      expect(onConfirm).toHaveBeenCalledWith("G2", "2026-10-01");
    }, 20_000); // full MUI picker interaction; slow under a parallel run
  });
});
