import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import "@/i18n";
import { ModeProvider } from "@/lib/mode-context";
import type { Mode } from "@/lib/mode";
import { DigitalCertificate } from "@/components/individual/DigitalCertificate";
import type { Individual } from "@/redux/api/apiSlice";

const {
  confirmLitterCount,
  correctCertificate,
  issueCertificate,
  undoCertificateCorrection,
  updateCertificate,
  showSnackbar,
} = vi.hoisted(() => ({
  confirmLitterCount: vi.fn(),
  correctCertificate: vi.fn(),
  issueCertificate: vi.fn(),
  undoCertificateCorrection: vi.fn(),
  updateCertificate: vi.fn(),
  showSnackbar: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  confirmLitterCount,
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/individ/[number]/actions", () => ({
  correctCertificate,
  issueCertificate,
  undoCertificateCorrection,
  updateCertificate,
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar }),
}));

const TOKEN = "3f2a9c1e-0000-4000-8000-000000000001";
const V2 = { verification_token: TOKEN, issued_at: "2026-11-23T23:30:00" };

function renderFor(
  fields: Partial<Individual>,
  mode: Mode = "prod",
  onUpdated?: () => void,
) {
  const individual = {
    id: 7,
    breeding: 31,
    number: "G1274-2301",
    digital_certificate: "4711",
    can_view_certificate: true,
    current_certificate: V2,
    ...fields,
  } as Individual;
  return render(
    <ModeProvider mode={mode}>
      <DigitalCertificate individual={individual} onUpdated={onUpdated} />
    </ModeProvider>,
  );
}

const pdfLink = () =>
  screen.queryByRole("link", {
    name: /Visa intyg/,
  }) as HTMLAnchorElement | null;
const verifyLink = () =>
  screen.queryByRole("link", {
    name: "Kontrollera intyget",
  }) as HTMLAnchorElement | null;
const ONLY_FOR =
  "Bara kaninens ägare, uppfödaren och genbanksansvarig kan hämta intyget.";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("DigitalCertificate", () => {
  it("opens the PDF in a new tab for those who may, with the verification page beside it", () => {
    renderFor({});
    expect(pdfLink()?.getAttribute("href")).toBe(
      "/api/v2/certificates/G1274-2301",
    );
    expect(pdfLink()?.getAttribute("target")).toBe("_blank");
    expect(pdfLink()?.textContent).toContain("(öppnas i en ny flik)");
    expect(verifyLink()?.getAttribute("href")).toBe(
      `/stamboken/verifiera/${TOKEN}`,
    );
    expect(screen.queryByText(ONLY_FOR)).toBeNull();
  });

  it("dates the certificate as the server does, with no time zone shift", () => {
    renderFor({});
    expect(screen.getByText("Utfärdat 2026-11-23")).toBeDefined();
  });

  it("tells everyone else who may, and links the verification page only", () => {
    renderFor({ can_view_certificate: false });
    expect(pdfLink()).toBeNull();
    expect(screen.getByText(ONLY_FOR)).toBeDefined();
    expect(verifyLink()?.getAttribute("href")).toBe(
      `/stamboken/verifiera/${TOKEN}`,
    );
  });

  it("has no verification page for a v1 certificate, but the owner still opens it", () => {
    renderFor({ current_certificate: null });
    expect(pdfLink()).not.toBeNull();
    expect(verifyLink()).toBeNull();
    expect(screen.queryByText(/Utfärdat/)).toBeNull();
  });

  it("leaves a v1 certificate as the note alone for everyone else", () => {
    renderFor({ current_certificate: null, can_view_certificate: false });
    expect(screen.getByText(ONLY_FOR)).toBeDefined();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("opens no PDF in the test environment", () => {
    renderFor({}, "demo");
    expect(pdfLink()).toBeNull();
    expect(screen.getByText("Intyget visas inte i testmiljön.")).toBeDefined();
    expect(verifyLink()).not.toBeNull();
  });

  it("still opens a current PDF whose number was lost (ADR-0019)", () => {
    renderFor({ digital_certificate: null });
    expect(pdfLink()).not.toBeNull();
    expect(verifyLink()).not.toBeNull();
  });

  it("renders nothing without a digital certificate", () => {
    const { container } = renderFor({
      digital_certificate: null,
      current_certificate: null,
    });
    expect(container.innerHTML).toBe("");
  });
});

describe("Uppdatera intyget (#368)", () => {
  const button = () =>
    screen.queryByRole("button", { name: "Uppdatera intyget" });

  it("uppfödaren uppdaterar intyget i sidans miljö", async () => {
    updateCertificate.mockResolvedValue({ success: true });
    const onUpdated = vi.fn();
    renderFor({ can_issue_certificate: true }, "prod", onUpdated);
    fireEvent.click(button()!);
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Intyget är uppdaterat.",
        "success",
      ),
    );
    expect(updateCertificate).toHaveBeenCalledWith("G1274-2301", 7, "prod");
    expect(onUpdated).toHaveBeenCalled();
  });

  it("ett fel visas och intyget räknas inte som uppdaterat", async () => {
    updateCertificate.mockResolvedValue({
      success: false,
      error: "Intyget uppdaterades inte. Försök igen senare.",
    });
    const onUpdated = vi.fn();
    renderFor({ can_issue_certificate: true }, "prod", onUpdated);
    fireEvent.click(button()!);
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Intyget uppdaterades inte. Försök igen senare.",
        "error",
      ),
    );
    expect(onUpdated).not.toHaveBeenCalled();
  });

  it("bara uppfödaren får knappen, och bara med ett intygsnummer", () => {
    renderFor({ can_issue_certificate: false });
    expect(button()).toBeNull();
    cleanup();
    renderFor({ can_issue_certificate: true, digital_certificate: null });
    expect(button()).toBeNull();
    cleanup();
    renderFor({ can_issue_certificate: true }, "demo"); // the test environment writes no certificate files
    expect(button()).toBeNull();
  });
});

describe("Rätta intyget (#375, #593)", () => {
  const button = (name = "Rätta intyget") =>
    screen.queryByRole("button", { name });
  const CHANGES = {
    changes: [
      { label: "Namn", from: "Gammal", to: "Ny", counts: true },
      { label: "Päls", from: null, to: "Rex", counts: true },
    ],
    correctable: true,
    version: 12,
    register: "a1b2c3d4e5f60718",
  };
  const corrector = {
    can_correct_certificate: true,
    certificate_changes: CHANGES,
  };

  it("knappen syns bara när registret skiljer sig från intyget", () => {
    for (const certificate_changes of [
      undefined,
      null,
      { changes: [], correctable: false, version: 0, register: null },
      // What a reissued v1 certificate never printed is no reason to correct.
      {
        changes: [{ label: "Benring", from: "—", to: "AB12", counts: false }],
        correctable: false,
        version: 0,
        register: null,
      },
    ]) {
      renderFor({ can_correct_certificate: true, certificate_changes });
      expect(button()).toBeNull();
      cleanup();
    }
    renderFor(corrector);
    screen.getByText("Registret har ändrats sedan intyget utfärdades.");
    expect(button()).not.toBeNull();
  });

  it("visar ändringarna fält för fält före Spara och skickar just dem", async () => {
    correctCertificate.mockResolvedValue({ success: true });
    const onUpdated = vi.fn();
    renderFor(corrector, "prod", onUpdated);
    fireEvent.click(button()!);
    screen.getByText("Det här ändras på intyget");
    const items = screen
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(items).toEqual(["Namn Gammal →blir Ny", "Päls (saknas) →blir Rex"]);
    screen.getByText(/Uppfödaren står kvar som intygare/);
    expect(correctCertificate).not.toHaveBeenCalled();
    fireEvent.click(button("Spara rättat intyg")!);
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Intyget är rättat.",
        "success",
      ),
    );
    expect(correctCertificate).toHaveBeenCalledWith(
      "G1274-2301",
      TOKEN,
      CHANGES.changes,
      12,
      "a1b2c3d4e5f60718",
      "prod",
    );
    expect(onUpdated).toHaveBeenCalled();
    expect(updateCertificate).not.toHaveBeenCalled();
  });

  it("Avbryt stänger listan utan att rätta", () => {
    renderFor(corrector);
    fireEvent.click(button()!);
    fireEvent.click(button("Avbryt")!);
    expect(screen.queryByText("Det här ändras på intyget")).toBeNull();
    expect(button()).not.toBeNull();
    expect(correctCertificate).not.toHaveBeenCalled();
  });

  it("ett fel visas och intyget räknas inte som rättat", async () => {
    correctCertificate.mockResolvedValue({
      success: false,
      error:
        "Uppgifterna har ändrats sedan sidan visades. Ladda om sidan och försök igen.",
    });
    const onUpdated = vi.fn();
    renderFor(corrector, "prod", onUpdated);
    fireEvent.click(button()!);
    fireEvent.click(button("Spara rättat intyg")!);
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Uppgifterna har ändrats sedan sidan visades. Ladda om sidan och försök igen.",
        "error",
      ),
    );
    expect(onUpdated).not.toHaveBeenCalled();
    screen.getByText("Det här ändras på intyget"); // still open: she can cancel or try again
  });

  it("ett intyg som inte kan läsas jämförs inte och rättas inte här", () => {
    renderFor({
      can_correct_certificate: true,
      certificate_changes: {
        changes: null,
        correctable: false,
        version: 0,
        register: null,
      },
    });
    screen.getByText(/Intyget kan inte jämföras med registret/);
    expect(button()).toBeNull();
  });

  it("bara med rätten, ett intyg i ny utformning och utanför testmiljön", () => {
    renderFor({ ...corrector, can_correct_certificate: false });
    expect(button()).toBeNull();
    cleanup();
    renderFor({ ...corrector, current_certificate: null }); // v1
    expect(button()).toBeNull();
    cleanup();
    renderFor({ ...corrector, digital_certificate: null }); // a lost number
    expect(button()).toBeNull();
    cleanup();
    renderFor(corrector, "demo");
    expect(button()).toBeNull();
  });
});

describe("Ångra rättelsen (#593)", () => {
  const button = (name = "Ångra rättelsen") =>
    screen.queryByRole("button", { name });
  const corrected = (reason_required: boolean) => ({
    can_correct_certificate: true,
    certificate_changes: {
      changes: [],
      correctable: false,
      version: 12,
      register: null,
    },
    certificate_correction: {
      corrected_at: "2026-12-17T10:00:00+00:00",
      reason_required,
    },
  });

  it("den som rättade ångrar utan anledning, efter att ha sett vad som händer", async () => {
    undoCertificateCorrection.mockResolvedValue({ success: true });
    const onUpdated = vi.fn();
    renderFor(corrected(false), "prod", onUpdated);
    screen.getByText("Intyget är rättat. Blev rättelsen fel kan du ångra den.");
    fireEvent.click(button()!);
    screen.getByText(/Det tidigare intyget blir gällande igen/);
    expect(screen.queryByLabelText("Anledning")).toBeNull();
    expect(undoCertificateCorrection).not.toHaveBeenCalled();
    fireEvent.click(button()!);
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Rättelsen är ångrad.",
        "success",
      ),
    );
    expect(undoCertificateCorrection).toHaveBeenCalledWith(
      "G1274-2301",
      TOKEN,
      12,
      null,
      "prod",
    );
    expect(onUpdated).toHaveBeenCalled();
  });

  it("någon annan, eller efter 7 dagar, anger en anledning", async () => {
    undoCertificateCorrection.mockResolvedValue({ success: true });
    renderFor(corrected(true));
    fireEvent.click(button()!);
    const reason = screen.getByLabelText("Anledning");
    expect(reason).toHaveProperty("required", true);
    fireEvent.change(reason, { target: { value: " Fel kanin " } });
    fireEvent.click(button()!);
    await waitFor(() =>
      expect(undoCertificateCorrection).toHaveBeenCalledWith(
        "G1274-2301",
        TOKEN,
        12,
        "Fel kanin",
        "prod",
      ),
    );
  });

  it("en sida från innan 7 dagar gått frågar efter anledningen när servern nekar", async () => {
    undoCertificateCorrection.mockResolvedValueOnce({
      success: false,
      error: "Ange en anledning.",
    });
    renderFor(corrected(false));
    fireEvent.click(button()!);
    expect(screen.queryByLabelText("Anledning")).toBeNull();
    fireEvent.click(button()!);
    const reason = await screen.findByLabelText("Anledning");
    expect(showSnackbar).toHaveBeenCalledWith("Ange en anledning.", "error");
    undoCertificateCorrection.mockResolvedValueOnce({ success: true });
    fireEvent.change(reason, { target: { value: "Fel kanin" } });
    fireEvent.click(button()!);
    await waitFor(() =>
      expect(undoCertificateCorrection).toHaveBeenLastCalledWith(
        "G1274-2301",
        TOKEN,
        12,
        "Fel kanin",
        "prod",
      ),
    );
  });

  it("ett annat nej frågar inte efter någon anledning", async () => {
    undoCertificateCorrection.mockResolvedValueOnce({
      success: false,
      error:
        "Intyget har ändrats efter rättelsen, så rättelsen kan inte ångras. Ladda om sidan.",
    });
    renderFor(corrected(false));
    fireEvent.click(button()!);
    fireEvent.click(button()!);
    await waitFor(() => expect(showSnackbar).toHaveBeenCalled());
    expect(screen.queryByLabelText("Anledning")).toBeNull();
  });

  it("ångrar rättelsen som visades när formuläret öppnades, också om sidan laddas om", async () => {
    undoCertificateCorrection.mockResolvedValue({ success: true });
    const { rerender } = renderFor(corrected(false));
    fireEvent.click(button()!);
    // Meanwhile another correction and its undo: the page now shows the one before.
    rerender(
      <ModeProvider mode="prod">
        <DigitalCertificate
          individual={
            {
              id: 7,
              number: "G1274-2301",
              digital_certificate: "4711",
              can_view_certificate: true,
              current_certificate: { ...V2, verification_token: "other" },
              ...corrected(false),
              certificate_changes: {
                changes: [],
                correctable: false,
                version: 14,
                register: null,
              },
            } as unknown as Individual
          }
        />
      </ModeProvider>,
    );
    fireEvent.click(button()!);
    await waitFor(() =>
      expect(undoCertificateCorrection).toHaveBeenCalledWith(
        "G1274-2301",
        TOKEN,
        12,
        null,
        "prod",
      ),
    );
  });

  it("bara för den som får rätta, och inte i testmiljön", () => {
    renderFor({ ...corrected(false), can_correct_certificate: false });
    expect(button()).toBeNull();
    cleanup();
    renderFor(corrected(false), "demo");
    expect(button()).toBeNull();
    cleanup();
    renderFor({ can_correct_certificate: true, certificate_correction: null });
    expect(button()).toBeNull();
  });
});

describe("Utfärda digitalt intyg (#391)", () => {
  const NONE = {
    digital_certificate: null,
    current_certificate: null,
    certificate: "", // legacy stores a blank paper number
    can_issue_certificate: true,
  };
  const button = () =>
    screen.queryByRole("button", { name: "Utfärda digitalt intyg" });

  it("en såld kanin visar skälet i stället för knappen", () => {
    renderFor({ ...NONE, certificate_blocked: "sold" });
    expect(button()).toBeNull();
    expect(
      screen.getByText(
        "Kaninen är redan såld. Ett digitalt intyg skapas före försäljningen. Om försäljningen är fel, kontakta genbanksansvarig.",
      ),
    ).toBeTruthy();
  });

  it("ett felaktigt pappersintyg: ingen knapp och ingen text (#919)", () => {
    const { container } = renderFor({ ...NONE, certificate_blocked: "paper" });
    expect(button()).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("uppfödaren utfärdar det första intyget i sidans miljö", async () => {
    issueCertificate.mockResolvedValue({ success: true });
    renderFor(NONE);
    fireEvent.click(button()!);
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Intyget är utfärdat.",
        "success",
      ),
    );
    expect(issueCertificate).toHaveBeenCalledWith("G1274-2301", 7, "prod");
  });

  it.each([["Ditt konto saknar namn.", "Ditt konto saknar namn."]])(
    "visar endpointens fel: %s",
    async (error, shown) => {
      issueCertificate.mockResolvedValue({ success: false, error });
      renderFor(NONE);
      fireEvent.click(button()!);
      await waitFor(() =>
        expect(showSnackbar).toHaveBeenCalledWith(shown, "error"),
      );
    },
  );

  it("säger vilka ungar som markeras som döda och utfärdar vid nästa tryck (#931)", async () => {
    const text = "1 unge i kullistan markeras som död …";
    issueCertificate
      .mockResolvedValueOnce({
        success: false,
        error: "roster_alive_exceeds_6w",
        markDead: { litter: 5, count: 1, alive: 4, rows: null, text },
      })
      .mockResolvedValueOnce({ success: true });
    renderFor(NONE);
    fireEvent.click(button()!);
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${text}Inget är sparat än. Stämmer det trycker du på Utfärda digitalt intyg igen.`,
    );
    await waitFor(() => expect(button()).toHaveProperty("disabled", false));
    fireEvent.click(button()!);
    await waitFor(() =>
      expect(issueCertificate).toHaveBeenLastCalledWith(
        "G1274-2301",
        7,
        "prod",
        { litter: 5, count: 1, alive: 4 },
      ),
    );
    expect(showSnackbar).toHaveBeenCalledWith(
      "Intyget är utfärdat.",
      "success",
    );
  });

  it.each(["litter_size6w_required", "litter_size6w_preliminary"])(
    "frågar efter 6-veckorsantalet på kortet: %s",
    async (rule) => {
      issueCertificate
        .mockResolvedValueOnce({ success: false, error: rule })
        .mockResolvedValueOnce({ success: true });
      confirmLitterCount
        .mockResolvedValueOnce({ success: false, error: "För många." })
        .mockResolvedValueOnce({ success: true });
      renderFor(NONE);
      fireEvent.click(button()!);
      const field = await screen.findByRole("spinbutton");
      expect(showSnackbar).not.toHaveBeenCalled();
      const submit = () =>
        screen.getByRole("button", { name: "Spara och utfärda intyget" });
      fireEvent.change(field, { target: { value: "5" } });
      await waitFor(() => expect(submit()).toHaveProperty("disabled", false));
      fireEvent.click(submit());
      // A refused count is shown and nothing is issued.
      expect((await screen.findByRole("alert")).textContent).toContain(
        "För många.",
      );
      expect(issueCertificate).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(submit()).toHaveProperty("disabled", false));
      fireEvent.click(submit());
      await waitFor(() =>
        expect(showSnackbar).toHaveBeenCalledWith(
          "Intyget är utfärdat.",
          "success",
        ),
      );
      expect(confirmLitterCount).toHaveBeenLastCalledWith(31, 5, "prod");
      expect(issueCertificate).toHaveBeenCalledTimes(2);
    },
  );

  it("en kullregel som fältet inte löser står kvar med länk till kullarna", async () => {
    issueCertificate.mockResolvedValue({
      success: false,
      error: "certificate_quota_exceeded",
    });
    renderFor({ ...NONE, origin_herd: { herd: "G1274" } as never });
    fireEvent.click(button()!);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Kullen har inga intyg kvar",
    );
    expect(
      screen
        .getByRole("link", { name: "Öppna Kullar i Min besättning" })
        .getAttribute("href"),
    ).toBe("/stamboken/min-besattning?herd=G1274&tab=breeding&breeding=31");
  });

  it.each([
    ["inte uppfödaren", { can_issue_certificate: false }, "prod"],
    ["pappersintyg finns", { certificate: "123" }, "prod"],
    ["digitalt nummer finns", { digital_certificate: "4711" }, "prod"],
    ["aktuell PDF finns", { current_certificate: V2 }, "prod"],
    ["testmiljön", {}, "demo"],
  ] as const)("ingen knapp: %s", (_, fields, mode) => {
    renderFor({ ...NONE, ...fields }, mode);
    expect(button()).toBeNull();
  });
});
