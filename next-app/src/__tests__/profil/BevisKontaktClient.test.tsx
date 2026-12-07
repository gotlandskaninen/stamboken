import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { setContactOnBevis, showSnackbar } = vi.hoisted(() => ({
  setContactOnBevis: vi.fn(),
  showSnackbar: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/profil/actions", () => ({
  setContactOnBevis,
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar }),
}));

import { BevisKontaktClient } from "@/app/(app)/stamboken/(dashboard)/profil/BevisKontaktClient";

beforeAll(async () => {
  await import("@/i18n");
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const KONTAKT = {
  phone: "070-000 00 00",
  email: "kim@example.com",
  address: "Byvägen 1, 123 45 Ort",
};

describe("BevisKontaktClient", () => {
  it("shows what is printed, and that the dialog asks until a choice is made", async () => {
    setContactOnBevis.mockResolvedValue({ ok: true, show: true });
    render(<BevisKontaktClient initial={null} kontakt={KONTAKT} saljare={7} />);
    screen.getByText("070-000 00 00, kim@example.com, Byvägen 1, 123 45 Ort");
    screen.getByText(/Då frågar Stamboken varje gång/);
    fireEvent.click(screen.getByRole("button", { name: "Alltid med" }));
    const toggle = (await screen.findByRole("switch")) as HTMLInputElement;
    expect(setContactOnBevis).toHaveBeenCalledWith(true, 7);
    expect(toggle.checked).toBe(true);
  });

  it("switches a made choice off", async () => {
    setContactOnBevis.mockResolvedValue({ ok: true, show: false });
    render(<BevisKontaktClient initial={true} kontakt={KONTAKT} saljare={7} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(setContactOnBevis).toHaveBeenCalledWith(false, 7);
    await vi.waitFor(() =>
      expect((screen.getByRole("switch") as HTMLInputElement).checked).toBe(
        false,
      ),
    );
  });
});
