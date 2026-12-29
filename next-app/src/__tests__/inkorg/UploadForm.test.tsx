import "@testing-library/jest-dom/vitest";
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

import "@/i18n";
import { useMode } from "@/lib/mode-context";

vi.mock("@/lib/mode-context", () => ({ useMode: vi.fn() }));

const push = vi.fn();
const uploadIntyg = vi.fn();
const checkCertificate = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: vi.fn() }),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inskick/ny/actions", () => ({
  uploadIntyg: (...a: unknown[]) => uploadIntyg(...a),
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/inskick/ny/certificateCheck",
  () => ({
    checkCertificate: (...a: unknown[]) => checkCertificate(...a),
  }),
);

import { UploadForm } from "@/app/(app)/stamboken/(dashboard)/inskick/ny/UploadForm";

const pdf = () => new File(["x"], "intyg.pdf", { type: "application/pdf" });

function pick() {
  fireEvent.change(screen.getByTestId("inskick-files"), {
    target: { files: [pdf()] },
  });
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(useMode).mockReturnValue("prod");
  push.mockReset();
  uploadIntyg.mockReset();
  checkCertificate.mockReset();
});
afterEach(cleanup);

describe("UploadForm", () => {
  it("explains where demo submissions go before a file is chosen", () => {
    vi.mocked(useMode).mockReturnValue("demo");
    render(<UploadForm herds={["G9001"]} />);
    expect(screen.getByRole("note")).toHaveTextContent(
      "Det du laddar upp här stannar i testmiljön och läses inte in i Stamboken.",
    );
  });

  it("preselects the only herd", () => {
    render(<UploadForm herds={["G9001"]} />);
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.getByLabelText("Besättning")).toHaveValue("G9001");
  });

  it("says what is missing when Skicka is pressed too early, and sends nothing", () => {
    render(<UploadForm herds={["G9001", "M9001"]} />);
    const skicka = screen.getByRole("button", { name: "Skicka" });
    expect(skicka).toBeEnabled();
    fireEvent.click(skicka);
    expect(screen.getByRole("alert")).toHaveTextContent("Välj besättning");
    expect(screen.getByLabelText("Besättning")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Besättning"), {
      target: { value: "M9001" },
    });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(skicka);
    expect(screen.getByRole("alert")).toHaveTextContent("Välj minst en bild");
    expect(uploadIntyg).not.toHaveBeenCalled();
  });

  it("starts on the herd the member came from (?herd=), else the one used last", async () => {
    localStorage.clear();
    const { unmount } = render(
      <UploadForm herds={["G9001", "M9001"]} initialHerd="M9001" />,
    );
    expect(screen.getByLabelText("Besättning")).toHaveValue("M9001");
    unmount();
    // A herd that is not hers is ignored.
    render(<UploadForm herds={["G9001", "M9001"]} initialHerd="G1" />);
    expect(screen.getByLabelText("Besättning")).toHaveValue("");
    cleanup();
    // Sending remembers the herd; the next visit without a link starts on it.
    uploadIntyg.mockResolvedValueOnce({ ok: true, itemId: 1 });
    render(<UploadForm herds={["G9001", "M9001"]} />);
    fireEvent.change(screen.getByLabelText("Besättning"), {
      target: { value: "M9001" },
    });
    pick();
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    cleanup();
    render(<UploadForm herds={["G9001", "M9001"]} />);
    await waitFor(() =>
      expect(screen.getByLabelText("Besättning")).toHaveValue("M9001"),
    );
    cleanup();
    // The link wins over what was used last.
    render(<UploadForm herds={["G9001", "M9001"]} initialHerd="G9001" />);
    expect(screen.getByLabelText("Besättning")).toHaveValue("G9001");
    localStorage.clear();
  });

  it("does not pick another herd when the linked one is not offered", () => {
    localStorage.setItem("stamboken.inskick.herd.prod", "G9001");
    render(<UploadForm herds={["G9001", "M9001"]} initialHerd="G1" />);
    expect(screen.getByLabelText("Besättning")).toHaveValue("");
  });

  it("leaves the choice open when the only herd offered is not the one linked", () => {
    render(<UploadForm herds={["G9002"]} initialHerd="G9001" />);
    expect(screen.getByLabelText("Besättning")).toHaveValue("");
    expect(
      screen.getByRole("option", { name: "Välj besättning" }),
    ).toBeInTheDocument();
  });

  it("opens on the linked herd for a queue worker, and does not remember it", async () => {
    uploadIntyg.mockResolvedValueOnce({ ok: true, itemId: 1 });
    render(
      <UploadForm
        herds={["G9001"]}
        herdOptions={[
          { herd: "G9001", herd_name: "Egen", is_active: true },
          { herd: "G1274", herd_name: "Annans", is_active: true },
        ]}
        initialHerd="G1274"
      />,
    );
    expect(screen.getByLabelText("Besättning")).toHaveValue("G1274");
    pick();
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(localStorage.getItem("stamboken.inskick.herd.prod")).toBeNull();
  });

  it("names the genebank beside each herd in the choice", () => {
    render(<UploadForm herds={["G9001", "M9001"]} />);
    expect(
      screen.getByRole("option", { name: "G9001 – Gotlandskanin" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "M9001 – Mellerudskanin" }),
    ).toBeInTheDocument();
  });

  it("lets a queue worker search any herd and sends its code", async () => {
    uploadIntyg.mockResolvedValueOnce({
      ok: true,
      documents: [],
      itemId: 14,
    });
    render(
      <UploadForm
        herds={[]}
        herdOptions={[
          { herd: "G9001", herd_name: "Testbesättningen", is_active: true },
        ]}
      />,
    );
    const input = screen.getByRole("combobox", { name: "Besättning" });
    fireEvent.change(input, { target: { value: "G9" } });
    fireEvent.click(await screen.findByText("G9001 – Testbesättningen"));
    pick();
    fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect((uploadIntyg.mock.calls[0][0] as FormData).get("herd")).toBe(
      "G9001",
    );
  });

  it("with onSent sends for the given herd and leaves the item to onSent (Registrera kanin, #334)", async () => {
    uploadIntyg.mockResolvedValueOnce({ ok: true, documents: [], itemId: 15 });
    const onSent = vi.fn().mockResolvedValue(undefined);
    render(<UploadForm herds={["G9001"]} onSent={onSent} />);
    expect(screen.queryByLabelText("Besättning")).toBeNull();
    expect(screen.queryByLabelText("Meddelande (valfritt)")).toBeNull();
    pick();
    fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
    await waitFor(() => expect(onSent).toHaveBeenCalledWith(15));
    expect(push).not.toHaveBeenCalled();
    const form = uploadIntyg.mock.calls[0][0] as FormData;
    expect(form.get("herd")).toBe("G9001");
    expect(form.has("message")).toBe(false);
    expect(form.get("take")).toBe("1");
  });

  it("offers to add more pictures, and how, once one is chosen", () => {
    render(<UploadForm herds={["G9001"]} />);
    expect(screen.queryByText(/flera bilder på en gång/)).toBeNull();
    pick();
    expect(
      screen.getByRole("button", { name: "Lägg till fler bilder" }),
    ).toBeEnabled();
    expect(screen.getByText(/flera bilder på en gång/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 fil vald. De skickas när du trycker Skicka.",
    );
  });

  it("lists every picture chosen in one go, even though the picker's list is emptied at once", () => {
    render(<UploadForm herds={["G9001"]} />);
    const input = screen.getByTestId("inskick-files") as HTMLInputElement;
    // Like a browser's live FileList: resetting the value empties it.
    let live: File[] = [];
    Object.defineProperty(input, "files", { get: () => live });
    Object.defineProperty(input, "value", {
      get: () => "",
      set: () => live.splice(0),
      configurable: true,
    });
    const choose = (n: number) => {
      live = Array.from(
        { length: n },
        (_, i) => new File(["x"], `${n}-${i}.jpg`, { type: "image/jpeg" }),
      );
      fireEvent.change(input);
    };
    // Two picks in one render batch: React runs the second update after the reset.
    act(() => {
      choose(2);
      choose(3);
    });
    expect(screen.getByRole("status")).toHaveTextContent("5 filer valda");
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText("Bild 5")).toBeInTheDocument();
  });

  it("adds to the list on a second pick and removes one row", () => {
    render(<UploadForm herds={["G9001"]} />);
    pick();
    pick();
    expect(screen.getByText("PDF 1")).toBeInTheDocument();
    expect(screen.getByText("PDF 2")).toBeInTheDocument();
    // The file's own name stays visible under the heading, whole in the title.
    expect(screen.getAllByTitle("intyg.pdf")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Ta bort PDF 1" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("stops adding at the server's limit of ten files and says how many were left out", () => {
    render(<UploadForm herds={["G9001"]} />);
    const input = screen.getByTestId("inskick-files");
    fireEvent.change(input, {
      target: {
        files: Array.from(
          { length: 12 },
          (_, i) => new File(["x"], `${i}.pdf`, { type: "application/pdf" }),
        ),
      },
    });
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Högst 10 filer går att skicka på en gång. 2 lades inte till.",
    );
    expect(
      screen.getByRole("button", { name: "Lägg till fler bilder" }),
    ).toBeDisabled();
  });

  it("explains the page above the form, but not in the demo or for a queue worker", () => {
    const { rerender } = render(<UploadForm herds={["G9001"]} intro />);
    expect(
      screen.getByText(/Fotografera pappersintyg för kaniner som inte finns/),
    ).toBeInTheDocument();
    rerender(<UploadForm herds={["G9001"]} />);
    expect(screen.queryByText(/Fotografera pappersintyg/)).toBeNull();
    vi.mocked(useMode).mockReturnValue("demo");
    rerender(<UploadForm herds={["G9001"]} intro />);
    expect(screen.queryByText(/Fotografera pappersintyg/)).toBeNull();
  });

  it("keeps the chosen files while a send runs", async () => {
    let finish: (r: unknown) => void = () => {};
    uploadIntyg.mockReturnValueOnce(new Promise((r) => (finish = r)));
    render(<UploadForm herds={["G9001"]} />);
    pick();
    fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
    try {
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Lägg till fler bilder" }),
        ).toBeDisabled(),
      );
      expect(
        screen.getByRole("button", { name: "Ta bort PDF 1" }),
      ).toBeDisabled();
      expect(
        screen.getByText("Skickar 1 fil. Stäng inte sidan."),
      ).toBeInTheDocument();
    } finally {
      // Settle the send: React entangles a pending async transition with later ones.
      finish({ ok: false, error: "Avbrutet" });
    }
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Lägg till fler bilder" }),
      ).toBeEnabled(),
    );
  });

  it.each(["demo", "prod"] as const)(
    "sends the files once from the %s form",
    async (mode) => {
      vi.mocked(useMode).mockReturnValue(mode);
      uploadIntyg.mockResolvedValueOnce({
        ok: true,
        documents: [],
        itemId: 12,
      });
      render(<UploadForm herds={["G9001"]} />);
      pick();
      fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
      await waitFor(() =>
        expect(push).toHaveBeenCalledWith("/stamboken/inskick#arende-12"),
      );
      expect(uploadIntyg).toHaveBeenCalledTimes(1);
      expect(uploadIntyg).toHaveBeenCalledWith(expect.any(FormData), mode);
      expect(
        (uploadIntyg.mock.calls[0][0] as FormData).has("accept_warnings"),
      ).toBe(false);
      // A member's or queue worker's upload waits in the queue: only Registrera kanin takes it.
      expect((uploadIntyg.mock.calls[0][0] as FormData).has("take")).toBe(
        false,
      );
    },
  );

  it("shows the warnings of a refused upload, then Skicka ändå sends again with accept_warnings", async () => {
    uploadIntyg
      .mockResolvedValueOnce({
        ok: false,
        error: "Bilden kan vara svår att läsa.",
        warnings: [{ file: 0, page: null, warnings: ["suddig"] }],
      })
      .mockResolvedValueOnce({ ok: true, documents: [], itemId: 13 });
    render(<UploadForm herds={["G9001"]} />);
    pick();
    fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
    expect(
      await screen.findByText("Bilden ser suddig ut. Ta om den?"),
    ).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Ta om" })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Skicka ändå" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Skicka ändå" }));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/stamboken/inskick#arende-13"),
    );
    const forms = uploadIntyg.mock.calls.map((c) => c[0] as FormData);
    expect(forms.map((f) => f.get("accept_warnings"))).toEqual([null, "1"]);
  });

  it("shows the API problem detail on failure", async () => {
    uploadIntyg.mockResolvedValueOnce({
      ok: false,
      error: "Otillåten filtyp. Bara JPEG, PNG, WebP, HEIC och PDF.",
    });
    render(<UploadForm herds={["G9001", "G9002"]} />);
    fireEvent.change(screen.getByLabelText("Besättning"), {
      target: { value: "G9002" },
    });
    pick();
    fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Otillåten filtyp",
    );
  });

  it("refuses more than 48 MB in total, the room nginx's 50 MiB leaves for the multipart overhead", async () => {
    render(<UploadForm herds={["G9001"]} />);
    const big = (n: number) =>
      new File([new Uint8Array(n)], "stor.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByTestId("inskick-files"), {
      target: { files: [big(24 * 1024 * 1024), big(24 * 1024 * 1024 + 1)] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("högst 48 MB");
    expect(uploadIntyg).not.toHaveBeenCalled();
  });

  it("refuses a single file over the server's 25 MB and names it", async () => {
    render(<UploadForm herds={["G9001"]} />);
    const big = new File([new Uint8Array(25 * 1024 * 1024 + 1)], "stor.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByTestId("inskick-files"), {
      target: { files: [big] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "PDF 1 är för stor (högst 25 MB per fil).",
    );
    expect(uploadIntyg).not.toHaveBeenCalled();
  });

  it("keeps the files and says so when the call itself fails (connection dropped)", async () => {
    uploadIntyg.mockRejectedValueOnce(new Error("fetch failed"));
    render(<UploadForm herds={["G9001"]} />);
    pick();
    fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Uppladdningen avbröts. Försök igen.",
    );
    expect(screen.getByLabelText("Valda filer")).toHaveTextContent("PDF 1");
    // The transition can still be pending when the alert shows: wait for the button to come back.
    expect(await screen.findByRole("button", { name: "Skicka" })).toBeEnabled();
  });

  describe("Skriv av intyget: det som väljs i stället för att skrivas (#786)", () => {
    const COLORS = {
      Gotlandskanin: [
        { id: 2, name: "Viltgrå", comment: null },
        { id: 99, name: "Allt annat", comment: null },
      ],
      Mellerudskanin: [{ id: 1, name: "Vit", comment: null }],
    };
    const open = (herds = ["G9001"]) => {
      render(<UploadForm herds={herds} colors={COLORS} />);
      pick();
      fireEvent.click(screen.getByRole("button", { name: "Skriv av intyget" }));
    };
    const born = () =>
      screen.getByLabelText(/Födelsedatum/, { selector: "input" });
    async function sent() {
      uploadIntyg.mockResolvedValueOnce({ ok: true, itemId: 1 });
      fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
      await waitFor(() => expect(uploadIntyg).toHaveBeenCalled());
      const fd = uploadIntyg.mock.calls[0][0] as FormData;
      const written = fd.get("transcription") as string | null;
      return written && JSON.parse(written)["0"];
    }

    it("sends the chosen sex, date and colour under the old keys, and the colour note", async () => {
      open();
      fireEvent.change(screen.getByLabelText("Kön"), {
        target: { value: "Okänt" },
      });
      fireEvent.change(born(), { target: { value: "2026-09-26" } });
      fireEvent.mouseDown(screen.getByRole("combobox", { name: "Färg" }));
      fireEvent.click(screen.getByRole("option", { name: "99 Allt annat" }));
      fireEvent.change(screen.getByLabelText("Färganteckning"), {
        target: { value: "Blågrå" },
      });
      // the atlas's card and guide are not for copying a paper
      expect(
        screen.queryByRole("button", { name: /Visa färgen|Hjälp mig/ }),
      ).toBeNull();
      expect(await sent()).toEqual({
        kon: "Okänt",
        fodelsedatum: "2026-09-26",
        farg: "Allt annat",
        farganteckning: "Blågrå",
      });
    });

    it("refuses a date ahead at the field, and the photo is sent all the same", async () => {
      open();
      fireEvent.change(born(), { target: { value: "2099-01-01" } });
      expect(
        screen.getByText("Datumet kan inte vara senare än i dag."),
      ).toBeInTheDocument();
      expect(await sent()).toBeNull();
    });

    it("sends a colour typed over the picked one and never picked, cut at 60", async () => {
      open();
      const box = screen.getByRole("combobox", { name: "Färg" });
      fireEvent.mouseDown(box);
      fireEvent.click(screen.getByRole("option", { name: "99 Allt annat" }));
      fireEvent.change(box, { target: { value: "x".repeat(61) } });
      fireEvent.blur(box);
      expect(box).toHaveValue("x".repeat(60));
      expect(await sent()).toEqual({ farg: "x".repeat(60) });
    });

    it("takes the list's own label typed out as that colour", async () => {
      open();
      const box = screen.getByRole("combobox", { name: "Färg" });
      fireEvent.change(box, { target: { value: "2 viltgrå" } });
      fireEvent.blur(box);
      expect(await sent()).toEqual({ farg: "Viltgrå" });
    });

    it("shows what it sends after the list has been gone and come back", async () => {
      open(["G9001", "M9001"]);
      const herd = (value: string) =>
        fireEvent.change(screen.getByLabelText("Besättning"), {
          target: { value },
        });
      herd("G9001");
      const box = () => screen.getByRole("combobox", { name: "Färg" });
      fireEvent.change(box(), { target: { value: "Blågrå" } });
      herd("");
      fireEvent.change(screen.getByLabelText("Färg"), {
        target: { value: "Vit" },
      });
      herd("G9001");
      expect(box()).toHaveValue("Vit");
    });

    it("lists the herd's own genebank", () => {
      open(["M9001"]);
      fireEvent.mouseDown(screen.getByRole("combobox", { name: "Färg" }));
      expect(
        within(screen.getByRole("listbox"))
          .getAllByRole("option")
          .map((o) => o.textContent),
      ).toEqual(["1 Vit"]);
    });

    it("leaves the colour a free text while no herd is chosen", async () => {
      open(["G9001", "M9001"]);
      expect(screen.queryByRole("combobox", { name: "Färg" })).toBeNull();
      expect(screen.getByLabelText("Färg")).toHaveAttribute("maxlength", "60");
    });
  });

  describe("Skriv av intyget (#463)", () => {
    const toggle = () =>
      screen.queryByRole("button", { name: "Skriv av intyget" });

    it("is closed to begin with, per picture, and a send without it carries nothing", async () => {
      uploadIntyg.mockResolvedValueOnce({ ok: true, itemId: 1 });
      render(<UploadForm herds={["G9001"]} />);
      expect(toggle()).toBeNull();
      pick();
      expect(toggle()).toHaveAttribute("aria-expanded", "false");
      expect(screen.getByText(/Hjälp oss: skriv av allt/)).toBeVisible();
      expect(
        screen.getByText("Det går bra att skicka bara fotot."),
      ).toBeVisible();
      expect(screen.getByLabelText("Ögonfärg")).not.toBeVisible();
      fireEvent.click(toggle()!);
      expect(screen.getByLabelText("Ögonfärg")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
      await waitFor(() => expect(uploadIntyg).toHaveBeenCalled());
      const fd = uploadIntyg.mock.calls[0][0] as FormData;
      expect(fd.has("transcription")).toBe(false);
    });

    it("sends what was written, per file, without the empty fields", async () => {
      uploadIntyg.mockResolvedValueOnce({ ok: true, itemId: 1 });
      render(<UploadForm herds={["G9001"]} />);
      pick();
      fireEvent.change(
        screen.getByLabelText("Namn", { selector: "[name=namn]" }),
        {
          target: { value: " Lotta " },
        },
      );
      fireEvent.change(
        screen.getByLabelText("Namn", { selector: "[name=far-namn]" }),
        { target: { value: "Olle" } },
      );
      fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
      await waitFor(() => expect(uploadIntyg).toHaveBeenCalled());
      const fd = uploadIntyg.mock.calls[0][0] as FormData;
      expect(JSON.parse(fd.get("transcription") as string)).toEqual({
        "0": { namn: "Lotta", far: { namn: "Olle" } },
      });
    });

    it("sends a note alone, and the closed section says it holds text", async () => {
      uploadIntyg.mockResolvedValueOnce({ ok: true, itemId: 1 });
      render(<UploadForm herds={["G9001"]} />);
      pick();
      fireEvent.change(screen.getByLabelText("Stämmer något inte?"), {
        target: { value: "Farfar står fel, det ska vara G9001-2401. " },
      });
      expect(screen.getByText("· ifyllt")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
      await waitFor(() => expect(uploadIntyg).toHaveBeenCalled());
      const fd = uploadIntyg.mock.calls[0][0] as FormData;
      expect(JSON.parse(fd.get("transcription") as string)).toEqual({
        "0": { anteckning: "Farfar står fel, det ska vara G9001-2401." },
      });
    });

    it("follows the new photo when a blurry one is retaken", async () => {
      uploadIntyg
        .mockResolvedValueOnce({
          ok: false,
          error: "Bilden kan vara svår att läsa.",
          warnings: [{ file: 0, page: null, warnings: ["suddig"] }],
        })
        .mockResolvedValueOnce({ ok: true, documents: [], itemId: 13 });
      render(<UploadForm herds={["G9001"]} />);
      pick();
      fireEvent.change(
        screen.getByLabelText("Namn", { selector: "[name=namn]" }),
        {
          target: { value: "Lotta" },
        },
      );
      fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
      const retake = await screen.findByRole("button", { name: "Ta om" });
      await waitFor(() => expect(retake).toBeEnabled());
      fireEvent.click(retake);
      pick(); // the new photo
      fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
      await waitFor(() => expect(uploadIntyg).toHaveBeenCalledTimes(2));
      const fd = uploadIntyg.mock.calls[1][0] as FormData;
      expect(fd.getAll("files")).toHaveLength(1);
      expect(JSON.parse(fd.get("transcription") as string)).toEqual({
        "0": { namn: "Lotta" },
      });
    });

    it("hands nothing on after a cancelled retake", async () => {
      uploadIntyg
        .mockResolvedValueOnce({
          ok: false,
          error: "Bilden kan vara svår att läsa.",
          warnings: [{ file: 0, page: null, warnings: ["suddig"] }],
        })
        .mockResolvedValueOnce({ ok: true, documents: [], itemId: 13 });
      render(<UploadForm herds={["G9001"]} />);
      pick();
      fireEvent.change(
        screen.getByLabelText("Namn", { selector: "[name=namn]" }),
        { target: { value: "Lotta" } },
      );
      fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
      const retake = await screen.findByRole("button", { name: "Ta om" });
      await waitFor(() => expect(retake).toBeEnabled());
      fireEvent.click(retake);
      fireEvent(screen.getByTestId("inskick-files"), new Event("cancel")); // no new photo
      pick(); // an ordinary add
      fireEvent.click(await screen.findByRole("button", { name: "Skicka" }));
      await waitFor(() => expect(uploadIntyg).toHaveBeenCalledTimes(2));
      const fd = uploadIntyg.mock.calls[1][0] as FormData;
      expect(fd.getAll("files")).toHaveLength(1);
      expect(fd.has("transcription")).toBe(false);
    });

    it("is not offered, and not sent, when the sender works the item herself", async () => {
      uploadIntyg.mockResolvedValueOnce({ ok: true, itemId: 1 });
      render(<UploadForm herds={["G9001"]} onSent={async () => {}} />);
      pick();
      expect(toggle()).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
      await waitFor(() => expect(uploadIntyg).toHaveBeenCalled());
      expect(
        (uploadIntyg.mock.calls[0][0] as FormData).has("transcription"),
      ).toBe(false);
    });
  });

  describe("the parents looked up (#786)", () => {
    const open = (herds = ["G9001"]) => {
      render(<UploadForm herds={herds} />);
      pick();
      fireEvent.click(screen.getByRole("button", { name: "Skriv av intyget" }));
    };
    const box = (name: string) =>
      document.querySelector<HTMLInputElement>(`[name=${name}]`)!;
    const write = (name: string, value: string) =>
      fireEvent.change(box(name), { target: { value } });
    const leave = async (name: string) => {
      await act(async () => {
        fireEvent.blur(box(name));
      });
    };
    const HELP = /Stämmer det inte: läs intyget en gång till/;

    it("says nothing while a number is typed, and answers each box when it is left", async () => {
      checkCertificate.mockResolvedValue({
        far: "stammer",
        farfar: "annan_foralder",
      });
      open();
      write("far-genbanksnr", "g1274-2411");
      write("farfar-genbanksnr", "G1274-2001");
      expect(checkCertificate).not.toHaveBeenCalled();
      await leave("farfar-genbanksnr");
      expect(checkCertificate).toHaveBeenCalledWith(
        "G9001",
        { far: "g1274-2411", farfar: "G1274-2001" },
        "prod",
      );
      expect(screen.getByText("Stämmer med Stamboken.")).toBeVisible();
      expect(
        screen.getByText("Stamboken har en annan far till G1274-2411."),
      ).toBeVisible();
      expect(screen.getByText(HELP)).toBeVisible();
      // nothing is filled in for the member
      expect(box("far-namn")).toHaveValue("");
      // left again unchanged: not asked again
      await leave("far-genbanksnr");
      expect(checkCertificate).toHaveBeenCalledTimes(1);
    });

    it("drops an answer when what it was about is changed", async () => {
      checkCertificate.mockResolvedValue({ far: "finns", farfar: "annan" });
      open();
      write("far-genbanksnr", "G1274-2411");
      write("farfar-genbanksnr", "G1274-2001");
      await leave("farfar-genbanksnr");
      write("far-genbanksnr", "G1274-241");
      expect(screen.queryByText("Finns i Stamboken.")).toBeNull();
      expect(screen.queryByText(/en annan farfar/)).toBeNull();
      expect(screen.queryByText(HELP)).toBeNull();
    });

    it("names the rabbit itself for its own grandparent, and drops it with the rabbit's number", async () => {
      checkCertificate.mockResolvedValue({ mormor: "annan" });
      open();
      write("genbanksnr", "G1274-2601");
      write("mormor-genbanksnr", "G1274-2001");
      await leave("mormor-genbanksnr");
      expect(
        screen.getByText("Stamboken har en annan mormor till G1274-2601."),
      ).toBeVisible();
      write("genbanksnr", "G1274-2602");
      expect(screen.queryByText(/en annan mormor/)).toBeNull();
    });

    it("says a number was not found, and the photo is sent all the same", async () => {
      checkCertificate.mockResolvedValue({ mor: "saknas" });
      uploadIntyg.mockResolvedValueOnce({ ok: true, itemId: 1 });
      open();
      write("mor-genbanksnr", "G1274-9999");
      await leave("mor-genbanksnr");
      expect(
        screen.getByText("Hittades inte. Kontrollera numret."),
      ).toBeVisible();
      // the answer belongs to the number's box, not to the name after it
      expect(
        document.querySelector('[name="mor-genbanksnr"]'),
      ).toHaveAccessibleDescription("Hittades inte. Kontrollera numret.");
      fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
      await waitFor(() => expect(uploadIntyg).toHaveBeenCalled());
    });

    it("says nothing when Stamboken cannot be asked, and asks again at the next field left", async () => {
      checkCertificate.mockResolvedValueOnce(null);
      checkCertificate.mockResolvedValueOnce({ mor: "hane" });
      open();
      write("mor-genbanksnr", "G1274-2001");
      await leave("mor-genbanksnr");
      expect(screen.queryByText(HELP)).toBeNull();
      await leave("mor-namn");
      expect(
        screen.getByText("G1274-2001 är en hane i Stamboken."),
      ).toBeVisible();
    });

    it("asks when the herd is chosen after the parents were written", async () => {
      checkCertificate.mockResolvedValue({ mor: "saknas" });
      open(["G9001", "M9001"]);
      write("mor-genbanksnr", "G1274-9999");
      await leave("mor-genbanksnr");
      expect(checkCertificate).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.change(screen.getByLabelText("Besättning"), {
          target: { value: "G9001" },
        });
      });
      expect(
        screen.getByText("Hittades inte. Kontrollera numret."),
      ).toBeVisible();
    });

    it("says another genebank's number is not checked, and asks for no action", async () => {
      checkCertificate.mockResolvedValue({ mor: "annan_genbank" });
      open();
      write("mor-genbanksnr", "M9001-2001");
      await leave("mor-genbanksnr");
      expect(
        screen.getByText(
          "M9001-2001 hör till en annan genbank och kontrolleras inte här.",
        ),
      ).toBeVisible();
      expect(screen.queryByText(HELP)).toBeNull();
    });

    it("asks nothing before a parent is written, or before a herd is chosen", async () => {
      open(["G9001", "M9001"]);
      write("far-genbanksnr", "G1274-2411");
      await leave("far-genbanksnr");
      write("far-genbanksnr", "");
      fireEvent.change(screen.getByLabelText("Besättning"), {
        target: { value: "G9001" },
      });
      write("genbanksnr", "G1274-2601");
      await leave("genbanksnr");
      expect(checkCertificate).not.toHaveBeenCalled();
    });
  });
});

describe("UploadForm, leaving with something not sent (#802)", () => {
  // true when the browser is asked to warn
  const leaving = () =>
    !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

  it("warns once something is chosen or written, and not after it is sent", async () => {
    uploadIntyg.mockResolvedValueOnce({ ok: true, itemId: 1 });
    render(<UploadForm herds={["G9001"]} />);
    expect(leaving()).toBe(false);
    fireEvent.change(screen.getByLabelText("Meddelande (valfritt)"), {
      target: { value: "Hej" },
    });
    expect(leaving()).toBe(true);
    pick();
    expect(leaving()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(leaving()).toBe(false);
  });
});
