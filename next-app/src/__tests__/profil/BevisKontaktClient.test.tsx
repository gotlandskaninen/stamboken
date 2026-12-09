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

  it("leaves focus alone when a made choice is switched", async () => {
    setContactOnBevis.mockResolvedValue({ ok: true, show: false });
    render(<BevisKontaktClient profile={{ ...PROFILE, show: true }} />);
    const before = document.activeElement;
    fireEvent.click(screen.getByRole("switch"));
    await vi.waitFor(() =>
      expect((screen.getByRole("switch") as HTMLInputElement).checked).toBe(
        false,
      ),
    );
    expect(document.activeElement).toBe(before);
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
