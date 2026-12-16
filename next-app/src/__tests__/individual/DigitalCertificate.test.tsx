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
  updateCertificate,
  showSnackbar,
} = vi.hoisted(() => ({
  confirmLitterCount: vi.fn(),
  correctCertificate: vi.fn(),
  issueCertificate: vi.fn(),
  updateCertificate: vi.fn(),
  showSnackbar: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  confirmLitterCount,
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/individ/[number]/actions", () => ({
  correctCertificate,
  issueCertificate,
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
  isEditing?: boolean,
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
      <DigitalCertificate
        individual={individual}
        onUpdated={onUpdated}
        isEditing={isEditing}
      />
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

describe("Rätta intyget (#375)", () => {
  const button = () => screen.queryByRole("button", { name: "Rätta intyget" });

  it("genbanksansvarig rättar intyget i sidans miljö", async () => {
    correctCertificate.mockResolvedValue({ success: true });
    const onUpdated = vi.fn();
    renderFor({ can_correct_certificate: true }, "prod", onUpdated);
    screen.getByText(/Uppfödaren står kvar som intygare/); // the note under the button
    fireEvent.click(button()!);
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Intyget är rättat.",
        "success",
      ),
    );
    expect(correctCertificate).toHaveBeenCalledWith(
      "G1274-2301",
      TOKEN,
      "prod",
    );
    expect(onUpdated).toHaveBeenCalled();
    expect(updateCertificate).not.toHaveBeenCalled();
  });

  it("ett fel visas och intyget räknas inte som rättat", async () => {
    correctCertificate.mockResolvedValue({
      success: false,
      error: "Bara ett digitalt intyg i den nya utformningen kan rättas här.",
    });
    const onUpdated = vi.fn();
    renderFor({ can_correct_certificate: true }, "prod", onUpdated);
    fireEvent.click(button()!);
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Bara ett digitalt intyg i den nya utformningen kan rättas här.",
        "error",
      ),
    );
    expect(onUpdated).not.toHaveBeenCalled();
  });

  it("bara med rätten, ett intyg i ny utformning och utanför testmiljön", () => {
    renderFor({ can_correct_certificate: false });
    expect(button()).toBeNull();
    cleanup();
    renderFor({ can_correct_certificate: true, current_certificate: null }); // v1
    expect(button()).toBeNull();
    cleanup();
    renderFor({ can_correct_certificate: true, digital_certificate: null }); // a lost number
    expect(button()).toBeNull();
    cleanup();
    renderFor({ can_correct_certificate: true }, "demo");
    expect(button()).toBeNull();
  });

  it("väntar medan sidan redigeras", () => {
    renderFor({ can_correct_certificate: true }, "prod", undefined, true);
    expect(button()).toHaveProperty("disabled", true);
    screen.getByText("Spara eller avbryt ändringen först.");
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

  it("väntar medan sidan redigeras", () => {
    renderFor(NONE, "prod", undefined, true);
    expect(button()).toHaveProperty("disabled", true);
    expect(
      screen.getByText("Spara eller avbryt ändringen först."),
    ).toBeDefined();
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
