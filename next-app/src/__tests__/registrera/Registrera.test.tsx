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

const { requireUser, notFound, fetchApi, push, sent, queue } = vi.hoisted(
  () => ({
    requireUser: vi.fn(),
    notFound: vi.fn(() => {
      throw new Error("notFound");
    }),
    fetchApi: vi.fn(),
    push: vi.fn(),
    sent: { itemId: 15 as number | null },
    // What /v2/inkorg/notiser/antal and /v2/inkorg say about the user.
    queue: { works: true, mine: [1] as number[] },
  }),
);

vi.mock("@/lib/auth", () => ({ requireUser }));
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
  default:
    () =>
    (p: { herdId: string; genebankId: number; withoutPhotoReason: string }) => (
      <div role="dialog">
        Lägg till kanin i {p.herdId}, genbank {p.genebankId}:{" "}
        {p.withoutPhotoReason}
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
  queue.works = true;
  queue.mine = [1];
  fetchApi.mockImplementation(async (path: string) => {
    if (path === "/v2/inkorg/notiser/antal")
      return { unread: 0, works_in_queue: queue.works };
    if (path === "/v2/inkorg?limit=1") return { my_genebanks: queue.mine };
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

const choose = async (label: string) => {
  fireEvent.change(screen.getByRole("combobox", { name: "Besättning" }), {
    target: { value: label.slice(0, 1) },
  });
  fireEvent.click(await screen.findByText(label));
};

describe("Registrera kanin, the page", () => {
  it("is not found for someone who does not work in the queue (a matrikel admin)", async () => {
    requireUser.mockResolvedValue(user({ is_matrikel_admin: true }));
    queue.works = false;
    await expect(RegistreraPage()).rejects.toThrow("notFound");
    expect(fetchApi).not.toHaveBeenCalledWith("/genebanks");
  });

  it("says so when no herd could be fetched", async () => {
    requireUser.mockResolvedValue(user({ is_manager: [1] }));
    const answer = fetchApi.getMockImplementation()!;
    fetchApi.mockImplementation(async (path: string) =>
      path === "/genebanks" ? Promise.reject(new Error("down")) : answer(path),
    );
    render(await RegistreraPage());
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Det gick inte att hämta besättningarna.",
    );
  });

  it("offers a manager the herds of her genebank, without GX1", async () => {
    requireUser.mockResolvedValue(user({ is_manager: [1] }));
    render(await RegistreraPage());
    expect(fetchApi).not.toHaveBeenCalledWith("/v2/genebank/2/herds");
    expect(options()).toEqual(["G1"]);
  });

  it("offers an admin every genebank's herds", async () => {
    requireUser.mockResolvedValue(user({ is_admin: true }));
    render(await RegistreraPage());
    expect(fetchApi).not.toHaveBeenCalledWith("/v2/inkorg?limit=1");
    expect(options()).toEqual(["G1", "M1"]);
  });

  it("offers a helper the photo only: the API registers without one for managers and admins", async () => {
    requireUser.mockResolvedValue(user({}));
    queue.mine = [2];
    render(await RegistreraPage());
    expect(options()).toEqual(["M1"]);
    await choose("M1");
    expect(
      screen.getByRole("button", { name: "Skicka för M1" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Registrera utan foto" }),
    ).toBeNull();
  });

  it("offers utan foto only where the user is the manager, not where she helps", async () => {
    requireUser.mockResolvedValue(user({ is_manager: [1] }));
    queue.mine = [1, 2];
    render(await RegistreraPage());
    expect(options()).toEqual(["G1", "M1"]);
    await choose("G1");
    expect(
      screen.getByRole("button", { name: "Registrera utan foto" }),
    ).toBeInTheDocument();
    expect(options()).toContain("M1");
    fireEvent.click(screen.getByRole("option", { name: "M1" }));
    expect(
      screen.getByRole("button", { name: "Skicka för M1" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Registrera utan foto" }),
    ).toBeNull();
  });
});

describe("Registrera kanin, the choice", () => {
  it("opens the work view of the uploaded item", async () => {
    render(
      <RegisterChoice
        herds={[herd("G1"), herd("M1", 2)]}
        withoutPhotoIn={[1, 2]}
      />,
    );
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
    render(<RegisterChoice herds={[herd("G1")]} withoutPhotoIn={[1]} />);
    await choose("G1");
    fireEvent.click(screen.getByRole("button", { name: "Börja skicka" }));
    expect(screen.getByRole("combobox", { name: "Besättning" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Registrera utan foto" }),
    ).toBeDisabled();
  });

  it("without a photo asks why, then opens + Lägg till kanin with the reason", async () => {
    render(<RegisterChoice herds={[herd("M1", 2)]} withoutPhotoIn={[2]} />);
    await choose("M1");
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera utan foto" }),
    );
    const go = screen.getByRole("button", {
      name: "Fortsätt till registreringen",
    });
    const why = screen.getByLabelText("Varför finns inget foto av intyget?");
    fireEvent.change(why, { target: { value: "   " } });
    expect(go).toBeDisabled();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.change(why, { target: { value: " Pappret finns inte kvar " } });
    fireEvent.click(go);
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Lägg till kanin i M1, genbank 2: Pappret finns inte kvar",
    );
  });
});
