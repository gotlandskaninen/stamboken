import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { revalidatePath } from "next/cache";
import { ApiError, fetchApi } from "@/lib/api";
import BilderPage from "@/app/(app)/stamboken/(dashboard)/admin/bilder/page";
import {
  PhotoList,
  type Photo,
} from "@/app/(app)/stamboken/(dashboard)/admin/bilder/PhotoList";
import { withdrawPermission } from "@/app/(app)/stamboken/(dashboard)/admin/bilder/actions";

const { requireHerdAdmin, redirect, downloadExport } = vi.hoisted(() => ({
  downloadExport: vi.fn(),
  requireHerdAdmin: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect ${to}`);
  }),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, fetchApi: vi.fn() };
});
vi.mock("@/app/(app)/stamboken/(dashboard)/admin/_lib/requireAdmin", () => ({
  requireHerdAdmin,
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/admin/_lib/requireAdminProdMode",
  () => ({ requireAdminProdMode: vi.fn() }),
);
vi.mock("@/components/genetics/workList", () => ({ downloadExport }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect }));

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

const photo: Photo = {
  id: "11111111-1111-1111-1111-111111111111",
  number: "G1-2111",
  name: "Testnamn",
  color: "Viltgrå",
  photographer: "Testfotografen",
  date: "2026-12-01",
  large: true,
};
const SMALL =
  "Bilden finns bara i mindre format och kan vara för liten för tryck.";
const WITHDRAW = "Ta tillbaka tillåtelsen";

const other: Photo = {
  ...photo,
  id: "22222222-2222-2222-2222-222222222222",
};
const WITHDRAW_1 = "Ta tillbaka tillåtelsen för bild 1, Testnamn G1-2111";
const DOWNLOAD_1 = "Ladda ned bild 1, Testnamn G1-2111";
const open = () =>
  fireEvent.click(screen.getByRole("button", { name: WITHDRAW_1 }));
const confirm = () =>
  fireEvent.click(screen.getByRole("button", { name: WITHDRAW }));

describe("PhotoList", () => {
  it("shows the small photo and whose it is", () => {
    render(<PhotoList photos={[photo]} />);
    expect(screen.getByRole("img")).toHaveAttribute(
      "src",
      `/api/v2/foton/${photo.id}/liten`,
    );
    expect(screen.getByText("Viltgrå · 2026-12-01")).toBeInTheDocument();
    expect(screen.getByText("Foto: Testfotografen")).toBeInTheDocument();
    expect(screen.queryByText(SMALL)).toBeNull();
    // 44 px: the small button is 36
    expect(screen.getByRole("button", { name: WITHDRAW_1 })).not.toHaveClass(
      "sb-btn-sm",
    );
  });

  it("tells two photos of one rabbit apart", () => {
    render(<PhotoList photos={[photo, other]} />);
    expect(
      screen.getAllByRole("img").map((i) => i.getAttribute("alt")),
    ).toEqual(["Testnamn G1-2111, bild 1", "Testnamn G1-2111, bild 2"]);
    const names = screen
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));
    expect(new Set(names).size).toBe(4);
  });

  it("says when only the smaller format exists", () => {
    render(<PhotoList photos={[{ ...photo, large: false }]} />);
    expect(screen.getByText(SMALL)).toBeInTheDocument();
  });

  it("copes without a name, a colour and a photographer", () => {
    render(
      <PhotoList
        photos={[{ ...photo, name: null, color: null, photographer: null }]}
      />,
    );
    expect(screen.getByRole("heading")).toHaveTextContent(/^G1-2111$/);
    expect(screen.getByText("2026-12-01")).toBeInTheDocument();
    expect(screen.getByText("Fotograf ej angiven")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Ta tillbaka/ }));
    expect(
      screen.getByText("Ta tillbaka tillåtelsen för bilden på G1-2111?"),
    ).toBeInTheDocument();
  });

  it("downloads with the server's reason for a refusal on the card", async () => {
    downloadExport.mockResolvedValue("Exporten går inte här.");
    render(<PhotoList photos={[photo]} />);
    expect(downloadExport).not.toHaveBeenCalled(); // every fetch is logged
    fireEvent.click(screen.getByRole("button", { name: DOWNLOAD_1 }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Exporten går inte här.",
    );
    expect(downloadExport).toHaveBeenCalledWith(
      `/api/v2/foton/${photo.id}/original`,
    );
  });

  it("says what is lost before it takes the permission back", () => {
    render(<PhotoList photos={[photo]} />);
    open();
    expect(fetchApi).not.toHaveBeenCalled();
    expect(
      screen.getByText("Ta tillbaka tillåtelsen för bilden på Testnamn?"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Föreningen får då inte använda bilden mer, och den stora versionen raderas. Det går inte att ångra här.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Bilden ligger kvar på kaninens sida. Det som redan är tryckt finns kvar.",
      ),
    ).toBeInTheDocument();
  });

  it("promises no loss of a large format that is not there, and keeps its text while it closes", () => {
    render(<PhotoList photos={[{ ...photo, large: false }]} />);
    open();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("inte använda bilden mer. Det går inte");
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(dialog).toHaveTextContent("för bilden på Testnamn?");
  });

  it("shows a failed withdrawal in the dialog, also when the card is gone", async () => {
    vi.mocked(fetchApi).mockRejectedValue(
      new ApiError({ status: 404, title: "x", detail: "Bilden finns inte." }),
    );
    const view = render(<PhotoList photos={[photo]} />);
    open();
    confirm();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Bilden finns inte.");
    expect(screen.getByRole("dialog")).toContainElement(alert);
    view.rerender(<PhotoList photos={[]} />); // the reloaded list
    expect(screen.getByRole("dialog")).toHaveTextContent("Bilden finns inte.");
  });

  it("moves focus to what happened once the card is gone", async () => {
    vi.mocked(fetchApi).mockResolvedValue(undefined);
    const view = render(<PhotoList photos={[photo]} />);
    open();
    confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    view.rerender(<PhotoList photos={[]} />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(
      "Tillåtelsen för bilden på Testnamn är borttagen.",
    );
    expect(status).toHaveFocus();
  });

  it("says why it is empty", () => {
    render(<PhotoList photos={[]} />);
    expect(screen.getByText(/har kryssat i rutan/)).toBeInTheDocument();
  });
});

describe("withdrawPermission", () => {
  it("unticks in production and reloads the page", async () => {
    vi.mocked(fetchApi).mockResolvedValue(undefined);
    await withdrawPermission(photo.id);
    expect(fetchApi).toHaveBeenCalledWith(`/v2/foton/${photo.id}`, {
      method: "PATCH",
      body: JSON.stringify({ allowed: false }),
      forceProd: true,
    });
    expect(revalidatePath).toHaveBeenCalledWith("/stamboken/admin/bilder");
  });

  it("reloads the list when the photo is gone, not on other failures", async () => {
    for (const [status, reloads] of [
      [404, 1],
      [500, 0],
    ]) {
      vi.mocked(revalidatePath).mockClear();
      vi.mocked(fetchApi).mockRejectedValue(
        new ApiError({ status, title: "x", detail: "y" }),
      );
      await withdrawPermission(photo.id);
      expect(revalidatePath).toHaveBeenCalledTimes(reloads);
    }
  });

  it("hands the API's refusal to the page", async () => {
    vi.mocked(fetchApi).mockRejectedValue(
      new ApiError({ status: 404, title: "x", detail: "Bilden finns inte." }),
    );
    expect(await withdrawPermission(photo.id)).toEqual({
      error: "Bilden finns inte.",
    });
  });
});

describe("BilderPage", () => {
  const genebanks = [
    { id: 1, name: "Gotlandskaninen" },
    { id: 2, name: "Mellerudskaninen" },
  ];
  const answer = (total: number) =>
    vi
      .mocked(fetchApi)
      .mockImplementation(async (path: string) =>
        path === "/genebanks"
          ? { genebanks }
          : { photos: total ? [photo] : [], total, per_page: 48 },
      );
  const page = async (sp: Record<string, string> = {}) =>
    render(await BilderPage({ searchParams: Promise.resolve(sp) }));

  it("shows a manager their own genebank, whatever the address says", async () => {
    requireHerdAdmin.mockResolvedValue({ is_admin: false, is_manager: [2] });
    answer(1);
    await page({ genebank: "1" });
    expect(fetchApi).toHaveBeenCalledWith(
      "/v2/foton/tillatna?genebank=2&sida=1",
      { forceProd: true },
    );
    expect(screen.queryByRole("link", { name: "Gotlandskaninen" })).toBeNull();
    expect(screen.getByText(/i Koharen/)).toBeInTheDocument();
  });

  it("lets an admin choose the genebank and turn the page", async () => {
    requireHerdAdmin.mockResolvedValue({ is_admin: true, is_manager: null });
    answer(100);
    await page({ genebank: "2", sida: "2" });
    expect(fetchApi).toHaveBeenCalledWith(
      "/v2/foton/tillatna?genebank=2&sida=2",
      { forceProd: true },
    );
    expect(
      screen.getByRole("link", { name: "Mellerudskaninen" }),
    ).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Nästa" })).toHaveAttribute(
      "href",
      "/stamboken/admin/bilder?genebank=2&sida=3",
    );
    expect(screen.getByRole("link", { name: "Föregående" })).toHaveAttribute(
      "href",
      "/stamboken/admin/bilder?genebank=2&sida=1",
    );
    expect(screen.getByText("Sida 2 av 3")).toBeInTheDocument();
  });

  it("goes back to the last page when the page is gone", async () => {
    requireHerdAdmin.mockResolvedValue({ is_admin: true, is_manager: null });
    answer(48);
    await expect(page({ sida: "2" })).rejects.toThrow(
      "redirect /stamboken/admin/bilder?genebank=1&sida=1",
    );
  });
});

it("a litter's photo has no number, and stays on the litter", () => {
  render(
    <PhotoList
      photos={[
        {
          ...photo,
          number: null,
          breeding_id: 12,
          name: "Kull efter Alva och Bertil",
          color: null,
        },
      ]}
    />,
  );
  expect(
    screen.getByRole("heading", { name: "Kull efter Alva och Bertil" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /^Ta tillbaka/ }));
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "Bilden ligger kvar på kullen.",
  );
});
