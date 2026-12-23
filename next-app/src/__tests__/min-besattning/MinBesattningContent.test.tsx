import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@/i18n";
import { ApiError } from "@/lib/api";
import type { DeleteBreedingOptions } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

const actions = vi.hoisted(() => ({
  registerBreeding: vi.fn(),
  registerBirth: vi.fn(),
  updateBreeding: vi.fn(),
  confirmLitterCount: vi.fn(),
  fetchApi: vi.fn(async (): Promise<unknown> => ({})),
  refresh: vi.fn(),
  showSnackbar: vi.fn(),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<object>()),
  fetchApi: actions.fetchApi,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/actions",
  async (original) => ({ ...(await original<object>()), ...actions }),
);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: actions.refresh }),
  useSearchParams: () =>
    new URLSearchParams(window.location.search || "tab=breeding"),
}));
const userState = vi.hoisted(() => ({
  user: { is_owner: ["G9001"] } as Record<string, unknown>,
}));
vi.mock("@/lib/user-context", () => ({
  useUser: () => userState.user,
}));
// Its own tests: shell/ModeSwitch.test.tsx.
vi.mock("@/components/shell/ModeSwitch.client", () => ({
  ModeSwitchButton: ({ to }: { to: string }) => (
    <button type="button">Byt till {to}</button>
  ),
}));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ addNotification: vi.fn() }),
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: actions.showSnackbar }),
}));
// The tab under test sends one litter: born 10 June, the mating put on 10 May
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/KullarTab", () => ({
  default: ({
    onLitterSubmit,
    onDeleteBreeding,
    litterNote,
  }: {
    onLitterSubmit: (d: unknown) => void;
    onDeleteBreeding: (id: number, options: DeleteBreedingOptions) => void;
    litterNote?: string | null;
  }) => (
    <>
      {litterNote && <p role="alert">{litterNote}</p>}
      <button
        onClick={() =>
          onDeleteBreeding(77, {
            roster: 2,
            mating: "keep",
            born: "2025-06-10",
          })
        }
      >
        Ta bort kullen
      </button>
      <button onClick={() => onDeleteBreeding(77, { onlyOpen: true })}>
        Ta bort parningen
      </button>
      <button
        type="button"
        onClick={() =>
          onLitterSubmit({
            mother: "G9001-2101",
            father: "G9002-2005",
            birthDate: "2025-06-10",
            breedingDate: "2025-05-10",
            totalBorn: 5,
            aliveAt6w: 4,
            birthNotes: "",
            breedingHerd: "G9001",
          })
        }
      >
        Spara kullen
      </button>
    </>
  ),
}));
for (const tab of ["OversiktTab", "KaninerTab", "SlakttradTab"])
  vi.doMock(`@/app/(app)/stamboken/(dashboard)/min-besattning/${tab}`, () => ({
    default: () => null,
  }));

const { default: MinBesattningContent } = await import(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/min-besattning-content"
);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  userState.user = { is_owner: ["G9001"] };
  window.history.replaceState(null, "", "/");
});

it("confirms the undone registration once and keeps the selected herd in the URL", () => {
  window.history.replaceState(
    null,
    "",
    "/stamboken/min-besattning?herd=G9001&angrad=G9001-2613",
  );
  render(
    <MinBesattningContent
      herd={{ herd: "G9001", individuals: [] }}
      breedings={[]}
      herdNumber="G9001"
      initialTab={null}
    />,
  );
  expect(actions.showSnackbar).toHaveBeenCalledWith(
    "Registreringen av G9001-2613 är ångrad.",
    "success",
  );
  expect(actions.showSnackbar).toHaveBeenCalledOnce();
  expect(window.location.search).toBe("?herd=G9001");
});

describe("a herd that does not exist or is not accessible (#398)", () => {
  it("says so plainly and links back to Min besättning, with no retry", () => {
    render(
      <MinBesattningContent
        herd={null}
        breedings={null}
        herdNumber="G404"
        initialTab={null}
      />,
    );
    expect(
      screen.getByText(/finns inte, eller så har du inte tillgång till den/),
    ).toBeInTheDocument();
    expect(screen.queryByText("Ett fel uppstod", { exact: false })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Försök igen" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Till Min besättning" }),
    ).toHaveAttribute("href", "/stamboken/min-besattning");
  });

  it("shows the error and a retry button when the fetch failed", () => {
    render(
      <MinBesattningContent
        herd={null}
        breedings={null}
        herdNumber="G9001"
        initialTab={null}
        herdFetchFailed
      />,
    );
    expect(
      screen.getByText("Ett fel uppstod", { exact: false }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Försök igen" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/finns inte, eller så har du/)).toBeNull();
  });
});

describe("the herd switcher (#398)", () => {
  it("marks inactive herds", () => {
    userState.user = {
      is_owner: ["G9001", "G9002"],
      inactive_herds: ["G9002"],
    };
    render(
      <MinBesattningContent
        herd={{ herd: "G9001", individuals: [] }}
        breedings={[]}
        herdNumber="G9001"
        initialTab={null}
      />,
    );
    expect(screen.getByRole("link", { name: "G9002 (inaktiv)" })).toBeVisible();
    expect(screen.getByRole("link", { name: "G9001" })).toBeVisible();
  });
});

// #690
it.each([
  ["the member's own herd", { is_owner: ["G9001"] }, true],
  ["another member's herd", { is_owner: ["G9002"] }, false],
  [
    "a herd of the managed genebank",
    { is_owner: null, is_manager: [1] },
    false,
  ],
])("has the way to testmiljön on %s: %s", (_, user, shown) => {
  userState.user = user;
  render(
    <MinBesattningContent
      herd={{ herd: "G9001", individuals: [], genebank: 1 }}
      breedings={[]}
      herdNumber="G9001"
      initialTab={null}
    />,
  );
  expect(!!screen.queryByRole("button", { name: "Byt till demo" })).toBe(shown);
});

describe("deleting a litter from Kullar och parningar", () => {
  const remove = (name = "Ta bort kullen") => {
    render(
      <MinBesattningContent
        herd={{ herd: "G9001", individuals: [] }}
        breedings={[]}
        herdNumber="G9001"
        initialTab="breeding"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name }));
  };

  it("passes the confirmed count and tells the breeder the mating is open again", async () => {
    remove();
    expect(actions.fetchApi).toHaveBeenCalledWith(
      "/v2/breeding/77?roster=2&mating=keep&born=2025-06-10",
      {
        expectedMode: "prod",
        method: "DELETE",
      },
    );
    await vi.waitFor(() =>
      expect(actions.showSnackbar).toHaveBeenCalledWith(
        "Kullen är borttagen. Parningen väntar på kull igen.",
        "success",
      ),
    );
  });

  it("shows the roster_changed detail and reloads the list", async () => {
    const error =
      "Kullen har ändrats sedan du fick frågan. Sidan laddas om, titta igen och försök på nytt.";
    actions.fetchApi.mockRejectedValueOnce(
      new ApiError({ detail: error, title: "roster_changed", status: 409 }),
    );
    remove();
    await vi.waitFor(() =>
      expect(actions.showSnackbar).toHaveBeenCalledWith(error, "error"),
    );
    expect(actions.refresh).toHaveBeenCalledOnce();
  });

  it("deletes only an open mating and refreshes when a birth was recorded", async () => {
    const error = "Kullen har en registrerad födsel och tas inte bort.";
    actions.fetchApi.mockRejectedValueOnce(
      new ApiError({ detail: error, title: "has_birth", status: 409 }),
    );
    remove("Ta bort parningen");
    expect(actions.fetchApi).toHaveBeenCalledWith(
      "/v2/breeding/77?only_open=1",
      {
        expectedMode: "prod",
        method: "DELETE",
      },
    );
    await vi.waitFor(() =>
      expect(actions.showSnackbar).toHaveBeenCalledWith(error, "error"),
    );
    expect(actions.refresh).toHaveBeenCalledOnce();
  });
});

describe("+ Ny kull when the birth is refused (#352)", () => {
  it("removes the mating it just created, so it cannot block the real one", async () => {
    actions.registerBreeding.mockResolvedValue({
      success: true,
      data: { id: 77 },
    });
    actions.registerBirth.mockResolvedValue({
      success: false,
      error: "Honan har en parning 2025-06-01 inom dräktighetstiden",
    });
    render(
      <MinBesattningContent
        herd={{ herd: "G9001", individuals: [] }}
        breedings={[]}
        herdNumber="G9001"
        initialTab="breeding"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Spara kullen" }),
    );
    await vi.waitFor(() =>
      expect(actions.fetchApi).toHaveBeenCalledWith(
        "/v2/breeding/77?only_open=1",
        {
          expectedMode: "prod",
          method: "DELETE",
        },
      ),
    );
  });

  it("leaves a mating that was there before", async () => {
    actions.registerBirth.mockResolvedValue({ success: false, error: "Nej" });
    render(
      <MinBesattningContent
        herd={{ herd: "G9001", individuals: [] }}
        breedings={[
          {
            id: 12,
            mother: "G9001-2101",
            father: "G9002-2005",
            breed_date: "2025-05-08",
            birth_date: null,
          },
        ]}
        herdNumber="G9001"
        initialTab="breeding"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Spara kullen" }),
    );
    await vi.waitFor(() => expect(actions.registerBirth).toHaveBeenCalled());
    expect(actions.registerBreeding).not.toHaveBeenCalled();
    expect(actions.fetchApi).not.toHaveBeenCalled();
  });
});

describe("+ Ny kull of a doe bought pregnant (#355)", () => {
  const openForm = () =>
    render(
      <MinBesattningContent
        herd={{ herd: "G9001", individuals: [] }}
        breedings={[]}
        herdNumber="G9001"
        initialTab="breeding"
      />,
    );
  const save = async () => {
    actions.registerBirth.mockResolvedValue({ success: true, data: {} });
    openForm();
    fireEvent.click(
      await screen.findByRole("button", { name: "Spara kullen" }),
    );
    await vi.waitFor(() => expect(actions.registerBirth).toHaveBeenCalled());
  };
  const open_mating = { id: 91, breed_date: "2025-05-11" };

  it("registers the birth on the seller's mating the server names", async () => {
    actions.fetchApi.mockResolvedValueOnce({ open_mating });
    await save();
    expect(actions.fetchApi).toHaveBeenCalledWith(
      "/v2/individual/suggest-number?mother=G9001-2101&father=G9002-2005&birth_date=2025-06-10",
    );
    expect(actions.registerBreeding).not.toHaveBeenCalled();
    expect(actions.registerBirth.mock.calls[0][0]).toBe(91);
  });

  it.each([
    ["no litter number fits", "litter_order_conflict", 409],
    ["the litter is too young for its rabbits", "too_young", 422],
  ])("does so when %s, too", async (_, title, status) => {
    actions.fetchApi.mockRejectedValueOnce(
      new ApiError({
        detail: "Nej",
        title,
        status,
        extensions: { open_mating },
      }),
    );
    await save();
    expect(actions.registerBreeding).not.toHaveBeenCalled();
    expect(actions.registerBirth.mock.calls[0][0]).toBe(91);
  });

  it("says who can move the mating of a doe sold twice, and writes nothing", async () => {
    const detail =
      "Parningen 2025-05-11 är registrerad i besättning G9003. Kontakta genbanksansvarig.";
    actions.fetchApi.mockRejectedValueOnce(
      new ApiError({ detail, title: "mating_in_other_herd", status: 409 }),
    );
    openForm();
    fireEvent.click(
      await screen.findByRole("button", { name: "Spara kullen" }),
    );
    await vi.waitFor(() =>
      expect(actions.showSnackbar).toHaveBeenCalledWith(detail, "error"),
    );
    expect(actions.registerBreeding).not.toHaveBeenCalled();
    expect(actions.registerBirth).not.toHaveBeenCalled();
  });

  it("creates the mating as before when the server names none", async () => {
    actions.fetchApi.mockResolvedValueOnce({ suggested: "G9001-2511" });
    actions.registerBreeding.mockResolvedValue({
      success: true,
      data: { id: 92 },
    });
    await save();
    expect(actions.registerBirth.mock.calls[0][0]).toBe(92);
  });
});

describe("+ Ny kull less than 31 days after the doe's last litter", () => {
  it("puts the mating on the day she kindled, not inside that gestation", async () => {
    actions.registerBreeding.mockResolvedValue({
      success: true,
      data: { id: 78 },
    });
    actions.registerBirth.mockResolvedValue({ success: true, data: {} });
    render(
      <MinBesattningContent
        herd={{ herd: "G9001", individuals: [] }}
        breedings={[
          {
            id: 11,
            mother: "G9001-2101",
            father: "G9002-2005",
            breed_date: "2025-04-13",
            birth_date: "2025-05-14",
          },
          // another doe's litter does not move the mating
          {
            id: 13,
            mother: "G9001-2102",
            father: "G9002-2005",
            breed_date: "2025-04-19",
            birth_date: "2025-05-20",
          },
        ]}
        herdNumber="G9001"
        initialTab="breeding"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Spara kullen" }),
    );
    await vi.waitFor(() =>
      expect(actions.registerBreeding).toHaveBeenCalledWith(
        expect.objectContaining({ mother: "G9001-2101", date: "2025-05-14" }),
        "prod",
      ),
    );
  });
});

describe("+ Ny kull when no litter number fits the birth order (#518)", () => {
  const show = () =>
    render(
      <MinBesattningContent
        herd={{ herd: "G9001", individuals: [] }}
        breedings={[
          {
            id: 12,
            mother: "G9001-2101",
            father: "G9002-2005",
            breed_date: "2025-05-08",
            birth_date: null,
          },
        ]}
        herdNumber="G9001"
        initialTab="breeding"
      />,
    );

  it("says which number the litter got, why, and that Numrera om puts it right", async () => {
    actions.registerBirth.mockResolvedValue({
      success: true,
      data: {
        litter_number: 4,
        litter_number_conflicts: [{ reason: "litter_order" }],
      },
    });
    show();
    fireEvent.click(
      await screen.findByRole("button", { name: "Spara kullen" }),
    );
    const note = await screen.findByRole("alert");
    expect(note.textContent).toContain("Kullen fick kull 4.");
    expect(note.textContent).toContain("Inget ledigt kullnummer passar");
    expect(note.textContent).toContain("Numrera om");
  });

  it("says nothing when the number follows the birth order", async () => {
    actions.registerBirth.mockResolvedValue({
      success: true,
      data: { litter_number: 1 },
    });
    show();
    fireEvent.click(
      await screen.findByRole("button", { name: "Spara kullen" }),
    );
    await vi.waitFor(() => expect(actions.registerBirth).toHaveBeenCalled());
    await screen.findByRole("button", { name: "Spara kullen" }).catch(() => {});
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("another member's herd (#594)", () => {
  const herd = { herd: "G1", genebank: 1, individuals: [] };
  const show = (tab: string) => {
    window.history.replaceState(
      null,
      "",
      `/stamboken/min-besattning?herd=G1&tab=${tab}`,
    );
    render(
      <MinBesattningContent
        herd={herd}
        breedings={[]}
        herdNumber="G1"
        initialTab={tab}
      />,
    );
  };

  it("has no breeding tab, also when the address asks for it", () => {
    show("breeding");
    expect(screen.queryByRole("tab", { name: /Kullar/ })).toBeNull();
    expect(screen.queryByText("Spara kullen")).toBeNull();
    expect(screen.getByRole("heading", { name: "Besättningen" })).toBeDefined();
  });

  it("keeps the tab for the genebank manager", () => {
    userState.user = { is_owner: null, is_manager: [1] };
    show("breeding");
    expect(screen.getByRole("tab", { name: /Kullar/ })).toBeDefined();
    expect(screen.getByText("Spara kullen")).toBeDefined();
  });
});
