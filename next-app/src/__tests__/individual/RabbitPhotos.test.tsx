import "@testing-library/jest-dom/vitest";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import "@/i18n";
import { ModeProvider } from "@/lib/mode-context";
import { RabbitPhotos } from "@/components/individual/RabbitPhotos";
import { preparePhoto } from "@/components/individual/preparePhoto";
import type { Photo, Photos } from "@/components/individual/photo-actions";

const actions = vi.hoisted(() => ({
  listPhotos: vi.fn(),
  addPhoto: vi.fn(),
  changePhoto: vi.fn(),
  removePhoto: vi.fn(),
  refreshRabbitPage: vi.fn(async () => {}),
}));
vi.mock("@/components/individual/photo-actions", () => actions);
// the real one, so that a test can hold it up
vi.mock("@/components/individual/preparePhoto", async (original) => {
  const real =
    await original<typeof import("@/components/individual/preparePhoto")>();
  return { ...real, preparePhoto: vi.fn(real.preparePhoto) };
});
// react-easy-crop needs a layout: the dialog is stood in for, with the address it was given
vi.mock("@/components/individual/CropDialog", () => ({
  CropDialog: ({
    imageUrl,
    onConfirm,
  }: {
    imageUrl: string;
    onConfirm: (blob: Blob) => void;
  }) => (
    <div data-testid="crop" data-url={imageUrl}>
      <button type="button" onClick={() => onConfirm(new Blob(["cut"]))}>
        Använd
      </button>
    </div>
  ),
}));

const APPROVED =
  "Föreningen får använda bilderna, till exempel på hemsidan, i Koharen, i kalendern och i sociala medier. Jag har tagit bilderna själv eller har fotografens tillåtelse, och de som syns på dem har sagt ja.";

const photo = (id: string, fields: Partial<Photo> = {}): Photo => ({
  id,
  first: false,
  allowed: false,
  photographer: null,
  large: false,
  may_tick: true,
  may_untick: true,
  in_ad_from_start: false,
  ...fields,
});
const theirs = { may_tick: false, may_untick: false };

function serve(data: Partial<Photos> = {}) {
  actions.listPhotos.mockResolvedValue({
    ok: true,
    data: { individual_id: 7, photos: [], may_edit: true, max: 8, ...data },
  });
}
const eight = (n: number) =>
  Array.from({ length: n }, (_, i) => photo(`p${i + 1}`, { first: i === 0 }));

type Props = React.ComponentProps<typeof RabbitPhotos>;
function show(props: Partial<Props> = {}, mode: "prod" | "demo" = "prod") {
  return render(
    <ModeProvider mode={mode}>
      <RabbitPhotos number="G1-2401" individualId={7} mayEdit {...props} />
    </ModeProvider>,
  );
}
async function loaded() {
  // the list arrives inside act, so that its last render is done before the test goes on
  await act(async () => {});
  expect(actions.listPhotos).toHaveBeenCalled();
  expect(screen.queryByText("Hämtar bilderna…")).toBeNull();
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const no = (name: string | RegExp) =>
  expect(screen.queryByRole("button", { name })).toBeNull();
const file = (name: string) => new File(["x"], name, { type: "image/jpeg" });
function choose(...names: string[]) {
  fireEvent.change(screen.getByTestId("photo-files"), {
    target: { files: names.map(file) },
  });
}
const sent = (call: number) => actions.addPhoto.mock.calls[call][1] as FormData;

const toBlob = vi.fn();
const drawn: [number, number][] = [];
beforeEach(() => {
  let urls = 0;
  URL.createObjectURL = vi.fn(() => `blob:${++urls}`);
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ width: 6000, height: 3000, close: vi.fn() })),
  );
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    drawn.push([this.width, this.height]);
    return { drawImage: vi.fn() };
  } as never;
  drawn.length = 0;
  // 600 kB at any quality: above the 500 kB limit of an unticked photo
  toBlob.mockImplementation((done: BlobCallback) =>
    done(new Blob([new Uint8Array(600 * 1024)], { type: "image/jpeg" })),
  );
  HTMLCanvasElement.prototype.toBlob = toBlob;
  actions.addPhoto.mockResolvedValue({ ok: true, data: photo("new") });
  actions.changePhoto.mockResolvedValue({ ok: true, data: photo("p1") });
  actions.removePhoto.mockResolvedValue({ ok: true, data: undefined });
  serve();
});
const { signedIn } = vi.hoisted(() => ({
  signedIn: { value: null as { listings?: "prod" } | null },
}));
vi.mock("@/lib/user-context", () => ({
  useOptionalUser: () => signedIn.value,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("RabbitPhotos: adding", () => {
  it("keeps no place in the demo, where nothing can be added", async () => {
    actions.listPhotos.mockReturnValue(new Promise(() => {}));
    show({}, "demo");
    expect(screen.queryByText("Lägg till bilder")).toBeNull();
  });

  it("keeps the add button's place, unusable, while the list is fetched", async () => {
    actions.listPhotos.mockReturnValue(new Promise(() => {}));
    show();
    expect(screen.getByText("Hämtar bilderna…")).toBeVisible();
    expect(screen.getByText("Lägg till bilder")).not.toBeVisible();
    no("Lägg till bilder");
  });

  it("refuses the list of another rabbit that got the number meanwhile", async () => {
    serve({ photos: eight(2) });
    const view = show({ version: "1" });
    await loaded();
    expect(button("Lägg till bilder")).toBeVisible();
    serve({ individual_id: 9, photos: [photo("other", { first: true })] });
    view.rerender(
      <ModeProvider mode="prod">
        <RabbitPhotos number="G1-2401" individualId={7} mayEdit version="2" />
      </ModeProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Numret hör nu till en annan kanin. Ladda om sidan.",
    );
    no(/bild/i);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("deletes the offline queue from before #703, photos and all", async () => {
    const deleteDatabase = vi.fn();
    vi.stubGlobal("indexedDB", { deleteDatabase });
    show();
    await loaded();
    expect(deleteDatabase.mock.calls).toEqual([
      ["herdbook-uploads"],
      ["herdbook-photo-queue"],
    ]);
  });

  it("the box is unticked and shows the approved text word for word", async () => {
    show();
    await loaded();
    choose("a.jpg");
    const box = screen.getByRole("checkbox") as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(box.closest("label")!.textContent).toBe(APPROVED);
  });

  it("ten chosen with three free places uploads three and names the rest", async () => {
    serve({ photos: eight(5) });
    show();
    await loaded();
    choose(...Array.from({ length: 10 }, (_, i) => `k${i + 1}.jpg`));
    expect(
      screen.getByText(
        "Det fanns plats för 3. Dessa kom inte med: k4.jpg, k5.jpg, k6.jpg, k7.jpg, k8.jpg, k9.jpg, k10.jpg.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(button("Ladda upp"));
    expect(await screen.findByText("3 bilder är uppladdade.")).toBeVisible();
    expect(actions.addPhoto).toHaveBeenCalledTimes(3);
    expect(actions.refreshRabbitPage).toHaveBeenCalledTimes(1);
  });

  it("a failed photo stays with its reason and is sent again with the same id", async () => {
    // one answer lost, one file refused, one that arrives
    actions.addPhoto
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({
        ok: false,
        status: 422,
        detail: "Bilden går inte att läsa.",
      })
      .mockResolvedValueOnce({ ok: true, data: photo("new") });
    show();
    await loaded();
    choose("a.jpg", "trasig.jpg", "c.jpg");
    fireEvent.click(button("Ladda upp"));
    await waitFor(() => expect(actions.addPhoto).toHaveBeenCalledTimes(3));
    const rows = await screen.findAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining(
        "a.jpgDet gick inte att nå Stamboken. Försök igen.",
      ),
      expect.stringContaining("trasig.jpgBilden går inte att läsa."),
    ]);
    fireEvent.click(
      within(rows[0]).getByRole("button", { name: "Försök igen" }),
    );
    await waitFor(() => expect(actions.addPhoto).toHaveBeenCalledTimes(4));
    expect(sent(3).get("id")).toBe(sent(0).get("id"));
    expect(sent(1).get("id")).not.toBe(sent(0).get("id"));
    expect(sent(3).get("individual_id")).toBe("7");
  });

  it("does not show a server error's own text", async () => {
    actions.addPhoto.mockResolvedValue({
      ok: false,
      status: 500,
      detail: "Internal Server Error",
    });
    show();
    await loaded();
    choose("a.jpg");
    fireEvent.click(button("Ladda upp"));
    expect(
      await screen.findByText("Det gick inte att nå Stamboken. Försök igen."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Internal Server Error")).toBeNull();
  });

  it("a ticked photo is sent at 4000 px and quality 0.85, never through the 500 kB loop", async () => {
    show();
    await loaded();
    choose("a.jpg");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.change(screen.getByLabelText("Fotograf (om du vill)"), {
      target: { value: "Kim" },
    });
    fireEvent.click(button("Ladda upp"));
    await waitFor(() => expect(actions.addPhoto).toHaveBeenCalled());
    expect(drawn).toEqual([[4000, 2000]]);
    expect(toBlob.mock.calls.map((c) => c[2])).toEqual([0.85]);
    expect(sent(0).get("allowed")).toBe("true");
    expect(sent(0).get("photographer")).toBe("Kim");
  });

  it("an unticked photo is made small as before", async () => {
    show();
    await loaded();
    choose("a.jpg");
    fireEvent.click(button("Ladda upp"));
    await waitFor(() => expect(actions.addPhoto).toHaveBeenCalled());
    expect(drawn).toEqual([[1600, 800]]);
    expect(toBlob.mock.calls.length).toBeGreaterThan(3);
    expect(sent(0).get("allowed")).toBe("false");
  });

  it("sends a file the browser cannot read as it is", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => Promise.reject(new Error("heic"))),
    );
    show();
    await loaded();
    choose("IMG_1.heic");
    fireEvent.click(button("Ladda upp"));
    await waitFor(() => expect(actions.addPhoto).toHaveBeenCalled());
    expect((sent(0).get("file") as File).name).toBe("IMG_1.heic");
    expect((sent(0).get("file") as File).size).toBe(1);
  });

  it("leaving with photos not uploaded asks first", async () => {
    show();
    await loaded();
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    choose("a.jpg");
    expect(leave()).toBe(true);
    fireEvent.click(button("Avbryt"));
    expect(
      screen.getByText(
        "Några bilder är inte uppladdade. Stänger du nu tas de inte med.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(button("Gå tillbaka"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(button("Stäng ändå"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(leave()).toBe(false);
    expect(actions.addPhoto).not.toHaveBeenCalled();
  });
});

const certificate = { src: "/api/intyg-bild", pdf: "/api/intyg.pdf" };

describe("RabbitPhotos: the certificate", () => {
  it("the certificate is last, is not counted and has no box and no remove button", async () => {
    serve({ photos: eight(2) });
    show({ certificate });
    await loaded();
    expect(screen.getByRole("heading", { name: "Bilder (2)" })).toBeVisible();
    const small = screen.getAllByRole("button", {
      name: /^(Visa bild \d(, Profilbild)?|Visa intyget)$/,
    });
    expect(small.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Visa bild 1, Profilbild",
      "Visa bild 2",
      "Visa intyget",
    ]);
    expect(small[2]).toHaveTextContent("Intyg");
    fireEvent.click(small[2]);
    fireEvent.click(button(/^Förstora bilden/));
    const viewer = screen.getByRole("dialog", { name: "Intyg" });
    expect(viewer).toHaveTextContent(
      "Intyget syns bara för ägaren, uppfödaren och genbanksansvarig.",
    );
    expect(
      within(viewer).getByRole("link", { name: /Öppna som PDF/ }),
    ).toHaveAttribute("href", certificate.pdf);
    expect(within(viewer).queryByRole("checkbox")).toBeNull();
    no("Ta bort bilden");
    no("Gör till profilbild");
  });

  it("shows it at reading size when asked (#676)", async () => {
    const ref = React.createRef<React.ComponentRef<typeof RabbitPhotos>>();
    show({ certificate: { src: "/api/papper" }, ref: ref as never });
    await loaded();
    act(() => ref.current!.showCertificate());
    const viewer = screen.getByRole("dialog", { name: "Intyg" });
    const sheet = within(viewer).getByRole("img");
    const before = sheet.className;
    fireEvent.click(button("Förstora"));
    expect(sheet.className).not.toBe(before);
    expect(
      within(viewer).queryByRole("link", { name: /Öppna som PDF/ }),
    ).toBeNull();
  });

  it("without a certificate prop there is none", async () => {
    serve({ photos: eight(1) });
    show();
    await loaded();
    expect(screen.queryByText("Intyg")).toBeNull();
    no("Visa intyget");
  });

  it("Visa intyget opens the viewer at the certificate", async () => {
    const ref = React.createRef<React.ComponentRef<typeof RabbitPhotos>>();
    serve({ photos: eight(2) });
    show({ certificate, ref: ref as never });
    await loaded();
    act(() => ref.current!.showCertificate());
    const viewer = screen.getByRole("dialog", { name: "Intyg" });
    expect(within(viewer).getByRole("img")).toHaveAttribute(
      "src",
      certificate.src,
    );
  });

  it("a rabbit with only a certificate shows it large", async () => {
    show({ certificate });
    await loaded();
    expect(screen.getByText("Inga bilder än.")).toBeVisible();
    expect(within(button(/^Förstora bilden/)).getByRole("img")).toHaveAttribute(
      "src",
      certificate.src,
    );
    no("Visa intyget"); // no row of small ones for one picture
  });

  it("leaves a certificate picture that cannot be read off the page, not out of the viewer", async () => {
    const ref = React.createRef<React.ComponentRef<typeof RabbitPhotos>>();
    show({ certificate: { src: "/api/papper" }, ref });
    await loaded();
    fireEvent.error(within(button(/^Förstora bilden/)).getByRole("img"));
    expect(screen.queryByRole("img")).toBeNull();
    no(/^Förstora bilden/);
    act(() => ref.current!.showCertificate());
    const viewer = screen.getByRole("dialog", { name: "Intyg" });
    expect(viewer).toHaveTextContent("Bilden av intyget gick inte att visa.");
    fireEvent.click(
      within(viewer).getByRole("button", { name: "Försök igen" }),
    );
    expect(within(viewer).getByRole("img")).toHaveAttribute(
      "src",
      "/api/papper",
    );
    fireEvent.error(within(viewer).getByRole("img"));
    expect(screen.getByRole("dialog", { name: "Intyg" })).toHaveTextContent(
      "Bilden av intyget gick inte att visa.",
    );
  });

  it("shows the certificate and its viewer before the list has arrived", async () => {
    actions.listPhotos.mockReturnValue(new Promise(() => {}));
    const ref = React.createRef<React.ComponentRef<typeof RabbitPhotos>>();
    show({ certificate, ref });
    expect(screen.getByRole("heading", { name: "Bilder" })).toBeVisible();
    expect(screen.getByText("Hämtar bilderna…")).toBeInTheDocument();
    button("Förstora bilden: Intyget för G1-2401");
    no("Lägg till bilder");
    act(() => ref.current!.showCertificate());
    expect(screen.getByRole("dialog", { name: "Intyg" })).toBeVisible();
  });

  it("keeps the place of the photos while they are fetched", async () => {
    actions.listPhotos.mockReturnValue(new Promise(() => {}));
    show({ hasPhoto: true, certificate });
    expect(screen.getByText("Hämtar bilderna…")).toBeInTheDocument();
    no(/^Förstora bilden/); // the certificate does not take the photo's place for a moment
    button("Visa intyget");
  });
});

describe("RabbitPhotos: the page moves on", () => {
  it("reads the list again when the rabbit changes, keeping what is open", async () => {
    serve({ photos: eight(2) });
    const view = show({ version: "G1|1" });
    await loaded();
    fireEvent.click(button(/^Förstora bilden/));
    serve({ photos: eight(2), may_edit: false });
    view.rerender(
      <ModeProvider mode="prod">
        <RabbitPhotos
          number="G1-2401"
          individualId={7}
          mayEdit
          version="G2|2"
        />
      </ModeProvider>,
    );
    await waitFor(() => expect(actions.listPhotos).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("dialog")).toBeVisible();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    no("Lägg till bilder");
  });

  it("keeps the chosen photos when the rabbit changes", async () => {
    const view = show({ version: "a" });
    await loaded();
    choose("a.jpg");
    view.rerender(
      <ModeProvider mode="prod">
        <RabbitPhotos number="G1-2401" individualId={7} mayEdit version="b" />
      </ModeProvider>,
    );
    await waitFor(() => expect(actions.listPhotos).toHaveBeenCalledTimes(2));
    expect(screen.getByText("a.jpg")).toBeInTheDocument();
  });

  it("cannot be left while a change is being saved", async () => {
    serve({ photos: eight(2) });
    let answer: (value: unknown) => void = () => {};
    actions.changePhoto.mockReturnValue(new Promise((r) => (answer = r)));
    show();
    await loaded();
    fireEvent.click(button(/^Förstora bilden/));
    fireEvent.click(screen.getByRole("checkbox"));
    const viewer = screen.getByRole("dialog");
    expect(within(viewer).getByText("Sparar…")).toBeInTheDocument();
    for (const name of ["Förra", "Nästa", "Stäng"])
      expect(button(name)).toBeDisabled();
    fireEvent.keyDown(viewer, { key: "ArrowRight" });
    fireEvent.keyDown(viewer, { key: "Escape" });
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    // past the fade: a closing dialog is still there for a moment
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Bild 1 av 2");
    await act(async () =>
      answer({ ok: false, status: 403, detail: "Du har inte behörighet." }),
    );
    expect(within(viewer).getByRole("alert")).toHaveTextContent("behörighet");
    expect(button("Nästa")).toBeEnabled();
  });

  it("has Förra and Nästa directly under the picture, the same buttons for every photo", async () => {
    serve({ photos: eight(2) });
    show();
    await loaded();
    fireEvent.click(button(/^Förstora bilden/));
    const viewer = screen.getByRole("dialog");
    const next = button("Nästa");
    expect(
      within(viewer).getByRole("img").parentElement!.nextElementSibling,
    ).toBe(next.parentElement);
    fireEvent.click(next);
    expect(button("Nästa")).toBe(next);
  });

  it("shows what was saved also when the list cannot be read again", async () => {
    serve({ photos: eight(1) });
    actions.changePhoto.mockResolvedValue({
      ok: true,
      data: photo("p1", { first: true, allowed: true }),
    });
    show();
    await loaded();
    fireEvent.click(button(/^Förstora bilden/));
    actions.listPhotos.mockRejectedValue(new TypeError("offline"));
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked());
  });

  it("sends a typed photographer with the tick, and clears it after an untick", async () => {
    serve({ photos: eight(1) });
    actions.changePhoto.mockResolvedValueOnce({
      ok: true,
      data: photo("p1", {
        first: true,
        allowed: true,
        photographer: "Kim",
      }),
    });
    show();
    await loaded();
    fireEvent.click(button(/^Förstora bilden/));
    const field = () =>
      screen.getByLabelText("Fotograf (om du vill)") as HTMLInputElement;
    fireEvent.change(field(), { target: { value: " Kim " } });
    serve({
      photos: [
        photo("p1", { first: true, allowed: true, photographer: "Kim" }),
      ],
    });
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked());
    expect(actions.changePhoto).toHaveBeenLastCalledWith(
      "p1",
      { allowed: true, photographer: "Kim" },
      "prod",
    );
    serve({ photos: eight(1) });
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(field().value).toBe(""));
  });

  it("goes to the message when the button under the large photo is gone", async () => {
    serve({ photos: eight(2) });
    let answer: (value: unknown) => void = () => {};
    actions.changePhoto.mockReturnValue(new Promise((r) => (answer = r)));
    show();
    await loaded();
    fireEvent.click(button("Visa bild 2"));
    fireEvent.click(button("Gör till profilbild"));
    expect(button("Sparar…")).toBeDisabled();
    serve({ photos: [photo("p2", { first: true }), photo("p1")] });
    await act(async () => answer({ ok: true, data: undefined }));
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent(
        "Bilden är nu kaninens profilbild.",
      ),
    );
  });
});

describe("RabbitPhotos: uploading and leaving", () => {
  const refused = { ok: false, status: 422, detail: "Går inte att läsa." };

  it("cannot be closed while a retried photo is being sent", async () => {
    let answer: (value: unknown) => void = () => {};
    actions.addPhoto
      .mockResolvedValueOnce({ ...refused, status: 500 })
      .mockReturnValueOnce(new Promise((r) => (answer = r)));
    show();
    await loaded();
    choose("a.jpg");
    fireEvent.click(button("Ladda upp"));
    await screen.findByRole("button", { name: "Försök igen" });
    fireEvent.click(button("Stäng"));
    button("Stäng ändå");
    fireEvent.click(button("Försök igen"));
    no("Stäng ändå");
    expect(button("Stäng")).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeVisible();
    await act(async () => answer({ ok: true, data: photo("new") }));
    expect(await screen.findByText("1 bild är uppladdad.")).toBeVisible();
    expect(actions.refreshRabbitPage).toHaveBeenCalledTimes(1);
  });

  it("takes Back twice as Escape twice", async () => {
    // the dialog of the test before counts its own Back down one turn after it has landed (useBackStep)
    await new Promise((resolve) => setTimeout(resolve));
    show();
    await loaded();
    choose("a.jpg");
    const back = () =>
      act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    back();
    button("Stäng ändå");
    back();
    no("Stäng ändå");
    button("Ladda upp");
  });

  it("stops when signed out, and keeps the rest", async () => {
    actions.addPhoto.mockResolvedValue({
      ok: false,
      status: 401,
      detail: "Session expired",
    });
    show();
    await loaded();
    choose("a.jpg", "b.jpg");
    fireEvent.click(button("Ladda upp"));
    await waitFor(() =>
      expect(
        screen.getAllByText(
          "Du har loggats ut. Logga in i en ny flik och försök sedan igen här.",
        ),
      ).toHaveLength(2),
    );
    expect(actions.addPhoto).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole("button", { name: "Försök igen" })).toHaveLength(
      2,
    );
  });

  it("says signed out, not no network, when the middleware turns the call away", async () => {
    actions.addPhoto.mockRejectedValue(
      new Error("An unexpected response was received from the server."),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ type: "opaqueredirect" })),
    );
    show();
    await loaded();
    choose("a.jpg");
    fireEvent.click(button("Ladda upp"));
    expect(await screen.findByText(/^Du har loggats ut\./)).toBeVisible();
  });

  it("keeps the previews alive under StrictMode, the cropped one too", async () => {
    const revoked: string[] = [];
    URL.revokeObjectURL = vi.fn((url: string) => void revoked.push(url));
    render(
      <React.StrictMode>
        <ModeProvider mode="prod">
          <RabbitPhotos number="G1-2401" individualId={7} mayEdit />
        </ModeProvider>
      </React.StrictMode>,
    );
    await loaded();
    choose("a.jpg");
    const alive = () => {
      const src = screen
        .getByRole("dialog")
        .querySelector("li img")!
        .getAttribute("src")!;
      expect(src).toMatch(/^blob:/);
      expect(revoked).not.toContain(src);
    };
    alive();
    fireEvent.click(button("Beskär bilden"));
    const cropper = screen.getByTestId("crop");
    expect(revoked).not.toContain(cropper.getAttribute("data-url"));
    fireEvent.click(within(cropper).getByText("Använd"));
    alive();
  });
});

describe("RabbitPhotos: the viewer and who may do what", () => {
  const open = async (name: string | RegExp = /^Förstora bilden/) => {
    const opener = await screen.findByRole("button", { name });
    opener.focus();
    fireEvent.click(opener);
    return opener;
  };

  it("someone who may not edit sees the photos and no buttons", async () => {
    serve({
      photos: [
        photo("p1", { first: true, ...theirs, photographer: "Kim" }),
        photo("p2", theirs),
      ],
      may_edit: false,
    });
    show();
    await loaded();
    no("Lägg till bilder");
    await open();
    expect(screen.getByRole("dialog")).toHaveTextContent("Foto: Kim");
    expect(screen.queryByRole("checkbox")).toBeNull();
    for (const name of [
      "Gör till profilbild",
      "Ta bort bilden",
      "Ta bort krysset",
      "Spara fotografen",
    ])
      no(name);
  });

  it("the seller of a sold rabbit can still take the tick back, and remove nothing", async () => {
    serve({
      photos: [
        photo("min", {
          first: true,
          allowed: true,
          may_tick: false,
          may_untick: true,
        }),
      ],
      may_edit: false,
    });
    show();
    await open();
    no("Ta bort bilden");
    fireEvent.click(button("Ta bort krysset"));
    await waitFor(() =>
      expect(actions.changePhoto).toHaveBeenCalledWith(
        "min",
        { allowed: false },
        "prod",
      ),
    );
  });

  it("changes photo with the arrows, keeps focus and gives it back", async () => {
    serve({ photos: eight(3) });
    show();
    const opener = await open();
    const viewer = screen.getByRole("dialog");
    const alt = () => within(viewer).getByRole("img").getAttribute("alt");
    expect(alt()).toBe("Bild 1 av 3 av G1-2401");
    expect(viewer).toContainElement(document.activeElement as HTMLElement);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(alt()).toBe("Bild 2 av 3 av G1-2401");
    fireEvent.keyDown(screen.getByLabelText("Fotograf (om du vill)"), {
      key: "ArrowRight",
    });
    expect(alt()).toBe("Bild 2 av 3 av G1-2401");
    fireEvent.click(button("Förra"));
    fireEvent.click(button("Förra"));
    expect(alt()).toBe("Bild 3 av 3 av G1-2401");
    fireEvent.click(button("Nästa"));
    expect(alt()).toBe("Bild 1 av 3 av G1-2401");
    fireEvent.keyDown(viewer, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it("makes a photo the profile photo from the viewer, and says so", async () => {
    serve({ photos: eight(2) });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Visa bild 2" }));
    await open();
    const viewer = screen.getByRole("dialog");
    fireEvent.click(
      within(viewer).getByRole("button", { name: "Gör till profilbild" }),
    );
    expect(
      await screen.findByText("Bilden är nu kaninens profilbild."),
    ).toBeVisible();
    expect(actions.changePhoto).toHaveBeenCalledWith(
      "p2",
      { first: true },
      "prod",
    );
    await waitFor(() => expect(actions.refreshRabbitPage).toHaveBeenCalled());
  });

  it("the word Profilbild is on the first photo only, also for who may not edit", async () => {
    serve({
      photos: [photo("p1", { first: true, ...theirs }), photo("p2", theirs)],
      may_edit: false,
    });
    show({ certificate });
    await loaded();
    expect(button("Visa bild 1, Profilbild")).toHaveTextContent("Profilbild");
    expect(button("Visa bild 2")).not.toHaveTextContent("Profilbild");
    expect(button("Visa intyget")).not.toHaveTextContent("Profilbild");
    await open();
    const viewer = screen.getByRole("dialog");
    expect(within(viewer).getByText("Profilbild")).toBeVisible();
    fireEvent.click(within(viewer).getByRole("button", { name: "Nästa" }));
    expect(within(viewer).queryByText("Profilbild")).toBeNull();
    fireEvent.click(within(viewer).getByRole("button", { name: "Nästa" }));
    expect(within(viewer).queryByText("Profilbild")).toBeNull(); // the certificate
    no("Gör till profilbild");
  });

  it("the button is under the large photo for another photo, gone for the first and the certificate", async () => {
    serve({ photos: eight(2) });
    show({ certificate });
    await loaded();
    no("Gör till profilbild");
    fireEvent.click(button("Visa intyget"));
    no("Gör till profilbild");
    fireEvent.click(button("Visa bild 2"));
    actions.changePhoto.mockResolvedValueOnce({
      ok: false,
      status: 403,
      detail: "Du har inte behörighet.",
    });
    fireEvent.click(button("Gör till profilbild"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Du har inte behörighet.",
    );
    serve({ photos: [photo("p2", { first: true }), photo("p1")] });
    fireEvent.click(button("Gör till profilbild"));
    expect(
      await screen.findByText("Bilden är nu kaninens profilbild."),
    ).toBeVisible();
    expect(actions.changePhoto).toHaveBeenLastCalledWith(
      "p2",
      { first: true },
      "prod",
    );
    // the row and the large one changed at once
    expect(button("Visa bild 1, Profilbild")).toHaveTextContent("Profilbild");
    no("Gör till profilbild");
  });

  it("has no button under the large photo without may_edit", async () => {
    serve({
      photos: [photo("p1", { first: true, ...theirs }), photo("p2", theirs)],
      may_edit: false,
    });
    show();
    await loaded();
    fireEvent.click(button("Visa bild 2"));
    no("Gör till profilbild");
  });

  it("has neither word nor button with a single photo", async () => {
    serve({ photos: eight(1) });
    show({ certificate });
    await loaded();
    expect(screen.queryByText("Profilbild")).toBeNull();
    await open();
    expect(screen.queryByText("Profilbild")).toBeNull();
    no("Gör till profilbild");
  });

  it("leaves the arrows to the enlarged certificate, which scrolls", async () => {
    serve({ photos: eight(1) });
    show({ certificate });
    fireEvent.click(
      await screen.findByRole("button", { name: "Visa intyget" }),
    );
    await open();
    fireEvent.click(button("Förstora"));
    const viewer = screen.getByRole("dialog");
    fireEvent.keyDown(within(viewer).getByRole("img").parentElement!, {
      key: "ArrowRight",
    });
    expect(viewer).toHaveAccessibleName("Intyg");
  });

  it("asks before it removes, and shows a refusal at the photo", async () => {
    serve({ photos: eight(1) });
    actions.removePhoto.mockResolvedValueOnce({
      ok: false,
      status: 403,
      detail: "Du har inte behörighet att ändra bilderna för den här kaninen.",
    });
    show();
    await open();
    fireEvent.click(button("Ta bort bilden"));
    expect(
      screen.getByText("Ta bort bilden? Det går inte att ångra."),
    ).toBeVisible();
    expect(actions.removePhoto).not.toHaveBeenCalled();
    fireEvent.click(button("Ja, ta bort bilden"));
    expect(
      await within(screen.getByRole("dialog")).findByRole("alert"),
    ).toHaveTextContent("Du har inte behörighet");
    fireEvent.click(button("Ja, ta bort bilden"));
    expect(await screen.findByText("Bilden är borttagen.")).toBeVisible();
    expect(actions.removePhoto).toHaveBeenLastCalledWith("p1", "prod");
  });

  it("the box is hidden for someone else's photo", async () => {
    serve({ photos: [photo("p1", { first: true, may_tick: false })] });
    show();
    await open();
    expect(screen.queryByRole("checkbox")).toBeNull();
    no("Ta bort krysset");
    button("Ta bort bilden");
  });

  it("ticks a photo, with the whole text in front", async () => {
    serve({ photos: eight(1) });
    show();
    await open();
    const box = screen.getByRole("checkbox") as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(box.closest("label")!.textContent).toBe(APPROVED);
    fireEvent.click(box);
    await waitFor(() =>
      expect(actions.changePhoto).toHaveBeenCalledWith(
        "p1",
        { allowed: true },
        "prod",
      ),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Du kan ta bort krysset senare. Då använder vi inte bilden igen, men det som redan är tryckt finns kvar.",
    );
  });

  it.each([
    ["a paper certificate", { src: "/api/kopia.jpg" }],
    ["a digital one", { src: "/api/bild", pdf: "/api/intyg.pdf" }],
  ])("offers neither removal nor profile for %s", async (_, certificate) => {
    serve({ photos: eight(2) });
    show({ certificate });
    await loaded();
    fireEvent.click(button("Visa intyget"));
    fireEvent.click(button(/^Förstora bilden/));
    const viewer = within(screen.getByRole("dialog"));
    expect(viewer.getByRole("heading", { name: "Intyg" })).toBeVisible();
    for (const name of ["Ta bort bilden", "Gör till profilbild"])
      expect(viewer.queryByRole("button", { name })).toBeNull();
  });

  it("says in the upload dialog whose the photos are, above the tick", async () => {
    show();
    await loaded();
    choose("a.jpg");
    const text = screen.getByText(
      "Bilderna hör till kaninen. Säljer du den till en annan besättning i föreningen tar den nya ägaren över bilderna.",
    );
    expect(
      text.compareDocumentPosition(screen.getByRole("checkbox")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("reads the pictures and offers nothing in the demo", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_TEST_URL", "/api-test");
    serve({
      photos: [photo("p1", { first: true, ...theirs })],
      may_edit: false,
    });
    show({}, "demo");
    await loaded();
    expect(screen.getByRole("img")).toHaveAttribute(
      "src",
      "/api-test/v2/foton/p1/stor",
    );
    no("Lägg till bilder");
  });

  it("has no more places at eight", async () => {
    serve({ photos: eight(8) });
    show();
    await loaded();
    no("Lägg till bilder");
    expect(
      screen.getByText(
        "Kaninen har åtta bilder. Ta bort en om du vill lägga till en ny.",
      ),
    ).toBeVisible();
  });

  it("says that the photos could not be read, and reads them again", async () => {
    serve({ photos: eight(1) });
    actions.listPhotos.mockRejectedValueOnce(new TypeError("offline"));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Försök igen" }));
    expect(await screen.findByRole("img")).toBeVisible();
  });
});

describe("RabbitPhotos: a silent network", () => {
  const silent = () => new Promise<never>(() => {});
  const noAnswer =
    "Det kommer inget svar från Stamboken. Stäng och ladda om sidan.";
  const after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("frees the viewer when the change is answered, not when the list is read again", async () => {
    serve({ photos: eight(2) });
    actions.changePhoto.mockResolvedValue({
      ok: true,
      data: photo("p1", { first: true, allowed: true }),
    });
    show();
    await loaded();
    fireEvent.click(button(/^Förstora bilden/));
    actions.listPhotos.mockImplementation(silent);
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(button("Stäng")).toBeEnabled());
    expect(button("Nästa")).toBeEnabled();
    expect(screen.getByRole("checkbox")).toBeChecked();
  });

  it("frees Gör till profilbild when the change is answered", async () => {
    serve({ photos: eight(3) });
    actions.changePhoto.mockResolvedValue({
      ok: true,
      data: photo("p2", { first: true }),
    });
    show();
    await loaded();
    fireEvent.click(button("Visa bild 2"));
    actions.listPhotos.mockImplementation(silent);
    fireEvent.click(button("Gör till profilbild"));
    await screen.findByText("Bilden är nu kaninens profilbild.");
    fireEvent.click(button("Visa bild 2"));
    await waitFor(() => expect(button("Gör till profilbild")).toBeEnabled());
  });

  it("a late answer to a change given up on does not free the next one", async () => {
    let answer: (value: unknown) => void = () => {};
    serve({ photos: eight(2) });
    actions.changePhoto
      .mockReturnValueOnce(new Promise((r) => (answer = r)))
      .mockImplementation(silent);
    show();
    await loaded();
    fireEvent.click(button(/^Förstora bilden/));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByRole("checkbox"));
    await after(21_000);
    fireEvent.click(button("Stäng"));
    await after(1_000);
    fireEvent.click(button(/^Förstora bilden/));
    fireEvent.click(screen.getByRole("checkbox"));
    await act(async () =>
      answer({ ok: true, data: photo("p1", { first: true, allowed: true }) }),
    );
    await after(1_000);
    expect(button("Stäng")).toBeDisabled();
  });

  it("takes a removed photo out although the list cannot be read", async () => {
    serve({ photos: eight(2) });
    show();
    await loaded();
    fireEvent.click(button(/^Förstora bilden/));
    actions.listPhotos.mockRejectedValue(new TypeError("offline"));
    fireEvent.click(button("Ta bort bilden"));
    fireEvent.click(button("Ja, ta bort bilden"));
    expect(await screen.findByText("Bilden är borttagen.")).toBeVisible();
    expect(
      await screen.findByRole("heading", { name: "Bilder (1)" }),
    ).toBeVisible();
  });

  it("lets the viewer be closed after 20 s without an answer", async () => {
    serve({ photos: eight(2) });
    actions.changePhoto.mockImplementation(silent);
    show();
    await loaded();
    fireEvent.click(button(/^Förstora bilden/));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByRole("checkbox"));
    await after(19_000);
    expect(button("Stäng")).toBeDisabled();
    expect(screen.queryByText(noAnswer)).toBeNull();
    await after(2_000);
    expect(screen.getByText(noAnswer)).toBeInTheDocument();
    fireEvent.click(button("Stäng"));
    await after(1_000);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(button(/^Förstora bilden/));
    expect(button("Stäng")).toBeEnabled();
    expect(screen.queryByText(noAnswer)).toBeNull();
  });

  const pageNoAnswer = "Det kommer inget svar från Stamboken. Ladda om sidan.";
  const slowUpload =
    "Det tar lång tid. Bilden kan fortfarande komma fram. Vänta, eller stäng och ladda om sidan innan du lägger till den igen.";
  const onTheWay =
    "Bilden som laddas upp nu kan ändå komma med. De som är kvar tas inte med om du stänger.";
  /** Chooses the files and sends them; answers each upload by hand. */
  async function upload(...names: string[]) {
    const answers: ((value: unknown) => void)[] = [];
    actions.addPhoto.mockImplementation(
      () => new Promise((r) => answers.push(r)),
    );
    show();
    await loaded();
    choose(...names);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(button("Ladda upp"));
    await after(100);
    return (at: number, value: unknown) =>
      act(async () => {
        answers[at](value);
      });
  }
  const arrived = { ok: true, data: photo("new") };

  it("gives an upload 3 minutes from when it is sent, not while it is shrunk", async () => {
    let shrunk: (blob: Blob) => void = () => {};
    vi.mocked(preparePhoto).mockReturnValueOnce(
      new Promise((r) => (shrunk = r)),
    );
    await upload("a.jpg");
    await after(50_000);
    expect(button("Stäng")).toBeDisabled();
    await act(async () => shrunk(new Blob(["s"])));
    await after(179_000);
    expect(button("Stäng")).toBeDisabled();
    expect(screen.queryByText(slowUpload)).toBeNull();
    await after(2_000);
    expect(button("Stäng")).toBeEnabled();
    expect(screen.getByText(slowUpload)).toBeInTheDocument();
  });

  it("does not promise that the photo on its way is left out, and sends no more", async () => {
    const answer = await upload("a.jpg", "b.jpg");
    await after(181_000);
    fireEvent.click(button("Stäng"));
    expect(screen.getByRole("alert")).toHaveTextContent(onTheWay);
    fireEvent.click(button("Stäng ändå"));
    await after(1_000);
    expect(screen.queryByRole("dialog")).toBeNull();
    const reads = actions.listPhotos.mock.calls.length;
    await answer(0, arrived);
    await after(1_000);
    expect(screen.getByText("1 bild är uppladdad.")).toBeVisible();
    expect(actions.listPhotos.mock.calls.length).toBeGreaterThan(reads);
    expect(actions.addPhoto).toHaveBeenCalledTimes(1);
  });

  it("says why a photo answered after the dialog was closed was refused", async () => {
    const answer = await upload("a.jpg");
    await after(181_000);
    fireEvent.click(button("Stäng"));
    fireEvent.click(button("Stäng ändå"));
    await after(1_000);
    const reads = actions.listPhotos.mock.calls.length;
    await answer(0, {
      ok: false,
      status: 422,
      detail: "Bilden går inte att läsa.",
    });
    await after(1_000);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Bilden går inte att läsa.",
    );
    expect(actions.listPhotos.mock.calls.length).toBeGreaterThan(reads);
  });

  it("promises nothing about files left when there are none", async () => {
    await upload("a.jpg");
    await after(181_000);
    fireEvent.click(button("Stäng"));
    expect(screen.getByRole("alert").textContent).toBe(
      "Bilden som laddas upp nu kan ändå komma med.",
    );
  });

  it.each([0, 401])(
    "names the file that failed (%s) after the dialog was closed",
    async (status) => {
      const answer = await upload("a.jpg");
      await after(181_000);
      fireEvent.click(button("Stäng"));
      fireEvent.click(button("Stäng ändå"));
      await after(1_000);
      await answer(0, { ok: false, status, detail: "" });
      await after(1_000);
      expect(screen.getByRole("alert").textContent).toBe(
        "a.jpg laddades inte upp. Lägg till den igen.",
      );
      no("Försök igen");
    },
  );

  it("gives the shrinking 60 s, then fails the file as an unreadable one", async () => {
    vi.mocked(preparePhoto).mockReturnValueOnce(silent());
    await upload("a.jpg");
    await after(59_000);
    expect(button("Stäng")).toBeDisabled();
    await after(2_000);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Filen kunde inte läsas. Den kan vara skadad.",
    );
    expect(button("Stäng")).toBeEnabled();
    button("Försök igen"); // a slow phone, not a broken file
    expect(actions.addPhoto).not.toHaveBeenCalled();
  });

  it("takes the question away when the next file starts", async () => {
    const answer = await upload("a.jpg", "b.jpg");
    await after(181_000);
    fireEvent.click(button("Stäng"));
    await answer(0, arrived);
    await after(100);
    expect(actions.addPhoto).toHaveBeenCalledTimes(2);
    no("Stäng ändå");
    expect(screen.queryByText(slowUpload)).toBeNull();
    expect(button("Stäng")).toBeDisabled();
  });

  /** Removes or promotes the second photo, gives up on it, and opens the viewer on the first. */
  async function giveUpOn(act_: () => void) {
    serve({ photos: eight(2) });
    show();
    await loaded();
    fireEvent.click(button("Visa bild 2"));
    fireEvent.click(button(/^Förstora bilden/));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    act_();
    await after(21_000);
    fireEvent.click(button("Stäng"));
    await after(1_000);
    fireEvent.click(button("Visa bild 1, Profilbild"));
    fireEvent.click(button(/^Förstora bilden/));
  }

  it.each([
    [
      "a removal",
      "removePhoto",
      () => {
        fireEvent.click(button("Ta bort bilden"));
        fireEvent.click(button("Ja, ta bort bilden"));
      },
    ],
    [
      "Gör till profilbild",
      "changePhoto",
      () =>
        fireEvent.click(
          within(screen.getByRole("dialog")).getByRole("button", {
            name: "Gör till profilbild",
          }),
        ),
    ],
  ] as const)(
    "a late answer to %s leaves another photo open",
    async (_, action, press) => {
      let answer: (value: unknown) => void = () => {};
      actions[action].mockReturnValueOnce(new Promise((r) => (answer = r)));
      await giveUpOn(press);
      await act(async () =>
        answer({ ok: true, data: photo("p2", { first: true }) }),
      );
      await after(1_000);
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    },
  );

  it("keeps the title while the dialog fades after a removal", async () => {
    serve({ photos: eight(2) });
    show();
    await loaded();
    fireEvent.click(button(/^Förstora bilden/));
    actions.listPhotos.mockImplementation(silent);
    fireEvent.click(button("Ta bort bilden"));
    fireEvent.click(button("Ja, ta bort bilden"));
    await screen.findByText("Bilden är borttagen.");
    expect(screen.getByRole("dialog", { hidden: true })).toHaveTextContent(
      "Bild 1 av 2",
    );
  });

  it("frees the page's Gör till profilbild after 20 s, and says why", async () => {
    serve({ photos: eight(2) });
    actions.changePhoto.mockImplementation(silent);
    show();
    await loaded();
    fireEvent.click(button("Visa bild 2"));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(button("Gör till profilbild"));
    await after(19_000);
    expect(button("Sparar…")).toBeDisabled();
    await after(2_000);
    expect(button("Gör till profilbild")).toBeEnabled();
    expect(screen.getByText(pageNoAnswer)).toBeInTheDocument();
  });

  it("gives the question for the page 5 s, then calls it no network", async () => {
    const gone = new AbortController();
    gone.abort();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(gone.signal);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        if (init.signal?.aborted) throw new DOMException("", "TimeoutError");
        return { type: "opaqueredirect" };
      }),
    );
    actions.addPhoto.mockRejectedValue(new TypeError("Failed to fetch"));
    show();
    await loaded();
    choose("a.jpg");
    fireEvent.click(button("Ladda upp"));
    expect(
      await screen.findByText("Det gick inte att nå Stamboken. Försök igen."),
    ).toBeVisible();
    expect(timeout).toHaveBeenCalledWith(5000);
  });
});

describe("RabbitPhotos: round 2", () => {
  it("lets the owner clear the photographer of an unticked photo, and shows a refusal", async () => {
    serve({ photos: [photo("p1", { first: true, photographer: "Kim" })] });
    actions.changePhoto.mockResolvedValue({
      ok: false,
      status: 400,
      detail: "Fotografens namn kan bara anges tillsammans med ditt kryss.",
    });
    show();
    await loaded();
    fireEvent.click(button(/^Förstora bilden/));
    fireEvent.change(screen.getByLabelText("Fotograf (om du vill)"), {
      target: { value: "" },
    });
    fireEvent.click(button("Spara fotografen"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "tillsammans med ditt kryss",
    );
    expect(actions.changePhoto).toHaveBeenCalledWith(
      "p1",
      { photographer: "" },
      "prod",
    );
    // no empty message box beside the refusal
    const region = screen
      .getByRole("dialog")
      .querySelector("[aria-live]") as HTMLElement;
    expect(region.textContent).toBe("");
    expect(region.className).not.toMatch(/ok/);
  });

  it("has Gör till profilbild below the small photos", async () => {
    serve({ photos: eight(2) });
    show();
    await loaded();
    fireEvent.click(button("Visa bild 2"));
    expect(
      button("Visa bild 2").compareDocumentPosition(
        button("Gör till profilbild"),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows no section while loading when nothing is known to come", () => {
    actions.listPhotos.mockReturnValue(new Promise(() => {}));
    show({ mayExpect: false });
    expect(screen.queryByRole("heading", { name: "Bilder" })).toBeNull();
    cleanup();
    show({ mayExpect: true });
    expect(screen.getByRole("heading", { name: "Bilder" })).toBeVisible();
  });
});

describe("RabbitPhotos: last batch before the PR", () => {
  const view = async (
    photos: Photo[] = [photo("p1", { first: true }), photo("p2")],
  ) => {
    serve({ photos });
    show();
    await loaded();
    fireEvent.click(button(/^Förstora bilden/));
  };
  const field = () =>
    screen.getByLabelText("Fotograf (om du vill)") as HTMLInputElement;
  const type = (value: string) => {
    field().focus();
    fireEvent.change(field(), { target: { value } });
  };
  const savedName = () =>
    expect(actions.changePhoto.mock.calls).toEqual([
      ["p1", { photographer: "Kim" }, "prod"],
    ]);

  it.each([
    ["Nästa", () => fireEvent.click(button("Nästa"))],
    ["Förra", () => fireEvent.click(button("Förra"))],
  ])("saves a typed photographer before %s", async (_, move) => {
    await view();
    type("Kim");
    move();
    expect(
      await screen.findByRole("heading", { name: "Bild 2 av 2" }),
    ).toBeVisible();
    savedName();
  });

  it.each([
    ["Stäng", () => fireEvent.click(button("Stäng"))],
    ["Esc", () => fireEvent.keyDown(field(), { key: "Escape" })],
  ])("saves a typed photographer before %s", async (_, close) => {
    await view();
    type("Kim");
    close();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    savedName();
  });

  it("stays on a photographer that was not saved, and moves at the next press", async () => {
    actions.changePhoto.mockResolvedValue({
      ok: false,
      status: 409,
      detail: "Det gick inte.",
    });
    await view();
    type("Kim");
    fireEvent.click(button("Nästa"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Det gick inte.",
    );
    expect(screen.getByRole("heading", { name: "Bild 1 av 2" })).toBeVisible();
    fireEvent.click(button("Nästa"));
    expect(screen.getByRole("heading", { name: "Bild 2 av 2" })).toBeVisible();
    expect(actions.changePhoto).toHaveBeenCalledTimes(1);
  });

  it.each(["Nästa", "Gör till profilbild"])(
    "does not act on a late answer to %s once closed",
    async (name) => {
      let answer: (value: unknown) => void = () => {};
      actions.changePhoto.mockReturnValue(new Promise((r) => (answer = r)));
      await view();
      if (name !== "Nästa") fireEvent.click(button("Nästa"));
      vi.useFakeTimers({ shouldAdvanceTime: true });
      type("Kim");
      fireEvent.click(button(name));
      await act(() => vi.advanceTimersByTimeAsync(21_000));
      fireEvent.click(button("Stäng"));
      await act(async () => answer({ ok: true, data: photo("p1") }));
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      vi.useRealTimers();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(actions.changePhoto).toHaveBeenCalledTimes(1);
    },
  );

  it("sends nothing more while a change is on its way", async () => {
    let answer: (value: unknown) => void = () => {};
    actions.changePhoto
      .mockReturnValueOnce(new Promise((r) => (answer = r)))
      .mockReturnValue(new Promise(() => {}));
    await view([photo("p1", { first: true, allowed: true }), photo("p2")]);
    type("Kim");
    fireEvent.click(screen.getByRole("checkbox"));
    expect(field()).toHaveAttribute("readonly");
    await act(async () =>
      answer({ ok: false, status: 409, detail: "Det gick inte." }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Det gick inte.");
    expect(screen.queryByText("Fotografen är sparad.")).toBeNull();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByRole("checkbox"));
    await act(() => vi.advanceTimersByTimeAsync(21_000));
    fireEvent.click(button("Stäng"));
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    vi.useRealTimers();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.changePhoto.mock.calls).toEqual([
      ["p1", { allowed: false }, "prod"],
      ["p1", { allowed: false }, "prod"],
    ]);
  });

  it("sends only the removal of a photo with a name not saved", async () => {
    await view();
    type("Kim");
    fireEvent.click(button("Ta bort bilden"));
    fireEvent.click(button("Ja, ta bort bilden"));
    await waitFor(() => expect(actions.removePhoto).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(actions.changePhoto).not.toHaveBeenCalled();
  });

  it("scrolls the question about removing into view", async () => {
    const into = vi.fn();
    Element.prototype.scrollIntoView = into;
    await view();
    fireEvent.click(button("Ta bort bilden"));
    expect(into).toHaveBeenCalledWith({ block: "nearest" });
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it("says beside Ta bort krysset what taking it back does", async () => {
    await view([photo("p1", { allowed: true, may_tick: false })]);
    expect(screen.getByRole("dialog").textContent).toContain(
      "Tar du bort krysset använder vi inte bilden igen, men det som redan är tryckt finns kvar.",
    );
    expect(screen.getByRole("dialog").textContent).not.toContain("senare");
  });

  it.each([
    [{ ok: false, status: 415, detail: "Otillåten filtyp." }, false],
    [{ ok: false, status: 422, detail: "Går inte att läsa." }, false],
    [{ ok: false, status: 413, detail: "Filen är för stor." }, false],
    [{ ok: false, status: 429, detail: "" }, true],
    [{ ok: false, status: 500, detail: "" }, true],
  ])("offers a new try only where it can help: %o", async (answer, offered) => {
    actions.addPhoto.mockResolvedValue(answer);
    show();
    await loaded();
    choose("a.jpg");
    fireEvent.click(button("Ladda upp"));
    await screen.findByRole("alert");
    expect(!!screen.queryByRole("button", { name: "Försök igen" })).toBe(
      offered,
    );
  });
});

describe("RabbitPhotos: while the public ads are on (#60)", () => {
  const sentence =
    "Alla kan se de bilder som har valts i en annons. Fotografens namn ser bara inloggade medlemmar.";

  it("says at removal and at upload who sees the photos", async () => {
    signedIn.value = { listings: "prod" };
    serve({ photos: eight(2) });
    show();
    fireEvent.click(
      await screen.findByRole("button", { name: /^Förstora bilden/ }),
    );
    fireEvent.click(button("Ta bort bilden"));
    expect(
      screen.getByText(
        "Ta bort bilden? Visas den i annonsen försvinner den också därifrån. Det går inte att ångra.",
      ),
    ).toBeTruthy();
    cleanup();
    serve({ photos: [] });
    show();
    await screen.findByRole("button", { name: "Lägg till bilder" });
    fireEvent.change(screen.getByTestId("photo-files"), {
      target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] },
    });
    expect(screen.getByText(sentence, { exact: false })).toBeTruthy();
    signedIn.value = null;
    cleanup();
    show();
    await screen.findByRole("button", { name: "Lägg till bilder" });
    fireEvent.change(screen.getByTestId("photo-files"), {
      target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] },
    });
    expect(screen.queryByText(sentence, { exact: false })).toBeNull();
  });
});

describe("RabbitPhotos: the certificate and the ads", () => {
  it.each([true, false])(
    "says that the certificate is in no ad only with the ads on: %s",
    async (on) => {
      signedIn.value = on ? { listings: "prod" } : null;
      serve({ photos: eight(1) });
      show({ certificate });
      await loaded();
      fireEvent.click(button("Visa intyget"));
      fireEvent.click(button(/^Förstora bilden/));
      const said = screen
        .getByRole("dialog", { name: "Intyg" })
        .textContent!.includes("Det kommer aldrig med i en annons.");
      expect(said).toBe(on);
      signedIn.value = null;
    },
  );
});

describe("RabbitPhotos in the ad's form (#841)", () => {
  it("ticks what the form says, and says which photo was added from here", async () => {
    const onChoose = vi.fn();
    const choice = {
      chosen: (p: Photo) => p.in_ad_from_start,
      onChoose,
      onListed: () => {},
    };
    serve({
      photos: [
        photo("p1", { first: true, in_ad_from_start: true }),
        photo("p2"),
      ],
    });
    show({ choice });
    await loaded();
    const boxes = screen.getAllByRole("checkbox", { name: /^Bild \d$/ });
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([
      true,
      false,
    ]);
    fireEvent.click(boxes[1]);
    expect(onChoose).toHaveBeenLastCalledWith(["p2"], true);
    onChoose.mockClear();

    serve({
      photos: [
        photo("p1", { first: true }),
        photo("p2"),
        photo("new"),
        photo("elsewhere"), // added from another tab meanwhile
      ],
    });
    choose("a.jpg");
    fireEvent.click(await screen.findByRole("button", { name: "Ladda upp" }));
    await screen.findByText("1 bild är uppladdad.");
    expect(onChoose.mock.calls).toEqual([[["new"], true]]);
  });
});
