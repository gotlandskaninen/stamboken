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

const { requireHerdAdmin, redirect } = vi.hoisted(() => ({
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

describe("PhotoList", () => {
  it("shows the photo, whose it is and how to download it", () => {
    render(<PhotoList photos={[photo]} />);
    expect(screen.getByRole("img")).toHaveAttribute(
      "src",
      `/api/v2/foton/${photo.id}/stor`,
    );
    expect(screen.getByRole("img")).toHaveAccessibleName("Testnamn G1-2111");
    expect(screen.getByText("Viltgrå · 2026-12-01")).toBeInTheDocument();
    expect(screen.getByText("Foto: Testfotografen")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ladda ned" })).toHaveAttribute(
      "href",
      `/api/v2/foton/${photo.id}/original`,
    );
    expect(screen.queryByText(SMALL)).toBeNull();
    // 44 px: the small button is 36
    expect(screen.getByRole("button", { name: WITHDRAW })).not.toHaveClass(
      "sb-btn-sm",
    );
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
  });

  it("takes the permission back only after saying what happens", async () => {
    vi.mocked(fetchApi).mockResolvedValue(undefined);
    render(<PhotoList photos={[photo]} />);
    fireEvent.click(screen.getByRole("button", { name: WITHDRAW }));
    expect(fetchApi).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        "Bilden försvinner från den här sidan. Det som redan är tryckt finns kvar.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: WITHDRAW }));
    await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(1));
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
