import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { UserContext } from "@/lib/user-context";

const { getUser, notFound, fetchApi, push, sent } = vi.hoisted(() => ({
  getUser: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("notFound");
  }),
  fetchApi: vi.fn(),
  push: vi.fn(),
  sent: { itemId: 15 as number | null },
}));

vi.mock("@/lib/auth", () => ({ getUser }));
vi.mock("@/lib/api", () => ({ fetchApi }));
vi.mock("next/navigation", () => ({ notFound, useRouter: () => ({ push }) }));
vi.mock("@/components/shell/Masthead", () => ({ Masthead: () => null }));
// The upload itself is UploadForm's (its own tests): here only what follows it.
vi.mock("@/app/(app)/stamboken/(dashboard)/inskick/ny/UploadForm", () => ({
  UploadForm: ({
    herds,
    onSent,
    onPending,
  }: {
    herds: string[];
    onSent: (id: number | null) => Promise<void>;
    onPending: (pending: boolean) => void;
  }) => (
    <>
      <button type="button" onClick={() => onSent(sent.itemId)}>
        Skicka för {herds[0]}
      </button>
      <button type="button" onClick={() => onPending(true)}>
        Börja skicka
      </button>
    </>
  ),
}));
vi.mock("next/dynamic", () => ({
  default: () => (p: { herdId: string; genebankId: number }) => (
    <div role="dialog">
      Lägg till kanin i {p.herdId}, genbank {p.genebankId}
    </div>
  ),
}));

import RegistreraPage from "@/app/(app)/stamboken/(dashboard)/registrera/page";
import { RegisterChoice } from "@/app/(app)/stamboken/(dashboard)/registrera/RegisterChoice";

const user = (over: Partial<UserContext>) =>
  ({
    is_admin: false,
    is_manager: null,
    is_owner: null,
    is_matrikel_admin: false,
    ...over,
  }) as unknown as UserContext;

const herd = (code: string, genebank_id = 1) => ({
  herd: code,
  herd_name: null,
  is_active: true,
  genebank_id,
});

beforeEach(() => {
  vi.clearAllMocks();
  sent.itemId = 15;
  fetchApi.mockImplementation(async (path: string) => {
    if (path === "/genebanks") return { genebanks: [{ id: 1 }, { id: 2 }] };
    const id = Number(path.split("/")[3]);
    const codes = id === 1 ? ["G1", "GX1"] : ["M1", "MX1"];
    return {
      herds: codes.map((c) => ({ herd: c, herd_name: null, is_active: true })),
    };
  });
});
afterEach(cleanup);

function options() {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Besättning" }), {
    key: "ArrowDown",
  });
  return screen.getAllByRole("option").map((o) => o.textContent);
}

describe("Registrera kanin, the page", () => {
  it("says so when no herd could be fetched", async () => {
    getUser.mockResolvedValue(user({ is_manager: [1] }));
    fetchApi.mockRejectedValue(new Error("API down"));
    render(await RegistreraPage());
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Det gick inte att hämta besättningarna.",
    );
  });

  it("is not found for a matrikel admin without a genebank", async () => {
    getUser.mockResolvedValue(user({ is_matrikel_admin: true }));
    await expect(RegistreraPage()).rejects.toThrow("notFound");
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("offers a manager the herds of her genebank, without GX1", async () => {
    getUser.mockResolvedValue(user({ is_manager: [1] }));
    render(await RegistreraPage());
    expect(fetchApi).not.toHaveBeenCalledWith("/v2/genebank/2/herds");
    expect(options()).toEqual(["G1"]);
  });

  it("offers an admin every genebank's herds", async () => {
    getUser.mockResolvedValue(user({ is_admin: true }));
    render(await RegistreraPage());
    expect(options()).toEqual(["G1", "M1"]);
  });
});

describe("Registrera kanin, the choice", () => {
  const choose = async (label: string) => {
    fireEvent.change(screen.getByRole("combobox", { name: "Besättning" }), {
      target: { value: label.slice(0, 1) },
    });
    fireEvent.click(await screen.findByText(label));
  };

  it("opens the work view of the uploaded item", async () => {
    render(<RegisterChoice herds={[herd("G1"), herd("M1", 2)]} />);
    expect(
      screen.queryByText("Fotografera eller ladda upp intyget"),
    ).toBeNull();
    await choose("M1");
    fireEvent.click(screen.getByRole("button", { name: "Skicka för M1" }));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/stamboken/inkorg/15"),
    );
  });

  it("locks the herd and Registrera utan foto while a send runs", async () => {
    render(<RegisterChoice herds={[herd("G1")]} />);
    await choose("G1");
    fireEvent.click(screen.getByRole("button", { name: "Börja skicka" }));
    expect(screen.getByRole("combobox", { name: "Besättning" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Registrera utan foto" }),
    ).toBeDisabled();
  });

  it("without a photo opens the form of + Lägg till kanin for the herd", async () => {
    render(<RegisterChoice herds={[herd("M1", 2)]} />);
    await choose("M1");
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera utan foto" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Lägg till kanin i M1, genbank 2",
    );
  });
});
