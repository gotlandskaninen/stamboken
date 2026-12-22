import React from "react";
import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";
import type { Individual } from "@/redux/api/apiSlice";

const { user } = vi.hoisted(() => ({
  user: { value: {} as Record<string, unknown> },
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/individ/[number]/actions", () => ({
  updateIndividual: vi.fn(),
  getGenebankHerds: vi.fn(() => new Promise(() => {})),
  voidHerdTracking: vi.fn(),
  correctHerdTracking: vi.fn(),
  undoHerdTrackingOperation: vi.fn(),
  requestSexChange: vi.fn(),
  decideSexChange: vi.fn(),
  updateCertificate: vi.fn(),
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-types",
  () => ({}),
);
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  getColors: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/components/audit/AuditTimeline", () => ({ default: () => null }));
vi.mock("@/components/individual/PhotoUpload", () => ({
  PhotoUpload: () => null,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("@/lib/user-context", () => ({ useUser: () => user.value }));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: vi.fn() }),
}));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ addNotification: vi.fn() }),
}));

import { IndividualDetail } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/individual-detail";

beforeAll(async () => {
  await import("@/i18n");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const rabbit = {
  id: 1,
  number: "G1-2401",
  name: "Testnamn",
  herd: "G1",
  genebank_id: 1,
  alive: true,
} as Individual;

const show = (
  who: Record<string, unknown>,
  individual: Individual = rabbit,
) => {
  user.value = who;
  return render(
    <ThemeProvider theme={createTheme()}>
      <LocalizationProvider dateAdapter={AdapterDateFns}>
        <IndividualDetail individual={individual} history={null} />
      </LocalizationProvider>
    </ThemeProvider>,
  );
};
const owner = { is_owner: ["G1"] };
const rename = () => screen.queryByRole("button", { name: "Ändra namn" });
const nameField = () => screen.getByRole("textbox", { name: "Namn" });
// The name under the photo; the page's heading says it too.
const cardName = (text = "Testnamn") =>
  screen.getByText(text, { selector: "div.sb-display" });
const touchScreen = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(pointer: coarse)",
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));

describe("Ändra namn bredvid namnet under fotot (#672)", () => {
  it.each([
    ["uppfödaren", owner],
    ["genbanksansvarig", { is_manager: [1] }],
    ["administratören", { is_admin: true }],
  ])("%s får knappen, och ett klick ger markören i Namn", async (_, who) => {
    show(who);
    expect(screen.queryByRole("textbox", { name: "Namn" })).toBeNull();
    fireEvent.click(rename()!);
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
  });

  it("den som inte får redigera ser bara namnet, och ett klick gör inget", () => {
    show({ is_owner: ["G2"], is_manager: [2] });
    expect(rename()).toBeNull();
    fireEvent.click(cardName());
    expect(screen.queryByRole("textbox", { name: "Namn" })).toBeNull();
  });

  it("en kanin utan namn har också knappen", () => {
    show(owner, { ...rabbit, name: null } as unknown as Individual);
    expect(rename()).not.toBeNull();
    expect(cardName("Namnlös")).toBeDefined();
  });

  it("stängd redigering öppnas inte av ett klick på själva namnet", () => {
    show(owner);
    fireEvent.click(cardName());
    expect(screen.queryByRole("textbox", { name: "Namn" })).toBeNull();
  });

  it.each([
    ["Ändra namn", () => rename()!],
    ["namnet", () => cardName()],
  ])(
    "med redigeringen öppen leder %s till Namn utan att kasta ändringar",
    async (_, target) => {
      show(owner);
      fireEvent.click(screen.getByRole("button", { name: "Redigera" }));
      const note = screen.getByRole("textbox", { name: "Färganteckning" });
      fireEvent.change(note, { target: { value: "ny" } });
      note.focus();
      fireEvent.click(target());
      expect(document.activeElement).toBe(nameField());
      expect((note as HTMLInputElement).value).toBe("ny");
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it("på pekskärm går markören till Namn, men Redigera fokuserar rutan", async () => {
    touchScreen();
    show(owner);
    fireEvent.click(screen.getByRole("button", { name: "Redigera" }));
    expect(document.activeElement?.id).toBe("identity");
    fireEvent.click(screen.getByRole("button", { name: "Avsluta" }));
    fireEvent.click(rename()!);
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    // The wish to type does not carry over to the next Redigera.
    fireEvent.click(screen.getByRole("button", { name: "Avsluta" }));
    fireEvent.click(screen.getByRole("button", { name: "Redigera" }));
    expect(document.activeElement?.id).toBe("identity");
  });
});
