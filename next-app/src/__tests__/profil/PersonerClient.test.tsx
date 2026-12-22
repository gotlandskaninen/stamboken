import { readFile } from "node:fs/promises";
import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { stambokenTheme } from "@/theme/stamboken";
import { headingSlugger } from "@/lib/headingSlug";
import { MANUAL_PATH } from "@/lib/constants";
import type { MembershipStatus } from "@/lib/membershipStatus";

// Mutation feedback goes through the app-wide snackbar + notification hooks
const { showSnackbar, addNotification } = vi.hoisted(() => ({
  showSnackbar: vi.fn(),
  addNotification: vi.fn(),
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar }),
}));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ addNotification }),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));

// Mock the server actions the components in this file import
vi.mock("@/app/(app)/stamboken/(dashboard)/profil/actions", () => ({
  addMyPerson: vi.fn(),
  removeMyPerson: vi.fn(),
  createMyGrant: vi.fn(),
  renewMyGrant: vi.fn(),
  revokeMyGrant: vi.fn(),
  updateContact: vi.fn(),
  updateConsent: vi.fn(),
}));

import {
  removeMyPerson,
  revokeMyGrant,
} from "@/app/(app)/stamboken/(dashboard)/profil/actions";
import { PersonerClient } from "@/app/(app)/stamboken/(dashboard)/profil/PersonerClient";
import type {
  MyHerd,
  MyPerson,
} from "@/app/(app)/stamboken/(dashboard)/profil/types";

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider theme={stambokenTheme}>{ui}</ThemeProvider>);
}

const persons: MyPerson[] = [
  {
    id: 1,
    first_name: "Anna",
    last_name: "Andersson",
    email: "anna@example.com",
    phone: null,
    role: "huvudmedlem",
    user_id: 7,
    grants: [],
  },
  {
    id: 2,
    first_name: "Sam",
    last_name: "Svensson",
    email: null,
    phone: null,
    role: "skotare",
    user_id: 8,
    grants: [
      {
        id: 9,
        herd_id: 3,
        herd: "G6",
        valid_until: "2099-01-01",
        revoked_at: null,
      },
    ],
  },
];

const family: MyPerson = {
  id: 4,
  first_name: "Fia",
  last_name: "Familj",
  email: null,
  phone: null,
  role: "familjemedlem",
  user_id: 9,
  grants: [],
};

const herds: MyHerd[] = [{ id: 3, herd: "G6", herd_name: "Testgård" }];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PersonerClient", () => {
  it("lists persons with Swedish role labels for the main member", () => {
    renderWithTheme(
      <PersonerClient
        membershipStatus="active"
        isMainMember
        persons={persons}
        herds={herds}
      />,
    );
    expect(screen.getByText("Anna Andersson")).toBeDefined();
    expect(screen.getByText("Huvudmedlem")).toBeDefined();
    expect(screen.getByText("Sam Svensson")).toBeDefined();
    expect(screen.getByText("Skötare")).toBeDefined();
  });

  it("shows all self-service actions for the main member", async () => {
    renderWithTheme(
      <PersonerClient
        membershipStatus="active"
        isMainMember
        persons={persons}
        herds={herds}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Lägg till person" }),
    ).toBeDefined();
    const href = screen
      .getByRole("link", { name: "Hur gör jag?" })
      .getAttribute("href");
    // The anchor must be a heading in the manual, as tour.test.tsx checks for its links.
    const md = await readFile("public/stamboken/manual/USER_MANUAL.md", "utf8");
    const slug = headingSlugger();
    const anchors = [...md.matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1]));
    expect(href?.startsWith(`${MANUAL_PATH}#`)).toBe(true);
    expect(anchors).toContain(href?.split("#")[1]);
    // Only the skötare: the huvudmedlem's role already gives every herd.
    expect(screen.getAllByRole("button", { name: "Ge åtkomst" })).toHaveLength(
      1,
    );
    expect(screen.getByRole("button", { name: "Förnya" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Återkalla" })).toBeDefined();
    // "Ta bort" only on the non-main rows — never on the huvudmedlem row
    expect(screen.getAllByRole("button", { name: "Ta bort" })).toHaveLength(1);
  });

  it("shows the grant status with its expiry date", () => {
    renderWithTheme(
      <PersonerClient
        membershipStatus="active"
        isMainMember
        persons={persons}
        herds={herds}
      />,
    );
    expect(screen.getByText("G6 t.o.m. 2099-01-01")).toBeDefined();
  });

  it("preselects the only herd when the grant dialog opens", () => {
    renderWithTheme(
      <PersonerClient
        membershipStatus="active"
        isMainMember
        persons={[persons[0], family]}
        herds={herds}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Ge åtkomst" })[0]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("combobox").textContent).toContain(
      "G6 — Testgård",
    );
    expect(
      (
        within(dialog).getByRole("button", {
          name: "Ge åtkomst",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("leaves the herd unselected when there is more than one", () => {
    renderWithTheme(
      <PersonerClient
        membershipStatus="active"
        isMainMember
        persons={[persons[0], family]}
        herds={[...herds, { id: 4, herd: "G7", herd_name: null }]}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Ge åtkomst" })[0]);
    const dialog = screen.getByRole("dialog");
    // Empty MUI selects render a zero-width space, so assert on the herds
    expect(within(dialog).getByRole("combobox").textContent).not.toContain(
      "G6",
    );
    expect(
      (
        within(dialog).getByRole("button", {
          name: "Ge åtkomst",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("reports a failed removal through snackbar and notification", async () => {
    vi.mocked(removeMyPerson).mockResolvedValue({
      ok: false,
      error: "Personen kunde inte tas bort.",
    });
    renderWithTheme(
      <PersonerClient
        membershipStatus="active"
        isMainMember
        persons={persons}
        herds={herds}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ta bort" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Ta bort" }));
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Personen kunde inte tas bort.",
        "error",
      ),
    );
    expect(addNotification).toHaveBeenCalledWith({
      title: "Kunde inte ta bort personen",
      message: "Personen kunde inte tas bort.",
      type: "error",
    });
    // No inline Alert left on the page
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders a read-only own entry for non-main persons", () => {
    renderWithTheme(
      <PersonerClient
        membershipStatus="active"
        isMainMember={false}
        persons={[persons[1]]}
        herds={[]}
      />,
    );
    expect(screen.getByText(/Sam Svensson/)).toBeDefined();
    expect(screen.getByText(/Skötare/)).toBeDefined();
    expect(screen.getByText("G6 t.o.m. 2099-01-01")).toBeDefined();
    expect(
      screen.getByText(
        "Kontakta huvudmedlemmen för ändringar av medlemskapet.",
      ),
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Lägg till person" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Ta bort" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Återkalla" })).toBeNull();
  });
});

describe("PersonerClient — vem som redan har åtkomst (#661)", () => {
  const show = (
    list: MyPerson[],
    { status = "active", herdList = herds } = {},
  ) =>
    renderWithTheme(
      <PersonerClient
        isMainMember
        membershipStatus={status as MembershipStatus}
        persons={list}
        herds={herdList}
      />,
    );
  const main = persons[0];
  const keeper = persons[1];
  const grant = keeper.grants[0];
  const openDialog = () => {
    fireEvent.click(screen.getByRole("button", { name: "Ge åtkomst" }));
    return within(screen.getByRole("dialog"));
  };
  const submit = () =>
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Ge åtkomst",
    }) as HTMLButtonElement;

  it("shows the herds the huvudmedlem has through the role", () => {
    show([main]);
    expect(screen.getByText("G6 (huvudmedlem)").className).toContain("mossa");
    expect(screen.queryByRole("button", { name: "Ge åtkomst" })).toBeNull();
  });

  it("shows no green grant for a person without an account", () => {
    show([{ ...keeper, user_id: null }]);
    expect(screen.getByText("G6 t.o.m. 2099-01-01").className).not.toContain(
      "mossa",
    );
  });

  it("says the access comes with the account when none is linked", () => {
    show([{ ...main, user_id: null }]);
    const chip = screen.getByText("G6 (huvudmedlem, när kontot är kopplat)");
    expect(chip.className).not.toContain("mossa");
    expect(screen.queryByRole("button", { name: "Ge åtkomst" })).toBeNull();
  });

  it("claims no access in a membership that is not active", () => {
    show([main, keeper], { status: "pending" });
    expect(screen.queryByText(/huvudmedlem\)/)).toBeNull();
    const chip = screen.getByText("G6 t.o.m. 2099-01-01 (gäller inte nu)");
    expect(chip.className).not.toContain("mossa");
    expect(screen.getAllByRole("button", { name: "Ge åtkomst" })).toHaveLength(
      2,
    );
  });

  it("shows an extra grant of the huvudmedlem and revokes only that", async () => {
    vi.mocked(revokeMyGrant).mockResolvedValue({ ok: true });
    show([{ ...main, grants: [grant] }]);
    expect(screen.getByText("G6 (huvudmedlem)")).toBeDefined();
    expect(screen.getByText("G6 t.o.m. 2099-01-01")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Återkalla" }));
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Extra åtkomst återkallad",
        "success",
      ),
    );
  });

  it("does not offer a herd the person already has", () => {
    show([keeper]);
    const dialog = openDialog();
    expect(dialog.getByRole("combobox").textContent).toBe(
      "G6 — Testgård (har åtkomst t.o.m. 2099-01-01)",
    );
    expect(submit().disabled).toBe(true);
  });

  it("says which of several herds the person has", () => {
    show([{ ...family, grants: [{ ...grant, valid_until: null }] }], {
      herdList: [...herds, { id: 4, herd: "G7", herd_name: null }],
    });
    fireEvent.mouseDown(openDialog().getByRole("combobox"));
    const held = screen.getByRole("option", {
      name: "G6 — Testgård (har åtkomst tills vidare)",
    });
    expect(held.getAttribute("aria-disabled")).toBe("true");
    expect(
      screen.getByRole("option", { name: "G7" }).getAttribute("aria-disabled"),
    ).toBeNull();
  });

  it("speaks of the account for a person without one", () => {
    show([{ ...keeper, user_id: null }]);
    expect(openDialog().getByRole("combobox").textContent).toBe(
      "G6 — Testgård (får åtkomst t.o.m. 2099-01-01 när kontot är kopplat)",
    );
  });

  it.each([
    ["revoked", { revoked_at: "2026-01-01T00:00:00" }],
    ["expired", { valid_until: "2020-01-01" }],
  ])("offers a herd again when the grant is %s", (_, over) => {
    show([{ ...keeper, grants: [{ ...grant, ...over }] }]);
    expect(openDialog().getByRole("combobox").textContent).toBe(
      "G6 — Testgård",
    );
    expect(submit().disabled).toBe(false);
  });
});
