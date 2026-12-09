import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { fetchApi } from "@/lib/api";

let mode = "prod";
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: mode }) }),
}));
vi.mock("@/lib/api", () => ({ fetchApi: vi.fn() }));
const markUploadsSeen = vi.fn();
vi.mock("@/app/(app)/stamboken/(dashboard)/inskick/ny/actions", () => ({
  markUploadsSeen: () => markUploadsSeen(),
}));
vi.mock("@/components/shell/Masthead", () => ({ Masthead: () => null }));

import MinaInskickPage from "@/app/(app)/stamboken/(dashboard)/inskick/page";

const api = vi.mocked(fetchApi);
beforeEach(() => {
  vi.clearAllMocks();
  mode = "prod";
  vi.stubEnv("API_TEST_INTERNAL_URL", "https://demo.example.org");
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const demoMessage =
  "Du är i testmiljön. Det du har skickat in till riktiga Stamboken visas inte här.";

describe("Mina inskick", () => {
  it("only reads while it renders, and marks the notices seen once it is shown", async () => {
    api.mockResolvedValueOnce({ items: [] });
    const page = await MinaInskickPage();
    expect(api.mock.calls).toEqual([
      ["/v2/inkorg/mina-inskick", { isolateDemo: true }],
    ]);
    expect(markUploadsSeen).not.toHaveBeenCalled();
    render(page);
    expect(markUploadsSeen).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(demoMessage)).toBeNull();
  });

  it("shows the demo notice alongside the demo submissions", async () => {
    mode = "demo";
    api.mockResolvedValueOnce({
      items: [
        {
          id: 7,
          herd: "G1",
          documents: 1,
          status: "ny",
          received_at: "2026-01-01",
        },
      ],
    });
    render(await MinaInskickPage());
    expect(screen.getByText(demoMessage)).toBeTruthy();
    expect(screen.getByText("ärende 7")).toBeTruthy();
  });

  it("shows our mails to the sender and the sender's answers, and asks for an answer only while we wait", async () => {
    const item = {
      id: 9,
      herd: "G1",
      documents: 1,
      status: "fragat",
      received_at: "2026-12-01T09:00:00+00:00",
      individuals: [],
    };
    const asked = {
      kind: "fraga",
      at: "2026-12-04T09:00:00+00:00",
      text: "Och kullen?",
    };
    api.mockResolvedValueOnce({
      items: [
        {
          ...item,
          waiting_for_you: true,
          exchange: [
            {
              kind: "fraga",
              at: "2026-12-02T09:00:00+00:00",
              text: "Vilket år?",
            },
            { kind: "svar", at: "2026-12-03T09:00:00+00:00", text: "2025." },
            { kind: "svar", at: "2026-12-03T10:00:00+00:00", text: null }, // only a photo
            asked,
          ],
        },
        { ...item, id: 10, exchange: [] }, // nothing to the sender, and an older API has none either
        { ...item, id: 11, waiting_for_you: false, exchange: [asked] }, // the last question went to the breeder
      ],
    });
    render(await MinaInskickPage());
    const [thread] = screen.getAllByRole("list", { name: "Frågor och svar" });
    expect(thread.textContent).toContain("Vårt mejl");
    expect(thread.textContent).toContain("Vilket år?");
    expect(thread.textContent).toMatch(/Ditt svar · .*2025\./);
    expect(thread.querySelectorAll("li")).toHaveLength(4);
    expect(thread.querySelectorAll("li")[2].querySelectorAll("p")).toHaveLength(
      1,
    ); // the date, no empty text
    expect(
      screen.getAllByRole("list", { name: "Frågor och svar" }),
    ).toHaveLength(2);
    expect(
      screen.getAllByText("Svara på vårt mejl, så kommer svaret till oss."),
    ).toHaveLength(1);
    expect(document.querySelector("#arende-9")!.textContent).toContain(
      "Svara på vårt mejl",
    );
  });

  it("says which certificate was dismissed and why, and the item is not Klart (Jonas 2026-12-09)", async () => {
    api.mockResolvedValueOnce({
      items: [
        {
          id: 12,
          herd: "G1",
          documents: 2,
          status: "delvis_avfardat",
          received_at: "2026-12-09T09:00:00+00:00",
          individuals: ["G1-2512"],
          dismissed: [
            {
              n: 2,
              doc_type: "intyg",
              digital: true,
              text: "Intyg 2: Avfärdat. Intyget finns redan digitalt i Stamboken, så fotot behövs inte.",
            },
          ],
        },
      ],
    });
    render(await MinaInskickPage());
    const card = document.querySelector("#arende-12")!;
    expect(card.textContent).toContain("Delvis avfärdat");
    expect(card.textContent).not.toContain("Klart");
    expect(card.textContent).toContain("Inlagd: G1-2512");
    expect(
      screen.getByText(
        "Intyg 2: Avfärdat. Intyget finns redan digitalt i Stamboken, så fotot behövs inte.",
      ),
    ).toBeTruthy();
  });

  it("shows the notice and an empty list when the demo API is missing", async () => {
    mode = "demo";
    vi.stubEnv("API_TEST_INTERNAL_URL", undefined);
    render(await MinaInskickPage());
    expect(screen.getByText(demoMessage)).toBeTruthy();
    expect(screen.getByText(/Här ser du de intyg/)).toBeTruthy();
    expect(api).not.toHaveBeenCalled();
    expect(markUploadsSeen).not.toHaveBeenCalled();
  });
});
