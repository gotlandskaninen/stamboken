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
import type { Photo, Photos } from "@/components/individual/photo-actions";

const actions = vi.hoisted(() => ({
  listPhotos: vi.fn(),
  addPhoto: vi.fn(),
  changePhoto: vi.fn(),
  removePhoto: vi.fn(),
  refreshRabbitPage: vi.fn(async () => {}),
}));
vi.mock("@/components/individual/photo-actions", () => actions);
const queue = vi.hoisted(() => ({
  getPendingUploads: vi.fn(),
  removePendingUpload: vi.fn(async () => {}),
}));
vi.mock("@/utils/uploadRetryQueue", () => queue);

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
  ...fields,
});
const theirs = { may_tick: false, may_untick: false };

function serve(data: Partial<Photos> = {}) {
  actions.listPhotos.mockResolvedValue({
    ok: true,
    data: { photos: [], own_hidden: [], may_edit: true, max: 8, ...data },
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
const loaded = () =>
  screen.findByRole("heading", { name: /^Bilder( \(\d+\))?$/ });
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
  queue.getPendingUploads.mockResolvedValue([]);
  actions.addPhoto.mockResolvedValue({ ok: true, data: photo("new") });
  actions.changePhoto.mockResolvedValue({ ok: true, data: photo("p1") });
  actions.removePhoto.mockResolvedValue({ ok: true, data: undefined });
  serve();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("RabbitPhotos: adding", () => {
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
        "Alla bilder är inte uppladdade. Stänger du nu tas de inte med.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(button("Gå tillbaka"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(button("Stäng ändå"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(leave()).toBe(false);
    expect(actions.addPhoto).not.toHaveBeenCalled();
  });

  it("an old queued photo waits for a decision and replaces nothing", async () => {
    const entry = {
      uploadId: "11111111-1111-4111-8111-111111111111",
      number: "G1-2401",
      individualId: 7,
      blob: new Blob(["old"]),
      env: "prod",
      timestamp: 0,
    };
    queue.getPendingUploads.mockResolvedValue([
      entry,
      { ...entry, number: "G1-2402" },
      { ...entry, env: "demo" },
    ]);
    serve({ photos: eight(1) });
    show();
    await loaded();
    await screen.findByRole("button", { name: "Kasta" });
    expect(screen.getAllByRole("button", { name: "Kasta" })).toHaveLength(1);
    window.dispatchEvent(new Event("online"));
    expect(actions.addPhoto).not.toHaveBeenCalled();
    fireEvent.click(button("Ladda upp"));
    expect(await screen.findByText("1 bild är uppladdad.")).toBeVisible();
    expect(sent(0).get("id")).toBe(entry.uploadId);
    expect(sent(0).get("allowed")).toBe("false");
    expect(queue.removePendingUpload).toHaveBeenCalledWith("prod", "G1-2401");
    expect(actions.removePhoto).not.toHaveBeenCalled();
    expect(actions.changePhoto).not.toHaveBeenCalled();
  });

  it("throws an old queued photo away when asked", async () => {
    queue.getPendingUploads.mockResolvedValue([
      { uploadId: "u", number: "G1-2401", blob: new Blob(["o"]), env: "prod" },
    ]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Kasta" }));
    expect(await screen.findByText("Bilden är kastad.")).toBeVisible();
    expect(queue.removePendingUpload).toHaveBeenCalledWith("prod", "G1-2401");
    expect(actions.addPhoto).not.toHaveBeenCalled();
    no("Kasta");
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
    fireEvent.click(button("Förstora bilden"));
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
    expect(within(button("Förstora bilden")).getByRole("img")).toHaveAttribute(
      "src",
      certificate.src,
    );
    no("Visa intyget"); // no row of small ones for one picture
  });

  it("leaves out a certificate picture that cannot be read", async () => {
    const onCertificateBroken = vi.fn();
    show({ certificate, onCertificateBroken });
    await loaded();
    fireEvent.error(within(button("Förstora bilden")).getByRole("img"));
    expect(screen.queryByRole("img")).toBeNull();
    no("Förstora bilden");
    expect(onCertificateBroken).toHaveBeenCalled();
  });
});

describe("RabbitPhotos: the viewer and who may do what", () => {
  const open = async (name = "Förstora bilden") => {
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
    expect(actions.refreshRabbitPage).toHaveBeenCalled();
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

  it("the seller of a sold rabbit can still untick", async () => {
    serve({
      photos: [photo("kopt", { first: true, ...theirs })],
      own_hidden: [photo("min", { allowed: true, may_tick: false })],
      may_edit: false,
    });
    show();
    await loaded();
    expect(
      screen.getByRole("heading", {
        name: "Dina bilder som köparen inte ser",
      }),
    ).toBeVisible();
    expect(screen.getByText(/De tas bort efter 30 dagar/)).toBeVisible();
    await open("Visa dold bild 1");
    button("Ta bort bilden");
    no("Gör till profilbild");
    fireEvent.click(button("Ta bort krysset"));
    await waitFor(() =>
      expect(actions.changePhoto).toHaveBeenCalledWith(
        "min",
        { allowed: false },
        "prod",
      ),
    );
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
