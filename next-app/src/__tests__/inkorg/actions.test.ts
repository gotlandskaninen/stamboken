import { beforeEach, describe, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { ApiError, fetchApi } from "@/lib/api";
import {
  assignHerd,
  assignItem,
  changeState,
  confirmMask,
  checkReportPhoto,
  findPaper,
  previewHerd,
  reconcileDocument,
  releaseItem,
  saveCertificate,
  removeCopy,
  takeItem,
  undoAssignment,
  updateDocument,
  waitForParent,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/actions";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, fetchApi: vi.fn() };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const revalidated = vi.mocked(revalidatePath);

const api = vi.mocked(fetchApi);
const body = (call: number) =>
  JSON.parse(api.mock.calls[call][1]!.body as string);

beforeEach(() => {
  vi.clearAllMocks();
  api.mockResolvedValue({});
});

const expected = {
  assigned_to: 7,
  assigned_at: "2026-11-14T08:00:00.123456+00:00",
  state: "ofullstandig" as const,
  state_changed_at: "2026-11-14T09:00:00.123456+00:00",
  follow_up_on: "2027-01-04",
  last_asked: 31,
};

describe("the queue's server actions", () => {
  it("sends the displayed assignment with the conditional takeover request", async () => {
    await takeItem(12, "prod", expected, true);
    expect(api.mock.calls[0][0]).toBe("/v2/inkorg/12/ta-over");
    expect(api.mock.calls[0][1]?.method).toBe("PUT");
    expect(body(0)).toEqual(expected);
    await takeItem(12, "prod", expected);
    expect(api.mock.calls[1][0]).toBe("/v2/inkorg/12/ta");
    expect(body(1)).toEqual(expected);
  });

  it("previews a herd without refreshing the queue and submits the reviewed revision", async () => {
    await previewHerd(" g9001 ");
    expect(api.mock.calls[0][0]).toBe("/v2/inkorg/tilldela?herd=G9001");
    expect(api.mock.calls[0][1]?.method).toBe("GET");
    expect(revalidated).not.toHaveBeenCalled();
    await assignHerd(" g9001 ", 7, "reviewed", "prod");
    expect(body(1)).toEqual({
      herd: "G9001",
      user_id: 7,
      revision: "reviewed",
    });
    expect((await assignHerd("G9001", 7, "", "prod")).ok).toBe(false);
  });

  it("releases the item and submits the server's undo receipt", async () => {
    await releaseItem(12, "prod");
    expect(api.mock.calls[0][0]).toBe("/v2/inkorg/12/slapp");
    await undoAssignment("receipt", "prod");
    expect(api.mock.calls[1][0]).toBe("/v2/inkorg/angra");
    expect(body(1)).toEqual({ undo: "receipt" });
    expect(revalidated).toHaveBeenCalledWith("/stamboken/inkorg", "layout");
  });
  it("never put an id that is not a whole number into the URL", async () => {
    for (const bad of [0, -1, 1.5, NaN, "12/../x" as unknown as number]) {
      expect((await takeItem(bad, "prod", expected)).ok).toBe(false);
      expect((await updateDocument(1, bad, { rotation: 90 }, "prod")).ok).toBe(
        false,
      );
    }
    expect(api).not.toHaveBeenCalled();
  });

  it("send user_id and duplicate_of as numbers", async () => {
    const shown = {
      assigned_to: null,
      assigned_at: null,
      state: "ny" as const,
      state_changed_at: "2026-11-14T07:00:00+00:00",
      follow_up_on: null,
      last_asked: null,
    };
    await assignItem(12, 7, "prod", shown);
    expect(body(0)).toEqual({ user_id: 7, ...shown });
    await changeState(12, "dubblett", "prod", { duplicate_of: 9 });
    expect(body(1)).toEqual({ state: "dubblett", duplicate_of: 9 });
    expect(
      (
        await changeState(12, "dubblett", "prod", {
          duplicate_of: NaN,
        })
      ).ok,
    ).toBe(false);
  });

  it("refuse a state …/lage cannot take", async () => {
    expect((await changeState(12, "ny", "prod")).ok).toBe(false);
    expect(api).not.toHaveBeenCalled();
  });

  it("let a message be closed as klar", async () => {
    await changeState(12, "klar", "prod");
    expect(body(0)).toEqual({ state: "klar" });
  });

  it("pass only the document fields the UI changes", async () => {
    await updateDocument(
      12,
      31,
      {
        rotation: 90,
        straighten: 2.5,
        waiting_for: ["X"],
        foo: 1,
      },
      "prod",
    );
    expect(body(0)).toEqual({ rotation: 90, straighten: 2.5 });
  });

  it("send the format the view saw with a dismissal, and take a copy off only with a digital format", async () => {
    await updateDocument(
      12,
      31,
      { dismissed: true, seen_cert_format: "handskrivet" },
      "prod",
    );
    expect(body(0)).toEqual({
      dismissed: true,
      seen_cert_format: "handskrivet",
    });
    expect((await removeCopy(12, 31, "handskrivet", "prod")).ok).toBe(false);
    expect(api).toHaveBeenCalledTimes(1);
    await removeCopy(12, 31, "v1_pdf", "prod");
    expect(api.mock.calls[1][0]).toBe("/v2/inkorg/12/dokument/31/kopia");
    expect(api.mock.calls[1][1]!.method).toBe("DELETE");
    expect(body(1)).toEqual({ cert_format: "v1_pdf", seen_cert_format: null });
  });

  it("pass the tab's environment to fetchApi, which refuses it when the cookie differs", async () => {
    await updateDocument(12, 31, { dismissed: true }, "demo");
    expect(api.mock.calls[0][1]?.expectedMode).toBe("demo");
    api.mockRejectedValueOnce(
      new ApiError({
        status: 400,
        title: "Miljön har bytts",
        detail: "Miljön har bytts. Ladda om sidan.",
      }),
    );
    const res = await updateDocument(12, 31, { dismissed: true }, "prod");
    expect(res).toMatchObject({
      ok: false,
      problem: { detail: "Miljön har bytts. Ladda om sidan." },
    });
    expect(revalidated).toHaveBeenCalledTimes(2); // only the first, accepted write
  });

  it("väntar på förälder: the number on the document first, then the state", async () => {
    await waitForParent(12, 31, [" g9001-2412", ""], "prod");
    expect(api.mock.calls.map((c) => [c[0], c[1]!.method])).toEqual([
      ["/v2/inkorg/12/dokument/31", "PATCH"],
      ["/v2/inkorg/12/lage", "POST"],
    ]);
    expect(body(0)).toEqual({ waiting_for: ["G9001-2412"] });
    expect(body(1)).toEqual({ state: "vantar_foralder" });
  });

  it("väntar på förälder stops when the number is refused", async () => {
    api.mockRejectedValueOnce(
      new ApiError({
        status: 400,
        title: "Ogiltig begäran",
        detail: "G9001-2412 finns redan i Stamboken.",
      }),
    );
    const res = await waitForParent(12, 31, ["G9001-2412"], "prod");
    expect(res).toMatchObject({
      ok: false,
      problem: { detail: "G9001-2412 finns redan i Stamboken." },
    });
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("sends the displayed correction for both the report comparison and the masked copy", async () => {
    await checkReportPhoto(12, 31, "rattat", "prod", 21, 51);
    await confirmMask(12, 31, 0, 0, [], null, "prod", true, true, {
      stored: null,
      seenCorrection: 22,
      seenIndividualId: 52,
    });
    expect(body(0)).toEqual({
      outcome: "rattat",
      seen_correction: 21,
      seen_individual_id: 51,
    });
    expect(body(1)).toMatchObject({
      matches_registry: true,
      seen_correction: 22,
      seen_individual_id: 52,
    });
  });

  it("send the rotation together with the rectangles drawn in it", async () => {
    const rect = { x: 0, y: 0, w: 0.3, h: 1 };
    await confirmMask(12, 31, 90, 0, [rect], null, "prod");
    expect(body(0)).toEqual({
      rotation: 90,
      straighten: 0,
      mask_rects: [rect],
      copy_frame: null,
      matches_registry: false,
    });
  });

  it("send the frame around the copy rounded inside the image, and no no_personal_data beside it", async () => {
    const frame = { x: 0.33333333, y: 0, w: 0.66669999, h: 1.00001 };
    await confirmMask(12, 31, 90, 0, [], frame, "prod", true);
    expect(body(0)).toEqual({
      rotation: 90,
      straighten: 0,
      mask_rects: [],
      copy_frame: { x: 0.3334, y: 0, w: 0.6666, h: 1 }, // inwards: the copy keeps no more than shown
      matches_registry: false,
    });
  });

  it("send whether the handler found the certificate and the registry in agreement", async () => {
    const rect = { x: 0, y: 0, w: 0.3, h: 1 };
    await confirmMask(12, 31, 0, 0, [rect], null, "prod", false, true);
    expect(body(0)).toMatchObject({ matches_registry: true });
  });

  it("need the explicit no_personal_data for an empty list without a frame", async () => {
    expect((await confirmMask(12, 31, 0, 0, [], null, "prod")).ok).toBe(false);
    // A frame over the whole photo leaves nothing out: no cover either.
    const whole = { x: 0, y: 0, w: 1, h: 1 };
    expect((await confirmMask(12, 31, 0, 0, [], whole, "prod")).ok).toBe(false);
    expect(api).not.toHaveBeenCalled();
    await confirmMask(12, 31, 180, 0, [], null, "prod", true);
    expect(body(0)).toEqual({
      rotation: 180,
      straighten: 0,
      mask_rects: [],
      copy_frame: null,
      no_personal_data: true,
      matches_registry: false,
    });
  });

  it("copy a new certificate whole without the tick, and send the format the view saw and the one it names", async () => {
    await confirmMask(12, 31, 0, 0, [], null, "prod", false, false, {
      stored: "intyg_b",
    });
    expect(body(0)).toEqual({
      rotation: 0,
      straighten: 0,
      mask_rects: [],
      copy_frame: null,
      seen_cert_format: "intyg_b",
      matches_registry: false,
    });
    // Named old in the card: the empty mask needs the tick again
    const old = { stored: "intyg_b", chosen: "handskrivet" };
    const refusedOld = await confirmMask(
      12,
      31,
      0,
      0,
      [],
      null,
      "prod",
      false,
      false,
      old,
    );
    expect(refusedOld.ok).toBe(false);
    for (const chosen of ["toString", "nytt"]) {
      const res = await confirmMask(
        12,
        31,
        0,
        0,
        [],
        null,
        "prod",
        true,
        false,
        { stored: null, chosen },
      );
      expect(res.ok).toBe(false);
    }
    expect(api).toHaveBeenCalledTimes(1);
    await confirmMask(12, 31, 0, 0, [], null, "prod", true, false, old);
    expect(body(1)).toMatchObject({
      no_personal_data: true,
      seen_cert_format: "intyg_b",
      cert_format: "handskrivet",
    });
  });

  it("send the view's turn to 'Hitta pappret', and the masking's fixed angle when there is one", async () => {
    await findPaper(12, 31, 90, "prod");
    expect(api.mock.calls[0][0]).toBe(
      "/v2/inkorg/12/dokument/31/hitta-pappret",
    );
    expect(body(0)).toEqual({ rotation: 90 });
    await findPaper(12, 31, 0, "prod", 2.5);
    expect(body(1)).toEqual({ rotation: 0, straighten: 2.5 });
    expect((await findPaper(12, 31, 0, "prod", NaN)).ok).toBe(false);
    expect((await findPaper(12, 31, 45, "prod")).ok).toBe(false);
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("refuse a rotation that is not a quarter turn", async () => {
    expect((await confirmMask(12, 31, 45, 0, [], null, "prod")).ok).toBe(false);
    for (const angle of [15.5, NaN, "2" as unknown as number])
      expect(
        (await confirmMask(12, 31, 0, angle, [], null, "prod", true)).ok,
      ).toBe(false);
    expect(api).not.toHaveBeenCalled();
  });

  it("hand the whole problem back, extensions included", async () => {
    api.mockRejectedValueOnce(
      new ApiError({
        status: 409,
        title: "number_conflict",
        detail: "…",
        extensions: { stamboken_number: "G9001-2513" },
      }),
    );
    expect(await takeItem(12, "prod", expected)).toEqual({
      ok: false,
      problem: {
        status: 409,
        title: "number_conflict",
        detail: "…",
        extensions: { stamboken_number: "G9001-2513" },
      },
    });
  });

  it("revalidate the item also when the API refuses with 409", async () => {
    api.mockRejectedValueOnce(
      new ApiError({ status: 409, title: "Conflict", detail: "Taget." }),
    );
    expect((await takeItem(12, "prod", expected)).ok).toBe(false);
    expect(revalidated).toHaveBeenCalledWith("/stamboken/inkorg/12");
  });

  it("do not revalidate after other refusals", async () => {
    api.mockRejectedValueOnce(
      new ApiError({ status: 400, title: "x", detail: "Nej." }),
    );
    await takeItem(12, "prod", expected);
    expect(revalidated).not.toHaveBeenCalled();
  });

  it("recompute the table as a read: the typed strings posted, nothing revalidated, null on a refusal", async () => {
    const answer = { rows: {}, checks: [] };
    api.mockResolvedValueOnce(answer);
    const typed = { mode: "ny_kanin", mother: "G9001-2211", n: 3 as never };
    expect(await reconcileDocument(12, 31, typed, "prod")).toBe(answer);
    expect(api.mock.calls[0][0]).toBe("/v2/inkorg/12/dokument/31/avstamning");
    expect(api.mock.calls[0][1]?.method).toBe("POST");
    expect(body(0)).toEqual({ mode: "ny_kanin", mother: "G9001-2211" });
    expect(revalidated).not.toHaveBeenCalled();
    api.mockRejectedValueOnce(
      new ApiError({ status: 429, title: "För många anrop", detail: "" }),
    );
    expect(await reconcileDocument(12, 31, typed, "prod")).toBeNull();
    api.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await reconcileDocument(12, 31, typed, "prod")).toBeNull();
    expect(await reconcileDocument(0, 31, typed, "prod")).toBeNull();
    expect(api).toHaveBeenCalledTimes(3);
  });

  it("answer a dropped connection to the API as a refusal instead of throwing", async () => {
    api.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await saveCertificate(12, 31, {}, "prod")).toMatchObject({
      ok: false,
      problem: { detail: "Det gick inte att nå servern. Försök igen." },
    });
  });
});
