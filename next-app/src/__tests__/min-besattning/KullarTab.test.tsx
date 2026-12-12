import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/components/herd/LitterRegistrationForm", () => ({
  LitterRegistrationForm: () => <form aria-label="Registrera kull" />,
}));
vi.mock("@/components/herd/MatingRegistrationForm", () => ({
  MatingRegistrationForm: () => <form aria-label="Ny parning" />,
}));
vi.mock("@/components/herd/BreedingList", () => ({
  BreedingList: ({ canRenumber }: { canRenumber?: boolean }) => (
    <ul aria-label="Kullar" data-renumber={String(canRenumber)} />
  ),
}));
const nobody = { is_admin: false, is_manager: null, is_owner: null };
const userNow = vi.hoisted(() => ({ value: {} as object }));
vi.mock("@/lib/user-context", () => ({ useUser: () => userNow.value }));

import KullarTab from "@/app/(app)/stamboken/(dashboard)/min-besattning/KullarTab";

beforeEach(() => {
  userNow.value = nobody;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderTab = (breedings: any[] | null) =>
  render(
    <KullarTab
      breedings={breedings}
      userHerdId="G9001"
      genebankId={1}
      showLitterForm
      showMatingForm={false}
      isSubmittingLitter={false}
      isSubmittingMating={false}
      deletingBreedingId={null}
      onShowLitterForm={vi.fn()}
      onShowMatingForm={vi.fn()}
      onLitterSubmit={vi.fn()}
      onMatingSubmit={vi.fn()}
      onDeleteBreeding={vi.fn()}
      onRegisterBirth={vi.fn()}
      onUpdateBreeding={vi.fn()}
    />,
  );

describe("KullarTab without the list of breedings", () => {
  it("offers to try again instead of a form that would add a second mating", () => {
    renderTab(null);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Kullar och parningar kunde inte hämtas",
    );
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows the form when the list came, even empty", () => {
    renderTab([]);
    expect(
      screen.getByRole("form", { name: "Registrera kull" }),
    ).toBeInTheDocument();
  });
});

describe("KullarTab Numrera om", () => {
  // the server's rule (_can_manage_herd): the herd's members, its genebank's manager and the admin
  it.each([
    ["a member of the herd", { is_owner: ["G9001"] }, true],
    ["the genebank's manager", { is_manager: [1] }, true],
    ["the admin", { is_admin: true }, true],
    ["a member of another herd", { is_owner: ["M9001"] }, false],
    ["the other genebank's manager", { is_manager: [2] }, false],
    ["a helper", {}, false],
  ])("for %s", (_who, rights, may) => {
    userNow.value = { ...nobody, ...rights };
    renderTab([]);
    expect(screen.getByRole("list", { name: "Kullar" })).toHaveAttribute(
      "data-renumber",
      String(may),
    );
  });
});

describe("KullarTab after a litter that no number fits (#518)", () => {
  it("shows the note, with a way to close it, once the form is gone", () => {
    const onDismiss = vi.fn();
    render(
      <KullarTab
        breedings={[]}
        userHerdId="G9001"
        genebankId={1}
        showLitterForm={false}
        showMatingForm={false}
        isSubmittingLitter={false}
        isSubmittingMating={false}
        deletingBreedingId={null}
        litterNote="Kullen fick kull 4."
        onDismissLitterNote={onDismiss}
        onShowLitterForm={vi.fn()}
        onShowMatingForm={vi.fn()}
        onLitterSubmit={vi.fn()}
        onMatingSubmit={vi.fn()}
        onDeleteBreeding={vi.fn()}
        onRegisterBirth={vi.fn()}
        onUpdateBreeding={vi.fn()}
      />,
    );
    expect(screen.getByTestId("litter-note")).toHaveTextContent(
      "Kullen fick kull 4.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onDismiss).toHaveBeenCalled();
  });
});
