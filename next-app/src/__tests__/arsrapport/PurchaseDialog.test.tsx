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

vi.mock("@/app/(app)/stamboken/(dashboard)/inskick/ny/prepare", () => ({
  prepare: vi.fn(async (file: File) => file),
}));

import {
  NOT_IN_STAMBOKEN_TEXT,
  PHOTOS_SENT_TEXT,
  PurchaseDialog,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/PurchaseDialog";
import { PURCHASE_SENT_TEXT } from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";

beforeEach(() => {
  vi.setSystemTime(new Date("2028-01-10T12:00:00Z"));
  URL.createObjectURL = vi.fn(() => "blob:thumb"); // jsdom has neither
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const herds = () =>
  Promise.resolve({
    success: true as const,
    herds: [
      { herd: "G9001", herd_name: "Gårdsnamn", is_active: true },
      { herd: "G9002", herd_name: "Säljaren", is_active: true },
      { herd: "GX1", herd_name: null, is_active: true },
    ],
  });

function dialog(
  send = vi.fn(),
  onSent = vi.fn(),
  upload = vi.fn(),
  sendPhotos = vi.fn(),
  year = 2027,
) {
  render(
    <PurchaseDialog
      open
      year={year}
      genebankId={1}
      ownHerd="G9001"
      loadHerds={herds}
      send={send}
      sendPhotos={sendPhotos}
      upload={upload}
      onSent={onSent}
      onClose={vi.fn()}
    />,
  );
  return { send, onSent, upload, sendPhotos };
}

const click = () =>
  fireEvent.click(screen.getByRole("button", { name: "Skicka anmälan" }));
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("PurchaseDialog", () => {
  it("needs the number, the seller and the date before it sends", async () => {
    const { send } = dialog();
    expect(screen.getByRole("dialog", { name: /Anmäl ett köp/ })).toBeTruthy();
    click();
    expect(screen.getByRole("alert").textContent).toBe(
      "Skriv kaninens nummer.",
    );
    fill("Kaninens nummer", " G9002-2501 ");
    click();
    expect(screen.getByRole("alert").textContent).toBe(
      "Välj en besättning i genbanken, eller Utanför genbanken.",
    );
    const box = screen.getByRole("combobox", { name: "Säljarens besättning" });
    fireEvent.mouseDown(box);
    expect(await screen.findByText("G9002 – Säljaren")).toBeTruthy();
    expect(screen.queryByText(/G9001 –/)).toBeNull(); // the buyer's own herd
    fireEvent.click(screen.getByText("G9002 – Säljaren"));
    click();
    expect(screen.getByRole("alert").textContent).toBe("Välj datum för köpet.");
    const day = screen.getByLabelText("Datum för köpet") as HTMLInputElement;
    expect(day.min).toBe("2027-01-01");
    fill("Datum för köpet", "2027-05-14");
    send.mockResolvedValue({
      ok: false,
      problem: { status: 502, title: "", detail: "x" },
    });
    click();
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({
        number: "G9002-2501",
        from_herd: "G9002",
        date: "2027-05-14",
      }),
    );
  });

  it("says where the notice went once it is sent", async () => {
    const send = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        id: 1,
        number: "G9002-2501",
        from_herd: "GX1",
        date: "2027-05-14",
        state: "ny",
      },
    });
    const { onSent } = dialog(send);
    fill("Kaninens nummer", "G9002-2501");
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Datum för köpet", "2027-05-14");
    click();
    expect((await screen.findByRole("status")).textContent).toBe(
      PURCHASE_SENT_TEXT,
    );
    expect(send.mock.calls[0][0].from_herd).toBe("utanfor");
    expect(onSent).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Skicka anmälan" })).toBeNull();
    expect(screen.queryByLabelText("Kaninens nummer")).toBeNull();
  });

  it("sends the photos of a rabbit Stamboken lacks to the genebank manager (S7)", async () => {
    const send = vi.fn().mockResolvedValue({
      ok: false,
      problem: {
        status: 422,
        title: "Kan inte sparas",
        detail: "x",
        extensions: { code: "inte_i_stamboken" },
      },
    });
    let n = 30;
    const upload = vi.fn(async () => ({
      ok: true,
      data: { item_id: 7, document_id: ++n },
    }));
    const sendPhotos = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        id: 1,
        number: "G9002-9999",
        from_herd: "GX1",
        date: "2027-05-14",
        state: "ny",
      },
    });
    const { onSent } = dialog(send, vi.fn(), upload, sendPhotos);
    expect(screen.queryByText(NOT_IN_STAMBOKEN_TEXT)).toBeNull(); // only once the server says so
    fill("Kaninens nummer", "G9002-9999");
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Datum för köpet", "2027-05-14");
    click();
    // the number first, in plain text, and nothing in red before the photos are asked for
    expect((await screen.findByRole("status")).textContent).toBe(
      "G9002-9999 finns inte i Stamboken. Stämmer numret?",
    );
    expect(screen.getByText(NOT_IN_STAMBOKEN_TEXT)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    // Ändra numret: back to the number, which keeps what was typed
    fireEvent.click(screen.getByRole("button", { name: "Ändra numret" }));
    expect(screen.queryByText(NOT_IN_STAMBOKEN_TEXT)).toBeNull();
    expect(screen.queryByLabelText("Foto 1")).toBeNull();
    const numberField = screen.getByLabelText("Kaninens nummer");
    expect(document.activeElement).toBe(numberField);
    expect(numberField).toHaveProperty("value", "G9002-9999");
    click();
    await screen.findByText(NOT_IN_STAMBOKEN_TEXT);
    // the buyer never registers into the seller's herd (Codex P2): no form for it here
    expect(
      screen.queryByRole("button", { name: "Lägg till från intyget" }),
    ).toBeNull();
    expect(screen.queryByLabelText(/om du har\)$/)).toBeNull(); // the notice's photo field is gone
    const sendThem = () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Skicka till genbanksansvarig" }),
      );
    sendThem();
    expect(screen.getByRole("alert").textContent).toBe(
      "Ladda upp ett foto av intyget.",
    ); // a photo is required
    expect(screen.queryByLabelText("Foto 2 (om du har)")).toBeNull();
    const file = () => new File(["x"], "intyg.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Foto 1"), {
      target: { files: [file()] },
    });
    await screen.findByLabelText("Foto 2 (om du har)"); // shown once the first is uploaded
    expect((upload.mock.calls[0] as unknown[])[1]).toBe("inskick");
    sendThem();
    expect(screen.getByRole("alert").textContent).toBe(
      "Välj om fotot visar försäljningsbeviset eller intyget.",
    );
    fireEvent.click(
      within(
        screen.getByRole("radiogroup", { name: "Vad visar foto 1?" }),
      ).getByLabelText("Intyg"),
    );
    fireEvent.change(screen.getByLabelText("Foto 2 (om du har)"), {
      target: { files: [file()] },
    });
    await screen.findByRole("radiogroup", { name: "Vad visar foto 2?" });
    fireEvent.click(
      within(
        screen.getByRole("radiogroup", { name: "Vad visar foto 2?" }),
      ).getByLabelText("Försäljningsbevis"),
    );
    sendThem();
    await waitFor(() =>
      expect(sendPhotos).toHaveBeenCalledWith({
        number: "G9002-9999",
        from_herd: "utanfor",
        date: "2027-05-14",
        documents: [
          { id: 31, doc_type: "intyg" },
          { id: 32, doc_type: "bevis" },
        ],
      }),
    );
    expect((await screen.findByRole("status")).textContent).toBe(
      PHOTOS_SENT_TEXT,
    );
    expect(onSent).toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(2); // once more after Ändra numret, never with the photos
  });

  it("uses the certificate without asking its type for either purchase path in 2026", async () => {
    const send = vi.fn().mockResolvedValue({
      ok: false,
      problem: {
        status: 422,
        title: "Kan inte sparas",
        detail: "x",
        extensions: { code: "inte_i_stamboken" },
      },
    });
    const upload = vi
      .fn()
      .mockResolvedValue({ ok: true, data: { item_id: 7, document_id: 31 } });
    const sendPhotos = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        id: 1,
        number: "G9002-9999",
        from_herd: "GX1",
        date: "2026-05-14",
        state: "ny",
      },
    });
    dialog(send, vi.fn(), upload, sendPhotos, 2026);
    fill("Kaninens nummer", "G9002-9999");
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Datum för köpet", "2026-05-14");
    fireEvent.change(screen.getByLabelText("Foto av intyget (om du har)"), {
      target: {
        files: [new File(["x"], "intyg.jpg", { type: "image/jpeg" })],
      },
    });
    await screen.findByText("Fotot är uppladdat.");
    expect(screen.queryByLabelText("Försäljningsbevis")).toBeNull();
    expect(
      screen.queryByRole("radiogroup", { name: "Vad visar fotot?" }),
    ).toBeNull();
    click();
    await screen.findByText(
      "Kaninen finns inte i Stamboken än. Skicka foto av intyget. Genbanksansvarig registrerar kaninen och för över den till dig.",
    );
    expect(send.mock.calls[0][0]).toMatchObject({
      document_id: 31,
      doc_type: "intyg",
    });
    expect(
      screen.queryByRole("radiogroup", { name: "Vad visar foto 1?" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Skicka till genbanksansvarig" }),
    );
    await waitFor(() =>
      expect(sendPhotos).toHaveBeenCalledWith({
        number: "G9002-9999",
        from_herd: "utanfor",
        date: "2026-05-14",
        documents: [{ id: 31, doc_type: "intyg" }],
      }),
    );
    expect(upload).toHaveBeenCalledTimes(1); // not uploaded again
    expect((upload.mock.calls[0] as unknown[])[1]).toBe("kop");
  });

  it("asks before closing with an unsent photo, and warns before the tab is left", async () => {
    const upload = vi.fn(async () => ({
      ok: true as const,
      data: { item_id: 7, document_id: 31 },
    }));
    const onClose = vi.fn();
    render(
      <PurchaseDialog
        open
        year={2027}
        genebankId={1}
        ownHerd="G9001"
        loadHerds={herds}
        send={vi.fn()}
        sendPhotos={vi.fn()}
        upload={upload}
        onSent={vi.fn()}
        onClose={onClose}
      />,
    );
    fill("Kaninens nummer", "G9002-2501");
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Datum för köpet", "2027-05-14");
    const beforeAny = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(beforeAny);
    expect(beforeAny.defaultPrevented).toBe(false); // nothing uploaded yet
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(onClose).toHaveBeenCalledTimes(1); // no photo: closes at once
    fireEvent.change(
      screen.getByLabelText(
        "Foto av försäljningsbeviset eller intyget (om du har)",
      ),
      { target: { files: [new File(["x"], "b.jpg", { type: "image/jpeg" })] } },
    );
    await waitFor(() => expect(upload).toHaveBeenCalled());
    await waitFor(() => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    });
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("Anmälan är inte skickad. Stäng ändå?"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
    expect(screen.getByLabelText("Kaninens nummer")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    fireEvent.click(screen.getByText("Stäng")); // the question's, not the cross
    expect(onClose).toHaveBeenCalledTimes(2);
    cleanup();
    const after = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false); // removed with the dialog
  });

  it("sends a photo of the proof or the certificate once it is uploaded, with what it shows", async () => {
    let uploaded: (v: unknown) => void = () => undefined;
    const upload = vi.fn(
      () =>
        new Promise((resolve) => {
          uploaded = resolve;
        }),
    );
    const send = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        id: 1,
        number: "G9002-2501",
        from_herd: "GX1",
        date: "2027-05-14",
        state: "ny",
      },
    });
    dialog(send, vi.fn(), upload);
    fill("Kaninens nummer", "G9002-2501");
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Datum för köpet", "2027-05-14");
    const file = new File(["x"], "bevis.jpg", { type: "image/jpeg" });
    fireEvent.change(
      screen.getByLabelText(
        "Foto av försäljningsbeviset eller intyget (om du har)",
      ),
      { target: { files: [file] } },
    );
    await waitFor(() => expect(upload).toHaveBeenCalled());
    expect((upload.mock.calls[0] as unknown[])[0]).toBeInstanceOf(FormData);
    expect(
      (
        screen.getByRole("button", {
          name: "Skicka anmälan",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true); // waits for the photo
    uploaded({ ok: true, data: { item_id: 7, document_id: 31 } });
    expect((await screen.findByRole("status")).textContent).toBe(
      "Fotot är uppladdat.",
    );
    click();
    expect(screen.getByRole("alert").textContent).toBe(
      "Välj om fotot visar försäljningsbeviset eller intyget.",
    );
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Intyg"));
    click();
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({
        number: "G9002-2501",
        from_herd: "utanfor",
        date: "2027-05-14",
        document_id: 31,
        doc_type: "intyg",
      }),
    );
  });

  it("asks for the photo again when the server no longer takes it", async () => {
    const upload = vi
      .fn()
      .mockResolvedValue({ ok: true, data: { item_id: 7, document_id: 31 } });
    const send = vi.fn().mockResolvedValue({
      ok: false,
      problem: {
        status: 409,
        title: "Konflikt",
        detail: "Fotot kan inte användas längre. Ladda upp det igen.",
        extensions: { field: "photo" },
      },
    });
    dialog(send, vi.fn(), upload);
    fill("Kaninens nummer", "G9002-2501");
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Datum för köpet", "2027-05-14");
    fireEvent.change(
      screen.getByLabelText(
        "Foto av försäljningsbeviset eller intyget (om du har)",
      ),
      {
        target: {
          files: [new File(["x"], "bevis.jpg", { type: "image/jpeg" })],
        },
      },
    );
    await screen.findByText("Fotot är uppladdat.");
    fireEvent.click(screen.getByLabelText("Försäljningsbevis"));
    click();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Fotot kan inte användas längre. Ladda upp det igen.",
    );
    expect(screen.queryByLabelText("Försäljningsbevis")).toBeNull();
    expect(send.mock.calls[0][0]).toMatchObject({
      document_id: 31,
      doc_type: "bevis",
    });
  });
});

describe("PurchaseDialog, the uploaded photo", () => {
  it("shows the member the photo they uploaded", async () => {
    const upload = vi
      .fn()
      .mockResolvedValue({ ok: true, data: { item_id: 7, document_id: 31 } });
    dialog(vi.fn(), vi.fn(), upload);
    fireEvent.change(
      screen.getByLabelText(
        "Foto av försäljningsbeviset eller intyget (om du har)",
      ),
      {
        target: {
          files: [new File(["x"], "bevis.jpg", { type: "image/jpeg" })],
        },
      },
    );
    const thumb = await screen.findByRole("img", {
      name: "Uppladdat: Foto av försäljningsbeviset eller intyget (om du har)",
    });
    expect(thumb.getAttribute("src")).toBe("blob:thumb");
    // a button that says what it does, not the browser's "no file chosen" beside the photo; its text is in the
    // field's name, with the photo it is for
    const field = screen.getByLabelText("Byt foto");
    expect(field.getAttribute("type")).toBe("file");
    expect(
      field
        .getAttribute("aria-labelledby")!
        .split(" ")
        .map((id) => document.getElementById(id)!.textContent)
        .join(" "),
    ).toBe("Byt foto Foto av försäljningsbeviset eller intyget (om du har)");
  });

  it("names a PDF, which has no picture", async () => {
    const upload = vi
      .fn()
      .mockResolvedValue({ ok: true, data: { item_id: 7, document_id: 31 } });
    dialog(vi.fn(), vi.fn(), upload);
    fireEvent.change(
      screen.getByLabelText(
        "Foto av försäljningsbeviset eller intyget (om du har)",
      ),
      {
        target: {
          files: [new File(["x"], "bevis.pdf", { type: "application/pdf" })],
        },
      },
    );
    expect(await screen.findByText("bevis.pdf")).toBeTruthy();
  });
});
