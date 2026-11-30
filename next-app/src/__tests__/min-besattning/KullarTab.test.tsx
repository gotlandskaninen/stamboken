import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  BreedingList: () => <ul aria-label="Kullar" />,
}));

import KullarTab from "@/app/(app)/stamboken/(dashboard)/min-besattning/KullarTab";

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
