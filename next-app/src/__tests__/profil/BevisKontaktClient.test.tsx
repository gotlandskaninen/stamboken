import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { BevisProfile } from "@/redux/api/apiSlice";

const { setContactOnBevis, setFamilyContactOnBevis, showSnackbar } = vi.hoisted(
  () => ({
    setContactOnBevis: vi.fn(),
    setFamilyContactOnBevis: vi.fn(),
    showSnackbar: vi.fn(),
  }),
);
vi.mock("@/app/(app)/stamboken/(dashboard)/profil/actions", () => ({
  setContactOnBevis,
  setFamilyContactOnBevis,
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar }),
}));

import { BevisKontaktClient } from "@/app/(app)/stamboken/(dashboard)/profil/BevisKontaktClient";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const PROFILE: BevisProfile = {
  show: null,
  kontakt: {
    phone: "070-000 00 00",
    email: "kim@example.com",
    address: "Byvägen 1, 123 45 Ort",
  },
  saljare: 7,
  roll: "huvudmedlem",
  organisation: false,
  familj: false,
  har_familj: false,
};

/** The browser drops focus from a control it disables for the save; jsdom does not, so lose it by hand. */
function loseFocus() {
  const gone = document.createElement("button");
  document.body.append(gone);
  gone.focus();
  gone.remove();
  expect(document.activeElement).toBe(document.body);
}

describe("BevisKontaktClient", () => {
  it("shows what is printed, and that the dialog asks until a choice is made", async () => {
    setContactOnBevis.mockResolvedValue({ ok: true, show: true });
    render(<BevisKontaktClient profile={PROFILE} />);
    screen.getByText("070-000 00 00, kim@example.com, Byvägen 1, 123 45 Ort");
    screen.getByText(/Då frågar Stamboken varje gång/);
    fireEvent.click(screen.getByRole("button", { name: "Alltid med" }));
    const toggle = (await screen.findByRole("switch")) as HTMLInputElement;
    expect(setContactOnBevis).toHaveBeenCalledWith(true, 7);
    expect(toggle.checked).toBe(true);
    // the button that had focus is gone: focus goes to the switch that took its place, not to the page
    await vi.waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  it("leaves focus where the user moved it while the first choice was saved", async () => {
    let done: (v: { ok: true; show: boolean }) => void = () => {};
    setContactOnBevis.mockReturnValue(new Promise((r) => (done = r)));
    render(<BevisKontaktClient profile={{ ...PROFILE, har_familj: true }} />);
    fireEvent.click(screen.getByRole("button", { name: "Alltid med" }));
    const family = screen.getByRole("switch", {
      name: /Familjemedlemmar får skriva ut/,
    });
    family.focus(); // the user moves on before the save answers
    done({ ok: true, show: true });
    await screen.findByRole("switch", { name: /Mina kontaktuppgifter/ });
    await new Promise((r) => setTimeout(r, 50));
    expect(document.activeElement).toBe(family);
  });

  it("gives focus back only to the switch used last when two saves overlap", async () => {
    let own: (v: { ok: true; show: boolean }) => void = () => {};
    let family: (v: { ok: true }) => void = () => {};
    setContactOnBevis.mockReturnValue(new Promise((r) => (own = r)));
    setFamilyContactOnBevis.mockReturnValue(new Promise((r) => (family = r)));
    render(
      <BevisKontaktClient
        profile={{ ...PROFILE, show: true, har_familj: true }}
      />,
    );
    const mine = screen.getByRole("switch", { name: /Mina kontaktuppgifter/ });
    const theirs = screen.getByRole("switch", {
      name: /Familjemedlemmar får skriva ut/,
    });
    mine.focus();
    fireEvent.click(mine);
    theirs.focus();
    fireEvent.click(theirs);
    loseFocus();
    const jumped = vi.fn();
    mine.addEventListener("focus", jumped); // no jump to the first switch on the way
    own({ ok: true, show: false });
    await vi.waitFor(() =>
      expect((mine as HTMLInputElement).checked).toBe(false),
    );
    family({ ok: true });
    await vi.waitFor(() => expect(document.activeElement).toBe(theirs));
    expect(jumped).not.toHaveBeenCalled();
  });

  it("gives focus back to the button when the first choice is refused", async () => {
    let done: (v: { ok: false; error: string }) => void = () => {};
    setContactOnBevis.mockReturnValue(new Promise((r) => (done = r)));
    render(<BevisKontaktClient profile={PROFILE} />);
    const always = screen.getByRole("button", { name: "Alltid med" });
    fireEvent.click(always); // no focus first: a click in Safari does not focus a button
    expect(document.activeElement).toBe(document.body);
    done({ ok: false, error: "Det gick inte att spara valet." });
    await vi.waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Det gick inte att spara valet.",
        "error",
      ),
    );
    await vi.waitFor(() => expect(document.activeElement).toBe(always));
  });

  it("keeps focus on the switch through the save", async () => {
    let done: (v: { ok: true; show: boolean }) => void = () => {};
    setContactOnBevis.mockReturnValue(new Promise((r) => (done = r)));
    render(<BevisKontaktClient profile={{ ...PROFILE, show: true }} />);
    const toggle = screen.getByRole("switch") as HTMLInputElement;
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
    fireEvent.click(toggle);
    loseFocus();
    done({ ok: true, show: false });
    await vi.waitFor(() => expect(toggle.checked).toBe(false));
    await vi.waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  it("switches a made choice off", async () => {
    setContactOnBevis.mockResolvedValue({ ok: true, show: false });
    render(<BevisKontaktClient profile={{ ...PROFILE, show: true }} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(setContactOnBevis).toHaveBeenCalledWith(false, 7);
    await vi.waitFor(() =>
      expect((screen.getByRole("switch") as HTMLInputElement).checked).toBe(
        false,
      ),
    );
  });

  it("lets the main member decide for the family members", async () => {
    setFamilyContactOnBevis.mockResolvedValue({ ok: true });
    render(
      <BevisKontaktClient
        profile={{ ...PROFILE, show: true, har_familj: true }}
      />,
    );
    screen.getByText(/Utan ditt ja fyller de i dem för hand/);
    const family = screen.getByLabelText(
      "Familjemedlemmar får skriva ut besättningens kontaktuppgifter",
    ) as HTMLInputElement;
    expect(family.checked).toBe(false);
    fireEvent.click(family);
    expect(setFamilyContactOnBevis).toHaveBeenCalledWith(true, 7);
    await vi.waitFor(() => expect(family.checked).toBe(true));
  });

  it("tells a family member that the main member decides, and keeps their own choice for other herds", () => {
    render(
      <BevisKontaktClient profile={{ ...PROFILE, roll: "familjemedlem" }} />,
    );
    screen.getByText(/Fråga huvudmedlemmen om du vill att de står med/);
    screen.getByText(/Säljer du från en besättning utanför hushållet/);
    screen.getByRole("button", { name: "Alltid med" });
    expect(
      screen.queryByLabelText(
        "Familjemedlemmar får skriva ut besättningens kontaktuppgifter",
      ),
    ).toBeNull();
  });

  it("says that an organisation's contact is always on its certificates", () => {
    render(
      <BevisKontaktClient
        profile={{ ...PROFILE, roll: "skotare", organisation: true }}
      />,
    );
    screen.getByText(/Organisationens kontaktuppgifter står alltid med/);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
