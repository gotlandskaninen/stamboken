import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchApi = vi.fn();
let modeCookie: string | undefined = "demo";
const getCookie = vi.fn(() => (modeCookie ? { value: modeCookie } : undefined));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: getCookie }),
}));
vi.mock("@/lib/api", () => ({
  fetchApi: (...a: unknown[]) => fetchApi(...a),
  ApiError: class extends Error {
    status = 0;
    title = "";
    detail = "";
    extensions = {};
  },
}));

import {
  activateGenebank,
  cancelReportEmailCode,
  dryRun,
  dryRunCompletion,
  getFathers,
  newLink,
  nextPaperForm,
  requestReportEmailCode,
  saveDraft,
  saveReportContact,
  saveReportConsent,
  saveRound,
  searchPurchaseRabbits,
  sellNow,
  sendKit,
  sendReminder,
  sendTestMail,
  setOnTime,
  submitCompletion,
  submitReport,
  undoSale,
  verifyReportEmailCode,
  withdrawReport,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/actions";
import {
  sendKit as linkKit,
  getGenebankHerds as linkHerds,
  getFathers as linkFathers,
  findPurchaseRabbit as linkFindPurchaseRabbit,
  searchPurchaseRabbits as linkSearchPurchaseRabbits,
  dryRun as linkDryRun,
  dryRunCompletion as linkDryRunCompletion,
  submitCompletion as linkSubmitCompletion,
} from "@/app/(app)/rapport/actions";
import { uploadPhoto } from "@/app/(app)/stamboken/(dashboard)/arsrapport/rabbitActions";
import { ApiError } from "@/lib/api";
import {
  SUBMIT_TIMEOUT_MS,
  emptyState,
  toBody,
  type Completion,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";

const body = toBody(emptyState(), "k", null);
const answer: Completion = {
  submission_key: "22222222-2222-4222-8222-222222222222",
  revision: 2,
  rabbits: { "1": { val: "kvar", vikt: 2.8 } },
};

beforeEach(() => {
  modeCookie = "demo";
  getCookie.mockClear();
  fetchApi.mockReset();
  fetchApi.mockResolvedValue({});
});

describe("arsrapport actions", () => {
  it("sends a kit certificate under the chosen litter by login or personal link", async () => {
    const kit = {
      number: "G9001-2511",
      document_id: 8,
      answer: "kvar" as const,
      weight: null,
      buyer_herd: null,
    };
    await sendKit("G9001", 2025, 4, kit, "demo");
    await linkKit("G9001", 2025, 4, kit);
    const url = "/v2/arsrapport/besattning/G9001/2025/kull/vantande/4/unge";
    const post = { method: "POST", body: JSON.stringify(kit) };
    expect(fetchApi.mock.calls).toEqual([
      [url, { ...post, expectedMode: "demo", isolateDemo: true }],
      [url + "?via=lank", { ...post, byHost: true }],
    ]);
  });

  it("encodes the father number and preserves the paper item or personal link", async () => {
    const url = "/v2/arsrapport/besattning/G9002/2025/hanar";
    await getFathers("G9002", 2025, "demo", 8, "G9002-1&2");
    await linkFathers("G9002", 2025, "prod", undefined, "G9002-1&2");
    expect(fetchApi.mock.calls.map(([path]) => path)).toEqual([
      `${url}?nummer=G9002-1%262&post=8`,
      `${url}?nummer=G9002-1%262&via=lank`,
    ]);
  });

  const rounds = {
    rounds: [
      {
        year: 2026,
        start_date: "2026-12-31",
        end_date: "2027-03-31",
        genebanks: [{ genebank_id: 1 }],
      },
    ],
  };
  it("opens the first available paper entry across pages and competing claims", async () => {
    const item = { id: 8, genebank_id: 1, herd: "G9002" };
    const conflict = { status: 409, title: "Conflict", detail: "Taget." };
    fetchApi
      .mockResolvedValueOnce(rounds)
      .mockResolvedValueOnce({
        items: [
          { id: 2, genebank_id: 2, herd: "M9001" },
          { ...item, id: 3 },
        ],
        total: 3,
      })
      .mockRejectedValueOnce(Object.assign(new ApiError(conflict), conflict))
      .mockResolvedValueOnce({ items: [item], total: 2 })
      .mockResolvedValueOnce(item);
    expect(await nextPaperForm("demo")).toBe(
      "/stamboken/arsrapport/G9002/2026?post=8",
    );
    expect(fetchApi.mock.calls.map(([url]) => url)).toEqual([
      "/v2/arsrapport/rundor",
      "/v2/inkorg?paper_entry=1&offset=0",
      "/v2/inkorg/3/ta",
      "/v2/inkorg?paper_entry=1&offset=1",
      "/v2/inkorg/8/ta",
    ]);
    expect(fetchApi.mock.calls.at(-1)?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ paper_entry: true }),
      isolateDemo: true,
    });
  });

  it("opens the claimed case to choose the year between rounds", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2027-06-01T12:00:00Z"));
      const item = { id: 8, genebank_id: 1, herd: "G9002" };
      fetchApi
        .mockResolvedValueOnce({
          rounds: [
            ...rounds.rounds,
            {
              ...rounds.rounds[0],
              year: 2027,
              start_date: "2027-12-31",
              end_date: "2028-03-31",
            },
          ],
        })
        .mockResolvedValueOnce({ items: [item], total: 1 })
        .mockResolvedValueOnce(item);
      expect(await nextPaperForm("demo")).toBe("/stamboken/inkorg/8");
      expect(fetchApi.mock.calls.at(-1)?.[0]).toBe("/v2/inkorg/8/ta");
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns to the inbox when the paper queue is empty", async () => {
    fetchApi
      .mockResolvedValueOnce(rounds)
      .mockResolvedValueOnce({ items: [], total: 0 });
    expect(await nextPaperForm("demo")).toBe("/stamboken/inkorg");
    expect(fetchApi).toHaveBeenCalledTimes(2);
  });

  it("binds email actions to the report and environment", async () => {
    const url = "/v2/arsrapport/besattning/G9002/2025/epost";
    const calls = () =>
      Promise.all([
        requestReportEmailCode("G9002", 2025, "new@example.org", "demo"),
        verifyReportEmailCode("G9002", 2025, "12345678", "demo"),
        cancelReportEmailCode("G9002", 2025, "demo"),
      ]);
    await calls();
    expect(fetchApi.mock.calls).toEqual([
      [
        url + "/kod",
        {
          method: "POST",
          body: '{"email":"new@example.org"}',
          expectedMode: "demo",
          isolateDemo: true,
        },
      ],
      [
        url + "/verifiera",
        {
          method: "POST",
          body: '{"code":"12345678"}',
          expectedMode: "demo",
          isolateDemo: true,
        },
      ],
      [
        url + "/kod",
        {
          method: "DELETE",
          body: undefined,
          expectedMode: "demo",
          isolateDemo: true,
        },
      ],
    ]);
    modeCookie = "prod";
    expect((await calls()).every((result) => !result.ok)).toBe(true);
    expect(fetchApi).toHaveBeenCalledTimes(3);
  });

  it("saves details for the displayed herd and refuses a switched environment", async () => {
    const answer = {
      ja: false,
      utom: [],
      text_version: "2026-11-20",
      version: null,
    };
    await saveReportContact("G9002", 2025, "phone", "", "demo");
    await saveReportConsent("G9002", 2025, answer, "demo");
    const path = "/v2/arsrapport/besattning/G9002/2025";
    expect(fetchApi.mock.calls).toEqual([
      [
        `${path}/kontakt`,
        {
          method: "PATCH",
          body: '{"phone":""}',
          expectedMode: "demo",
          isolateDemo: true,
        },
      ],
      [
        `${path}/publicering`,
        {
          method: "PUT",
          body: JSON.stringify(answer),
          expectedMode: "demo",
          isolateDemo: true,
        },
      ],
    ]);
    modeCookie = "prod";
    expect(
      (await saveReportContact("G9002", 2025, "phone", "", "demo")).ok,
    ).toBe(false);
    expect((await saveReportConsent("G9002", 2025, answer, "demo")).ok).toBe(
      false,
    );
    expect(fetchApi).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["/komplettera/torrkorning", dryRunCompletion, linkDryRunCompletion],
    ["/komplettera", submitCompletion, linkSubmitCompletion],
  ] as const)(
    "sends %s in the report's environment",
    async (tail, login, link) => {
      const url = `/v2/arsrapport/besattning/G9001/2026${tail}`;
      const options = {
        method: "POST",
        body: JSON.stringify(answer),
        timeout: SUBMIT_TIMEOUT_MS,
      };
      await link("G9001", 2026, answer);
      expect(getCookie).not.toHaveBeenCalled();
      expect(fetchApi).toHaveBeenCalledWith(`${url}?via=lank`, {
        ...options,
        byHost: true,
      });
      await login("G9001", 2026, answer, "demo");
      expect(fetchApi).toHaveBeenCalledWith(url, {
        ...options,
        expectedMode: "demo",
      });
      modeCookie = "prod";
      expect(await login("G9001", 2026, answer, "demo")).toMatchObject({
        ok: false,
        problem: { status: 400 },
      });
      expect(fetchApi).toHaveBeenCalledTimes(2);
    },
  );

  it("keeps a demo sale and its Ångra in the demo environment, never on production", async () => {
    const sald = { till: "G9002", ar: 2026, manad: 6, dag: null, kopare: null };
    await sellNow("G9001", 2026, 1, sald, "demo");
    await undoSale("G9001", 2026, 55, "op", "demo");
    expect(
      fetchApi.mock.calls.map(([url, options]) => [url, options.isolateDemo]),
    ).toEqual([
      ["/v2/arsrapport/besattning/G9001/2026/forsaljning", true],
      ["/v2/arsrapport/besattning/G9001/2026/forsaljning/55/angra", true],
    ]);
  });

  it("gives dryRun, submitReport and withdrawReport the long timeout", async () => {
    await dryRun("G9001", 2026, body, "demo");
    await submitReport("G9001", 2026, body, "demo");
    await withdrawReport("G9001", 2026, 1, "skäl", "demo");
    for (const call of fetchApi.mock.calls)
      expect(call[1]).toMatchObject({ timeout: SUBMIT_TIMEOUT_MS });
  });
  it("leaves saveDraft on the default timeout and adds ?post=", async () => {
    await saveDraft(
      "G9001",
      2026,
      toBody(emptyState(), "", null),
      null,
      "k",
      null,
      "demo",
      12,
    );
    expect(fetchApi.mock.calls[0][0]).toBe(
      "/v2/arsrapport/besattning/G9001/2026/utkast?post=12",
    );
    expect(fetchApi.mock.calls[0][1]).not.toHaveProperty("timeout");
  });
  it("refuses a herd, year or post that does not belong in a URL", async () => {
    for (const r of [
      await dryRun("../x", 2026, body, "demo"),
      await dryRun("G9001", 20.5, body, "demo"),
      await submitReport("G9001", 2026, body, "demo", -1),
    ])
      expect(r.ok).toBe(false);
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("explains malformed report addresses and a switched environment separately", async () => {
    const file = new FormData();
    for (const [herd, year] of [
      ["../x", 2026],
      ["G9001", 20.5],
    ] as const) {
      for (const refusal of [
        await linkDryRun(herd, year, body),
        await uploadPhoto(herd, year, file, "demo"),
      ]) {
        expect(refusal).toMatchObject({
          ok: false,
          problem: {
            status: 400,
            title: "Fel i adressen",
            detail:
              "Besättningen eller året i adressen stämmer inte. Öppna rapporten från länken i mejlet eller från Min besättning.",
          },
        });
      }
    }
    modeCookie = "prod";
    expect(await uploadPhoto("G9001", 2026, file, "demo")).toMatchObject({
      ok: false,
      problem: {
        status: 400,
        title: "Sidan behöver laddas om",
        detail:
          "Du har bytt mellan Stamboken och testmiljön i en annan flik. Ladda om sidan, så sparas det på rätt ställe.",
      },
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("answers a dropped connection as a 502 the form can show", async () => {
    fetchApi.mockRejectedValue(new Error("fetch failed"));
    const r = await submitReport("G9001", 2026, body, "demo");
    expect(r).toMatchObject({ ok: false, problem: { status: 502 } });
  });
  it("refuses every write whose expected environment is not the cookie's, before calling the API", async () => {
    modeCookie = "prod"; // switched after the call was queued
    const results = [
      await saveDraft(
        "G9001",
        2026,
        toBody(emptyState(), "", null),
        null,
        "k",
        null,
        "demo",
      ),
      await dryRun("G9001", 2026, body, "demo"),
      await submitReport("G9001", 2026, body, "demo"),
      await withdrawReport("G9001", 2026, 1, undefined, "demo"),
    ];
    for (const r of results)
      expect(r).toMatchObject({ ok: false, problem: { status: 400 } });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("sends the round and status writes to their routes and refuses a stale environment", async () => {
    await saveRound(2026, { deadline: "2027-02-07" }, "demo");
    await activateGenebank(2026, 3, "demo");
    await setOnTime("G9001", 2026, null, "demo");
    expect(
      fetchApi.mock.calls.map((c) => [c[0], c[1].method, c[1].body]),
    ).toEqual([
      ["/v2/arsrapport/rundor/2026", "PUT", '{"deadline":"2027-02-07"}'],
      ["/v2/arsrapport/rundor/2026/genbanker/3/aktivera", "POST", "{}"],
      [
        "/v2/arsrapport/besattning/G9001/2026/i-tid",
        "POST",
        '{"on_time":null}',
      ],
    ]);
    fetchApi.mockClear();
    expect((await saveRound(2026, { deadline: "31 jan" }, "demo")).ok).toBe(
      false,
    );
    expect((await activateGenebank(2026, 0, "demo")).ok).toBe(false);
    modeCookie = "prod";
    for (const r of [
      await saveRound(2026, {}, "demo"),
      await activateGenebank(2026, 3, "demo"),
      await setOnTime("G9001", 2026, true, "demo"),
    ])
      expect(r).toMatchObject({ ok: false, problem: { status: 400 } });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("sends Ny länk and the test mail to their routes, and refuses a bad herd or genebank", async () => {
    await newLink("G9001", 2026, "demo");
    await sendTestMail(2026, 3, "demo");
    expect(fetchApi.mock.calls.map((c) => [c[0], c[1].method])).toEqual([
      ["/v2/arsrapport/besattning/G9001/2026/ny-lank", "POST"],
      ["/v2/arsrapport/rundor/2026/genbanker/3/provmejl", "POST"],
    ]);
    fetchApi.mockClear();
    for (const r of [
      await newLink("../x", 2026, "demo"),
      await sendTestMail(2026, 0, "demo"),
    ])
      expect(r).toMatchObject({ ok: false, problem: { status: 400 } });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("posts an empty reminder request and refuses a bad herd", async () => {
    fetchApi.mockResolvedValue({ queued: true });
    expect(await sendReminder("G9001", 2026, "demo")).toEqual({
      ok: true,
      data: { queued: true },
    });
    expect(fetchApi).toHaveBeenCalledWith(
      "/v2/arsrapport/besattning/G9001/2026/paminnelse",
      expect.objectContaining({ method: "POST", body: "{}" }),
    );
    fetchApi.mockClear();
    expect(await sendReminder("../x", 2026, "demo")).toMatchObject({
      ok: false,
      problem: { status: 400 },
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });
});

describe("the report's missing rabbit lookup (#542)", () => {
  it("encodes search text and adds via=lank only for the link", async () => {
    fetchApi.mockResolvedValue({ items: [] });
    const url = "/v2/arsrapport/besattning/G9001/2025/kop/sok?q=Kan%20%26";
    await linkSearchPurchaseRabbits("G9001", 2025, "Kan &");
    await searchPurchaseRabbits("G9001", 2025, "Kan &", "demo");
    await linkSearchPurchaseRabbits(
      "G9001",
      2025,
      "Kan &",
      undefined,
      "female",
    );
    await searchPurchaseRabbits("G9001", 2025, "Kan &", "demo", "male");
    expect(fetchApi.mock.calls.map(([path]) => path)).toEqual([
      `${url}&via=lank`,
      url,
      `${url}&sex=female&via=lank`,
      `${url}&sex=male`,
    ]);
  });

  it("sends the number with the link's via=lank, and without it logged in", async () => {
    fetchApi.mockResolvedValue({
      number: "G9002-2501",
      name: null,
      herd: "G9002",
    });
    await linkFindPurchaseRabbit("G9001", 2025, "G9002 2501");
    expect(fetchApi.mock.calls[0][0]).toBe(
      "/v2/arsrapport/besattning/G9001/2025/kop/kanin?number=G9002%202501&via=lank",
    );
  });
});

describe("the link's herd picker", () => {
  it("asks the report's own route on production and gives the dialog its shape", async () => {
    const herds = [{ herd: "G9002", herd_name: "Gården", is_active: true }];
    fetchApi.mockResolvedValue({ herds });
    expect(await linkHerds("G9001", 2025, 1)).toEqual({
      success: true,
      herds,
    });
    expect(fetchApi.mock.calls[0][0]).toBe(
      "/v2/arsrapport/besattning/G9001/2025/besattningar?via=lank",
    );
    expect(fetchApi.mock.calls[0][1]).toMatchObject({
      method: "GET",
      byHost: true,
    });
  });
  it("passes a refusal on as the dialog's error, and asks nothing for a bad herd", async () => {
    const refusal = { status: 404, title: "Hittades inte", detail: "Nej" };
    // the mocked ApiError takes no fields, so they are set on it as the real one sets them
    fetchApi.mockRejectedValue(Object.assign(new ApiError(refusal), refusal));
    expect(await linkHerds("G9001", 2025, 1)).toEqual({
      success: false,
      error: "Nej",
      status: 404,
    });
    fetchApi.mockClear();
    expect((await linkHerds("../x", 2025, 1)).success).toBe(false);
    expect(fetchApi).not.toHaveBeenCalled();
  });
});

describe("the report's photo upload", () => {
  it("names a purchase notice's photo, which the server never reads", async () => {
    await uploadPhoto("G9001", 2025, new FormData(), undefined, "kop");
    await uploadPhoto("G9001", 2025, new FormData(), undefined, "inskick");
    await uploadPhoto("G9001", 2025, new FormData());
    expect(fetchApi.mock.calls.map((c) => c[0])).toEqual([
      "/v2/arsrapport/besattning/G9001/2025/foto?syfte=kop&via=lank",
      "/v2/arsrapport/besattning/G9001/2025/foto?syfte=inskick&via=lank",
      "/v2/arsrapport/besattning/G9001/2025/foto?via=lank",
    ]);
  });
});
