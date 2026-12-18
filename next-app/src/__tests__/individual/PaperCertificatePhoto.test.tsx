import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  act,
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import "@/i18n";
import { ModeProvider } from "@/lib/mode-context";
import { PaperCertificatePhoto } from "@/components/individual/PaperCertificatePhoto";
import type { Individual } from "@/redux/api/apiSlice";

const { uploadRabbitCertificatePhoto, showSnackbar, prepare } = vi.hoisted(
  () => ({
    uploadRabbitCertificatePhoto: vi.fn(),
    showSnackbar: vi.fn(),
    prepare: vi.fn(async (file: File) => file),
  }),
);
vi.mock("@/app/(app)/stamboken/(dashboard)/inskick/ny/prepare", () => ({
  prepare,
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/individ/[number]/actions", () => ({
  uploadRabbitCertificatePhoto,
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar }),
}));

function renderFor(fields: Partial<Individual>, isEditing = false) {
  const individual = {
    id: 7,
    number: "G1274-2301",
    certificate: "8812",
    digital_certificate: null,
    birth_date: "2023-04-02",
    sex: "female",
    name: "Majken",
    color: "viltgrå",
    mother: { number: "G1274-2001", name: "Mira" },
    father: { number: "G1274-1903", name: null },
    paper_certificate_photo: "ladda_upp",
    ...fields,
  } as Individual;
  return render(
    <ModeProvider mode="prod">
      <PaperCertificatePhoto individual={individual} isEditing={isEditing} />
    </ModeProvider>,
  );
}

const photo = (name = "intyg.jpg") =>
  new File(["x"], name, { type: "image/jpeg", lastModified: 1 });

async function choosePhoto() {
  const input = screen
    .getByText("Välj en fil")
    .querySelector("input") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [photo()] } });
  await screen.findByText("Byt foto");
}

const sentForm = () =>
  uploadRabbitCertificatePhoto.mock.calls[0][1] as FormData;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  prepare.mockImplementation(async (file: File) => file);
});

describe("PaperCertificatePhoto (#532)", () => {
  it("shows nothing for a rabbit the user may not send a photo of", () => {
    const { container } = renderFor({ paper_certificate_photo: null });
    expect(container.textContent).toBe("");
  });

  it("says that a photo waits, with no button", () => {
    renderFor({ paper_certificate_photo: "vantar" });
    expect(
      screen.getByText(
        "Fotot av intyget väntar på kontroll hos genbanksansvarig.",
      ),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Ladda upp intyg" })).toBe(
      null,
    );
  });

  it("is not opened while the page is edited", () => {
    renderFor({}, true);
    const button = screen.getByRole("button", {
      name: "Ladda upp intyg",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("shows the registry's rows to compare with the paper", () => {
    renderFor({});
    fireEvent.click(screen.getByRole("button", { name: "Ladda upp intyg" }));
    expect(screen.getByText("Ladda upp intyg för G1274-2301")).toBeDefined();
    for (const text of [
      "G1274-2301",
      "8812",
      "2023-04-02",
      "Hona",
      "Majken",
      "viltgrå",
      "G1274-2001 Mira",
      "G1274-1903",
    ])
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  });

  it("needs the photo, and then the tick or a note, before it sends", async () => {
    renderFor({});
    fireEvent.click(screen.getByRole("button", { name: "Ladda upp intyg" }));
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    expect(screen.getByRole("alert").textContent).toBe(
      "Ta ett foto av intyget eller välj en fil.",
    );
    await choosePhoto();
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    expect(screen.getByRole("alert").textContent).toBe(
      "Kryssa i att raderna stämmer, eller skriv vad som inte stämmer.",
    );
    expect(uploadRabbitCertificatePhoto).not.toHaveBeenCalled();
  });

  it("sends the photo with the note alone, and says it is sent", async () => {
    uploadRabbitCertificatePhoto.mockResolvedValue({ success: true });
    renderFor({});
    fireEvent.click(screen.getByRole("button", { name: "Ladda upp intyg" }));
    await choosePhoto();
    fireEvent.change(screen.getByLabelText("Stämmer något inte?"), {
      target: { value: "  Färgen ska vara blå.  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    await waitFor(() =>
      expect(uploadRabbitCertificatePhoto).toHaveBeenCalledTimes(1),
    );
    expect(uploadRabbitCertificatePhoto.mock.calls[0][0]).toBe("G1274-2301");
    expect(uploadRabbitCertificatePhoto.mock.calls[0][2]).toBe("prod");
    expect(sentForm().get("note")).toBe("Färgen ska vara blå.");
    expect(sentForm().get("attested")).toBe(null);
    expect((sentForm().get("file") as File).name).toBe("intyg.jpg");
    expect(sentForm().get("individual_id")).toBe("7");
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Fotot är skickat. Genbanksansvarig kontrollerar intyget.",
        "success",
      ),
    );
  });

  it("sends the tick, and shows the server's refusal in the dialog", async () => {
    uploadRabbitCertificatePhoto.mockResolvedValue({
      success: false,
      error: "Ett foto av kaninens intyg väntar redan på kontroll.",
    });
    renderFor({});
    fireEvent.click(screen.getByRole("button", { name: "Ladda upp intyg" }));
    await choosePhoto();
    fireEvent.click(
      screen.getByLabelText("Raderna stämmer med pappersintyget"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "Ett foto av kaninens intyg väntar redan på kontroll.",
      ),
    );
    expect(sentForm().get("attested")).toBe("true");
    expect(sentForm().get("note")).toBe(null);
    expect(showSnackbar).not.toHaveBeenCalled();
  });

  it("sends the new photo, not the one it replaces while that is prepared (Codex r1)", async () => {
    uploadRabbitCertificatePhoto.mockResolvedValue({ success: true });
    renderFor({});
    fireEvent.click(screen.getByRole("button", { name: "Ladda upp intyg" }));
    await choosePhoto();
    let done: (file: File) => void = () => {};
    prepare.mockImplementationOnce(
      () => new Promise<File>((resolve) => (done = resolve)),
    );
    const change = screen
      .getByText("Byt foto")
      .querySelector("input") as HTMLInputElement;
    fireEvent.change(change, { target: { files: [photo("nytt.jpg")] } });
    const send = screen.getByRole("button", {
      name: "Skicka",
    }) as HTMLButtonElement;
    await waitFor(() => expect(send.disabled).toBe(true));
    await act(async () => done(photo("nytt.jpg")));
    expect(send.disabled).toBe(false);
    fireEvent.click(
      screen.getByLabelText("Raderna stämmer med pappersintyget"),
    );
    fireEvent.click(send);
    await waitFor(() =>
      expect(uploadRabbitCertificatePhoto).toHaveBeenCalledTimes(1),
    );
    expect((sentForm().get("file") as File).name).toBe("nytt.jpg");
  });
});
