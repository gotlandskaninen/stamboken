import "@testing-library/jest-dom/vitest";
import React from "react";
import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import {
  act,
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import type { RegistrationStatus } from "@/components/individual/RegistrationBox";
import type { Individual } from "@/redux/api/apiSlice";
import type { RabbitListingState } from "@/lib/marknad";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";

const {
  updateIndividual,
  requestSexChange,
  decideSexChange,
  updateCertificate,
  askAboutRabbit,
  showSnackbar,
  search,
  mode,
  user,
} = vi.hoisted(() => ({
  updateIndividual: vi.fn(),
  showSnackbar: vi.fn(),
  requestSexChange: vi.fn(),
  decideSexChange: vi.fn(),
  updateCertificate: vi.fn(),
  askAboutRabbit: vi.fn(),
  search: { value: "" },
  mode: { value: "prod" },
  user: { value: { is_admin: true } as Record<string, unknown> },
}));
const { removeListing } = vi.hoisted(() => ({ removeListing: vi.fn() }));
const { getGenebankHerds } = vi.hoisted(() => ({
  getGenebankHerds: vi.fn((): Promise<unknown> => new Promise(() => {})),
}));
const { listPhotos } = vi.hoisted(() => ({
  listPhotos: vi.fn(async () => ({
    ok: true,
    data: {
      photos: [] as unknown[],
      individual_id: 1,
      may_edit: false,
      max: 8,
    },
  })),
}));
vi.mock("@/components/individual/photo-actions", () => ({ listPhotos }));
vi.mock("@/app/(app)/stamboken/(dashboard)/individ/[number]/actions", () => ({
  updateIndividual,
  getGenebankHerds,
  voidHerdTracking: vi.fn(),
  correctHerdTracking: vi.fn(),
  undoHerdTrackingOperation: vi.fn(),
  requestSexChange,
  decideSexChange,
  updateCertificate,
  askAboutRabbit,
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-types",
  () => ({}),
);
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  getColors: vi.fn().mockResolvedValue({}),
  getCorrectionLitters: vi
    .fn()
    .mockResolvedValue([{ id: 2, birth_date: "2024-06-16" }]),
  suggestIndividualNumber: vi
    .fn()
    .mockResolvedValue({ success: true, data: { available_positions: [1] } }),
}));
vi.mock("@/components/audit/AuditTimeline", () => ({ default: () => null }));
vi.mock("@/components/individual/PedigreeSection", () => ({
  PedigreeSection: () => null,
}));
vi.mock("@/components/individual/HealthSection", () => ({
  HealthSection: () => null,
  latest: () => undefined,
}));
vi.mock("@/components/individual/HerdHistorySection", () => ({
  HEADING_ID: "herd-history-heading",
  HerdHistorySection: () => null,
}));
vi.mock("@/components/individual/NotesSection", () => ({
  NotesSection: ({ formData }: { formData: Partial<Individual> }) => (
    <p>{formData.notes}</p>
  ),
}));
vi.mock("@/app/(app)/(public)/annonser/actions", () => ({
  removeListing,
}));
vi.mock("@/components/tyck-till/TyckTillDialog.client", () => ({
  TyckTillLink: () => null,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.value),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => mode.value }));
vi.mock("@/lib/user-context", () => ({
  useUser: () => user.value,
  useOptionalUser: () => user.value,
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar }),
}));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ addNotification: vi.fn() }),
}));

import { IndividualDetail } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/individual-detail";
import { loadFormData, saveFormData } from "@/utils/editFormStorage";

beforeAll(async () => {
  await import("@/i18n");
});
// a tick after a popstate, when useBackStep has counted its own back() as landed
const tick = async () => {
  await null;
  await new Promise((resolve) => setTimeout(resolve));
};

// jsdom drops a pending history.back() when anything pushes, and useBackStep then ignores every later Back
window.history.back = () => {
  window.history.replaceState(null, "");
  queueMicrotask(() => window.dispatchEvent(new PopStateEvent("popstate")));
};

afterEach(async () => {
  cleanup();
  await tick(); // or the next test's dialog waits for a Back that has passed
  vi.clearAllMocks();
  localStorage.clear();
  search.value = "";
  mode.value = "prod";
  user.value = { is_admin: true };
});

const individual = {
  id: 1,
  number: "G1-2401",
  herd: "G1",
  genebank_id: 1,
  alive: true,
  rex: false,
} as Individual;

const ui = (ind: Individual) => (
  <LocalizationProvider dateAdapter={AdapterDateFns}>
    <ThemeProvider theme={createTheme()}>
      <IndividualDetail individual={ind} history={null} />
    </ThemeProvider>
  </LocalizationProvider>
);

const saga = { ...individual, name: "Saga", can_transfer: true } as Individual;
const listing = (over: Partial<RabbitListingState> = {}) => ({
  state: "kan" as const,
  id: null,
  expires_at: null,
  mine: false,
  advertiser_name: null,
  ...over,
});
const on = { is_admin: true, id: 5, listings: "prod" };
const GREEN =
  ".sb-btn:not(.sb-btn-secondary, .sb-btn-ghost, .sb-btn-accent), .MuiButton-contained";
const advertise = () => screen.queryByRole("link", { name: "Annonsera Saga" });

describe("the rabbit's page", () => {
  it("one green button on the rabbit's page", async () => {
    user.value = on;
    render(ui({ ...saga, ad: listing() }));
    expect(advertise()).toHaveAttribute(
      "href",
      "/stamboken/annonser/ny?kanin=G1-2401&id=1",
    );
    // first of the buttons
    expect(advertise()!.parentElement!.firstElementChild).toBe(advertise());
    await waitFor(() =>
      expect([...document.querySelectorAll(GREEN)]).toEqual([advertise()]),
    );
    // another green on the page: this one gives way
    const other = document.createElement("button");
    other.className = "sb-btn";
    document.body.append(other);
    await waitFor(() => expect(advertise()).toHaveClass("sb-btn-secondary"));
    other.remove();
    await waitFor(() =>
      expect(advertise()).not.toHaveClass("sb-btn-secondary"),
    );
  });

  it.each([
    ["demo", "prod"],
    ["prod", "demo"],
  ])(
    "no button in demo mode on the production host (%s, host %s)",
    (env, host) => {
      user.value = { ...on, listings: host };
      mode.value = env;
      render(
        ui({ ...saga, ad: listing({ state: "publik", id: 7, mine: true }) }),
      );
      expect(advertise()).toBeNull();
      expect(screen.queryByText(/nnonse/)).toBeNull();
    },
  );

  it("with the flag off the header is as before", () => {
    const header = (ad?: RabbitListingState) => {
      render(ui({ ...saga, ad }));
      const html = document.querySelector("header")!.innerHTML;
      cleanup();
      return html;
    };
    expect(header(listing({ state: "ej_kopplad" }))).toBe(header());
  });

  it.each([
    ["publik", true],
    ["utkast", false],
    ["kan", false],
  ] as const)(
    "the sale says that the rabbit leaves its ad (%s)",
    (state, said) => {
      user.value = on;
      render(ui({ ...saga, ad: listing({ state, id: 7, mine: true }) }));
      fireEvent.click(
        screen.getByRole("button", { name: "Sälj eller flytta" }),
      );
      expect(screen.getByRole("dialog")).toHaveTextContent(
        /Efter försäljningen kan du inte längre/,
      );
      expect(!!screen.queryByText(/Kaninen tas också bort ur annonsen\./)).toBe(
        said,
      );
    },
  );

  it("a draft is continued", () => {
    user.value = on;
    render(
      ui({ ...saga, ad: listing({ state: "utkast", id: 7, mine: true }) }),
    );
    expect(
      screen.getByRole("link", { name: "Fortsätt på annonsen" }),
    ).toHaveAttribute("href", "/stamboken/annonser/7");
  });

  it("the seller's own public ad: until when, and what can be done", () => {
    user.value = on;
    render(
      ui({
        ...saga,
        ad: listing({
          state: "publik",
          id: 7,
          mine: true,
          expires_at: "2027-03-23T10:00:00+00:00",
        }),
      }),
    );
    expect(
      screen.getByText("Annonserad till 23 mars 2027"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Se annonsen" })).toHaveAttribute(
      "href",
      "/annonser/7",
    );
    expect(
      screen.getByRole("link", { name: "Ändra annonsen" }),
    ).toHaveAttribute("href", "/stamboken/annonser/7");
    expect(
      screen.getByRole("button", { name: "Ta bort annonsen" }),
    ).toBeInTheDocument();
    expect(advertise()).toBeNull();
  });

  it("removing the ad forgets the text kept for it", async () => {
    user.value = on;
    removeListing.mockResolvedValue({ ok: true });
    sessionStorage.setItem("marknad:5:prod:7", "{}");
    render(
      ui({ ...saga, ad: listing({ state: "publik", id: 7, mine: true }) }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ta bort annonsen" }));
    fireEvent.click(screen.getByRole("button", { name: "Ta bort annonsen" }));
    await waitFor(() =>
      expect(sessionStorage.getItem("marknad:5:prod:7")).toBeNull(),
    );
  });

  it("an ad in another's name: who, to see it and to remove it", () => {
    user.value = on;
    render(
      ui({
        ...saga,
        ad: listing({
          state: "publik",
          id: 7,
          advertiser_name: "Testa Testsson",
        }),
      }),
    );
    expect(
      screen.getByText("Annonsen står på Testa Testsson."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Se annonsen" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Ta bort annonsen" }),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Ändra annonsen" })).toBeNull();
  });

  it("a rabbit without a certificate says what it needs, instead of the button", () => {
    user.value = on;
    render(ui({ ...saga, ad: listing({ state: "utan_intyg" }) }));
    expect(
      screen.getByText("Kaninen behöver ett intyg innan du kan annonsera den."),
    ).toBeInTheDocument();
    expect(advertise()).toBeNull();
  });

  it("ej_kopplad says how to get connected", () => {
    user.value = on;
    render(ui({ ...saga, ad: listing({ state: "ej_kopplad" }) }));
    expect(
      screen.getByText(
        "Ditt konto är inte kopplat till medlemsregistret. Mejla stamboken@gotlandskaninen.se.",
      ),
    ).toBeInTheDocument();
    expect(advertise()).toBeNull();
  });

  it("Registrera försäljningen opens the sale dialog", async () => {
    search.value = "salj=1&miljo=prod&kanin=1";
    render(ui(saga));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it.each(["salj=1&miljo=prod&kanin=2", "salj=1&kanin=1"])(
    "no sale dialog for another rabbit or without the environment: %s",
    async (query) => {
      search.value = query;
      render(ui(saga));
      await tick();
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );
});
