import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { renderWithPickers as render } from "../withPickers";

vi.mock("@/redux/api/apiSlice", () => ({
  useFetchIndividualsQuery: () => ({ isFetching: false }),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inskick/ny/prepare", () => ({
  prepare: vi.fn(async (file: File) => file),
}));

import {
  NOT_IN_STAMBOKEN_TEXT,
  NOTICE_INSTEAD_TEXT,
  PHOTOS_SENT_TEXT,
  PurchaseDialog,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/PurchaseDialog";
import {
  PROPOSED_TEXT,
  PURCHASE_SENT_TEXT,
  REQUEST_ESCALATED_TEXT,
  requestSentText,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";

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

const refusal = (code: string, detail: string) => ({
  ok: false,
  problem: { status: 409, title: "Konflikt", detail, extensions: { code } },
});
const DEAD = "Kaninen är registrerad som död.";
// #542: the seller of a dead rabbit cannot be asked, so the notice to genbanksansvarig is the way
const dead = () => vi.fn().mockResolvedValue(refusal("dod", DEAD));
const lacking = () =>
  vi.fn().mockResolvedValue({
    ok: false,
    problem: {
      status: 422,
      title: "Kan inte sparas",
      detail: "x",
      extensions: { code: "inte_i_stamboken" },
    },
  });

function dialog(
  send = vi.fn(),
  onSent = vi.fn(),
  upload = vi.fn(),
  sendPhotos = vi.fn(),
  year = 2027,
  find = dead(),
  request = vi.fn(),
) {
  render(
    <PurchaseDialog
      open
      year={year}
      genebankId={1}
      canNotify
      ownHerd="G9001"
      loadHerds={herds}
      send={send}
      search={vi.fn().mockResolvedValue([])}
      find={find}
      request={request}
      sendPhotos={sendPhotos}
      upload={upload}
      onSent={onSent}
      onClose={vi.fn()}
    />,
  );
  return { send, onSent, upload, sendPhotos, find, request };
}

const next = () =>
  fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
const click = () =>
  fireEvent.click(
    screen.getByRole("button", { name: "Skicka till genbanksansvarig" }),
  );
const fill = (label: string, value: string) =>
  fireEvent.change(
    screen.getByLabelText(label, { selector: "input, select, textarea" }),
    { target: { value } },
  );
// The number, and the notice's form once the dialog says the seller cannot be asked.
async function toNotice(number = "G9002-2501") {
  fill("Kaninens nummer", number);
  next();
  await screen.findByText(`${DEAD} ${NOTICE_INSTEAD_TEXT}`);
}

describe("PurchaseDialog", () => {
  it("needs the number, the seller and the date before it sends", async () => {
    const { send, find } = dialog();
    expect(
      screen.getByRole("dialog", { name: "Lägg till en kanin som saknas" }),
    ).toBeTruthy();
    next();
    expect(screen.getByRole("alert").textContent).toBe(
      "Skriv kaninens nummer.",
    );
    expect(find).not.toHaveBeenCalled();
    fill("Kaninens nummer", " G9002-2501 ");
    next();
    await screen.findByText(`${DEAD} ${NOTICE_INSTEAD_TEXT}`);
    expect(find).toHaveBeenCalledWith("G9002-2501");
    expect(screen.queryByRole("alert")).toBeNull(); // asked for, not yet missing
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
    expect(screen.getByRole("alert").textContent).toBe("Välj säljdatum.");
    const day = screen.getByLabelText("Säljdatum") as HTMLInputElement;
    expect(day.min).toBe("2027-01-01");
    fill("Säljdatum", "2027-05-14");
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
    await toNotice();
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Säljdatum", "2027-05-14");
    click();
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(PURCHASE_SENT_TEXT),
    );
    expect(send.mock.calls[0][0].from_herd).toBe("utanfor");
    expect(onSent).toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Skicka till genbanksansvarig" }),
    ).toBeNull();
    expect(screen.queryByLabelText("Kaninens nummer")).toBeNull();
  });

  it("sends the photos of a rabbit Stamboken lacks to the genebank manager (S7)", async () => {
    const send = vi.fn();
    const find = lacking();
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
    const { onSent } = dialog(send, vi.fn(), upload, sendPhotos, 2027, find);
    expect(screen.queryByText(NOT_IN_STAMBOKEN_TEXT)).toBeNull(); // only once the server says so
    fill("Kaninens nummer", "G9002-9999");
    next();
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
    next();
    await screen.findByText(NOT_IN_STAMBOKEN_TEXT);
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Säljdatum", "2027-05-14");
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
    expect(find).toHaveBeenCalledTimes(2); // once more after Ändra numret
    expect(send).not.toHaveBeenCalled(); // the photos go as an upload, not a notice
  });

  it("uses the certificate without asking its type in 2026", async () => {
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
    dialog(vi.fn(), vi.fn(), upload, sendPhotos, 2026, lacking());
    fill("Kaninens nummer", "G9002-9999");
    next();
    await screen.findByText(
      "Kaninen finns inte i Stamboken än. Skicka foto av intyget. Genbanksansvarig registrerar kaninen och för över den till dig.",
    );
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Säljdatum", "2026-05-14");
    fireEvent.change(screen.getByLabelText("Foto 1"), {
      target: {
        files: [new File(["x"], "intyg.jpg", { type: "image/jpeg" })],
      },
    });
    await screen.findByText("Fotot är uppladdat.");
    expect(screen.queryByLabelText("Försäljningsbevis")).toBeNull();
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
    expect(upload).toHaveBeenCalledTimes(1);
    expect((upload.mock.calls[0] as unknown[])[1]).toBe("inskick");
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
        canNotify
        ownHerd="G9001"
        loadHerds={herds}
        send={vi.fn()}
        search={vi.fn().mockResolvedValue([])}
        find={dead()}
        request={vi.fn()}
        sendPhotos={vi.fn()}
        upload={upload}
        onSent={vi.fn()}
        onClose={onClose}
      />,
    );
    await toNotice();
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Säljdatum", "2027-05-14");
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

  it("never sends a photo that was replaced while the close question showed (#689)", async () => {
    const answers: ((v: unknown) => void)[] = [];
    const upload = vi.fn(() => new Promise((resolve) => answers.push(resolve)));
    const sendPhotos = vi.fn(async () => ({ ok: true, data: {} }));
    const find = vi.fn(async () => ({
      ok: false,
      problem: { status: 404, extensions: { code: "inte_i_stamboken" } },
    }));
    dialog(vi.fn(), vi.fn(), upload, sendPhotos, 2026, find);
    fill("Kaninens nummer", "G9002-2501");
    next();
    await screen.findByLabelText("Foto 1");
    const pick = (name: string) =>
      fireEvent.change(screen.getByLabelText("Foto 1"), {
        target: {
          files: [new File(["x"], name, { type: "image/jpeg" })],
        },
      });
    pick("a.jpg");
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
    await screen.findByLabelText("Foto 1");
    pick("b.jpg");
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    const done = (i: number, document_id: number) =>
      act(async () =>
        answers[i]({ ok: true, data: { item_id: 7, document_id } }),
      );
    await done(1, 32);
    await done(0, 31);
    fill("Säljdatum", "2026-05-14");
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    click();
    await waitFor(() => expect(sendPhotos).toHaveBeenCalled());
    expect(JSON.stringify(sendPhotos.mock.calls[0])).toContain('"id":32');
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
    await toNotice();
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Säljdatum", "2027-05-14");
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
          name: "Skicka till genbanksansvarig",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true); // waits for the photo
    uploaded({ ok: true, data: { item_id: 7, document_id: 31 } });
    expect(await screen.findByText("Fotot är uppladdat.")).toBeTruthy();
    click();
    expect(screen.getByRole("alert").textContent).toBe(
      "Välj om fotot visar försäljningsbeviset eller intyget.",
    );
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Intyg"));
    // #756: a certificate can be written off with the notice too
    fireEvent.click(screen.getByRole("button", { name: "Skriv av intyget" }));
    fill("Ögonfärg", "Brun");
    click();
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({
        number: "G9002-2501",
        from_herd: "utanfor",
        date: "2027-05-14",
        document_id: 31,
        doc_type: "intyg",
        transcription: { genbanksnr: "G9002-2501", ogonfarg: "Brun" },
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
    await toNotice();
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Säljdatum", "2027-05-14");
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

describe("PurchaseDialog, the köpbegäran (#542)", () => {
  const kanel = {
    ok: true,
    data: { number: "G9002-2501", name: "Kanel", herd: "G9002" },
  };
  const ask = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Skicka begäran till G9002" }),
    );

  it("asks the herd that holds the rabbit, with no seller or photo to give", async () => {
    const find = vi.fn().mockResolvedValue(kanel);
    const request = vi
      .fn()
      .mockResolvedValue({ ok: true, data: { id: 5, escalated: false } });
    const { onSent, send } = dialog(
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      2027,
      find,
      request,
    );
    expect(screen.queryByLabelText("Säljdatum")).toBeNull(); // the number first
    fill("Kaninens nummer", "g9002-2501");
    next();
    expect((await screen.findByRole("status")).textContent).toBe(
      "G9002-2501 Kanel står i G9002. Vi ber G9002 godkänna köpet.",
    );
    expect(
      screen.queryByRole("radiogroup", { name: "Säljarens besättning" }),
    ).toBeNull();
    expect(screen.queryByLabelText(/Foto/)).toBeNull();
    ask();
    expect(screen.getByRole("alert").textContent).toBe("Välj säljdatum.");
    fill("Säljdatum", "2027-05-14");
    ask();
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({
        number: "G9002-2501",
        seller: "G9002",
        date: "2027-05-14",
      }),
    );
    expect(await screen.findByText(requestSentText("G9002"))).toBeTruthy();
    expect(onSent).toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("says when the request went to genbanksansvarig at once", async () => {
    const request = vi
      .fn()
      .mockResolvedValue({ ok: true, data: { id: 5, escalated: true } });
    dialog(
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      2027,
      vi.fn().mockResolvedValue(kanel),
      request,
    );
    fill("Kaninens nummer", "G9002-2501");
    next();
    await screen.findByText(/står i G9002/);
    fill("Säljdatum", "2027-05-14");
    ask();
    expect(await screen.findByText(REQUEST_ESCALATED_TEXT)).toBeTruthy();
  });

  it("needs nothing more when the seller already reported the sale", async () => {
    const request = vi
      .fn()
      .mockResolvedValue(refusal("foreslagen", "Säljaren har redan…"));
    const { onSent } = dialog(
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      2027,
      vi.fn().mockResolvedValue(kanel),
      request,
    );
    fill("Kaninens nummer", "G9002-2501");
    next();
    await screen.findByText(/står i G9002/);
    fill("Säljdatum", "2027-05-14");
    ask();
    expect(await screen.findByText(PROPOSED_TEXT)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onSent).not.toHaveBeenCalled(); // nothing was made
  });

  it("names no herd for a rabbit sold outside the genebank", async () => {
    dialog(
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      2027,
      vi.fn().mockResolvedValue({
        ok: true,
        data: { number: "G9002-2501", name: null, herd: "GX1" },
      }),
    );
    fill("Kaninens nummer", "G9002-2501");
    next();
    expect((await screen.findByRole("status")).textContent).toBe(
      "G9002-2501 står som såld utanför genbanken. Genbanksansvarig avgör köpet.",
    );
    expect(
      screen.getByRole("button", {
        name: "Skicka begäran till genbanksansvarig",
      }),
    ).toBeTruthy();
  });

  it("sends a notice when the seller reported the sale to another herd", async () => {
    const OTHER =
      "Säljaren har rapporterat en annan försäljning av kaninen, och genbanksansvarig avgör den.";
    const request = vi
      .fn()
      .mockResolvedValue(refusal("foreslagen_annan", OTHER));
    const send = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        id: 7,
        number: "G9002-2501",
        from_herd: "G9002",
        date: "2027-05-14",
        state: "ny",
      },
    });
    dialog(
      send,
      vi.fn(),
      vi.fn(),
      vi.fn(),
      2027,
      vi.fn().mockResolvedValue(kanel),
      request,
    );
    fill("Kaninens nummer", "G9002-2501");
    next();
    await screen.findByText(/står i G9002/);
    fill("Säljdatum", "2027-05-14");
    ask();
    expect(
      await screen.findByText(`${OTHER} ${NOTICE_INSTEAD_TEXT}`),
    ).toBeTruthy();
    expect(screen.getByLabelText("Säljdatum")).toHaveProperty(
      "value",
      "2027-05-14",
    );
  });

  it("shows the lookup's conflict for a rabbit already in the herd", async () => {
    const detail = "G9001-2501 står redan i din besättning.";
    const find = vi.fn().mockResolvedValue({
      ok: false,
      problem: { status: 409, title: "Konflikt", detail },
    });
    dialog(vi.fn(), vi.fn(), vi.fn(), vi.fn(), 2027, find);
    fill("Kaninens nummer", "G9001-2501");
    next();
    expect((await screen.findByRole("alert")).textContent).toBe(detail);
    expect(screen.queryByLabelText("Säljdatum")).toBeNull();
  });

  it("asks again for another number", async () => {
    const find = vi.fn().mockResolvedValue(kanel);
    dialog(vi.fn(), vi.fn(), vi.fn(), vi.fn(), 2027, find);
    fill("Kaninens nummer", "G9002-2501");
    next();
    await screen.findByText(/står i G9002/);
    fill("Kaninens nummer", "G9002-2502");
    expect(screen.queryByText(/står i G9002/)).toBeNull();
    expect(screen.getByRole("button", { name: "Fortsätt" })).toBeTruthy();
  });
});

describe("PurchaseDialog, the uploaded photo", () => {
  it("shows the member the photo they uploaded", async () => {
    const upload = vi
      .fn()
      .mockResolvedValue({ ok: true, data: { item_id: 7, document_id: 31 } });
    dialog(vi.fn(), vi.fn(), upload);
    await toNotice();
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
    // PhotoThumb sets src in an effect, after the image is in the page
    await waitFor(() => expect(thumb.getAttribute("src")).toBe("blob:thumb"));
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
    await toNotice();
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

// #756: the certificate written off in the dialog goes with its photo
describe("PurchaseDialog, Skriv av intyget", () => {
  const PHOTOS = [
    ["none", {}, undefined],
    [
      "part",
      { Ögonfärg: "Brun" },
      { genbanksnr: "G9002-2501", ogonfarg: "Brun" },
    ],
    [
      "all",
      {
        Intygsnummer: "P1",
        Kön: "Hona",
        Födelsedatum: "2027-01-02",
        Färg: "Blå",
        Ögonfärg: "Brun",
        Klofärg: "Mörk",
        "Färg på buken": "Vit",
        "Födda i kullen": "5",
        "Levande efter 6 veckor": "4",
      },
      {
        genbanksnr: "G9002-2501",
        intygsnummer: "P1",
        kon: "Hona",
        fodelsedatum: "2027-01-02",
        farg: "Blå",
        ogonfarg: "Brun",
        klofarg: "Mörk",
        bukfarg: "Vit",
        fodda_i_kullen: "5",
        levande_efter_6_veckor: "4",
      },
    ],
  ] as const;

  async function photos(docType: "Försäljningsbevis" | "Intyg") {
    const upload = vi
      .fn()
      .mockResolvedValue({ ok: true, data: { item_id: 7, document_id: 31 } });
    const sendPhotos = vi.fn().mockResolvedValue({ ok: true, data: { id: 1 } });
    dialog(vi.fn(), vi.fn(), upload, sendPhotos, 2027, lacking());
    fill("Kaninens nummer", "G9002-2501");
    next();
    fireEvent.change(await screen.findByLabelText(/Välj foto Foto 1/), {
      target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] },
    });
    await screen.findByText("Fotot är uppladdat.");
    // nothing to write off until the photo is known to show a certificate
    expect(
      screen.queryByRole("button", { name: "Skriv av intyget" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: docType }));
    return sendPhotos;
  }

  async function sent(sendPhotos: ReturnType<typeof vi.fn>) {
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fill("Säljdatum", "2027-05-14");
    click();
    await waitFor(() => expect(sendPhotos).toHaveBeenCalled());
    return sendPhotos.mock.calls[0][0].documents[0];
  }

  it.each(PHOTOS)(
    "sends the photo with what is written: %s",
    async (_, typed, kept) => {
      const sendPhotos = await photos("Intyg");
      fireEvent.click(screen.getByRole("button", { name: "Skriv av intyget" }));
      expect(screen.getAllByDisplayValue("G9002-2501")).toHaveLength(2);
      for (const [label, value] of Object.entries(typed)) fill(label, value);
      const document = await sent(sendPhotos);
      expect(document.transcription).toEqual(kept);
    },
  );

  it("sends a note alone, without what Stamboken filled in", async () => {
    const sendPhotos = await photos("Intyg");
    fireEvent.click(screen.getByRole("button", { name: "Skriv av intyget" }));
    fill("Stämmer något inte?", "Far står fel.");
    expect((await sent(sendPhotos)).transcription).toEqual({
      anteckning: "Far står fel.",
    });
  });

  it("sends nothing when a field is typed and erased", async () => {
    const sendPhotos = await photos("Intyg");
    fireEvent.click(screen.getByRole("button", { name: "Skriv av intyget" }));
    fill("Ögonfärg", "Brun");
    fill("Ögonfärg", "");
    expect((await sent(sendPhotos)).transcription).toBeUndefined();
  });

  it("shows what a new photo takes over, and lets the number follow the dialog's", async () => {
    const sendPhotos = await photos("Intyg");
    fireEvent.click(screen.getByRole("button", { name: "Skriv av intyget" }));
    fill("Ögonfärg", "Brun");
    fireEvent.change(
      screen.getByLabelText("Individnummer", { selector: "[name=genbanksnr]" }),
      { target: { value: "G9002-2599" } },
    );
    fill("Kaninens nummer", "G9002-2502");
    next();
    fireEvent.change(await screen.findByLabelText(/Byt foto Foto 1/), {
      target: { files: [new File(["y"], "b.jpg", { type: "image/jpeg" })] },
    });
    await screen.findByText("Fotot är uppladdat.");
    fireEvent.click(screen.getByRole("radio", { name: "Intyg" }));
    expect(screen.getByLabelText("Ögonfärg").closest("[hidden]")).toBeNull();
    expect((await sent(sendPhotos)).transcription).toEqual({
      genbanksnr: "G9002-2502",
      ogonfarg: "Brun",
    });
  });

  it("offers nothing for a försäljningsbevis", async () => {
    const sendPhotos = await photos("Försäljningsbevis");
    expect(
      screen.queryByRole("button", { name: "Skriv av intyget" }),
    ).toBeNull();
    expect(await sent(sendPhotos)).toEqual({ id: 31, doc_type: "bevis" });
  });
});

// #689: Byt foto keeps what was written off the old one, so a failed replacement is still unsent
it("Back asks after a photo has failed to upload", async () => {
  const upload = vi.fn(async () => ({
    ok: false as const,
    problem: { status: 500, title: "Fel", detail: "x" },
  }));
  const onClose = vi.fn();
  render(
    <PurchaseDialog
      open
      year={2027}
      genebankId={1}
      canNotify
      ownHerd="G9001"
      loadHerds={herds}
      send={vi.fn()}
      search={vi.fn().mockResolvedValue([])}
      find={dead()}
      request={vi.fn()}
      sendPhotos={vi.fn()}
      upload={upload}
      onSent={vi.fn()}
      onClose={onClose}
    />,
  );
  await toNotice();
  fireEvent.change(
    screen.getByLabelText(
      "Foto av försäljningsbeviset eller intyget (om du har)",
    ),
    { target: { files: [new File(["x"], "b.jpg", { type: "image/jpeg" })] } },
  );
  await waitFor(() => expect(upload).toHaveBeenCalled());
  await act(async () => {});
  // Avbryt asks too, as Back does
  act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
  fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
  fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
  expect(screen.getByText("Anmälan är inte skickad. Stäng ändå?")).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});
