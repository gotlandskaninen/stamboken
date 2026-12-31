// jest-dom matchers on vitest's expect (this project has no global setup —
// see src/__tests__/admin/landing.test.tsx).
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const { showSnackbarMock, addNotificationMock } = vi.hoisted(() => ({
  showSnackbarMock: vi.fn(),
  addNotificationMock: vi.fn(),
}));

vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("@/app/(app)/medlem/matrikel/actions", () => ({
  addPerson: vi.fn(),
  anonymizePerson: vi.fn(),
  createGrant: vi.fn(),
  linkPersonUser: vi.fn(),
  removePerson: vi.fn(),
  renewGrant: vi.fn(),
  revokeGrant: vi.fn(),
  setMainMember: vi.fn(),
  unlinkPersonUser: vi.fn(),
  reactivatePerson: vi.fn(),
  updatePerson: vi.fn(),
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: showSnackbarMock }),
}));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ addNotification: addNotificationMock }),
}));

import { PersonsCard } from "@/app/(app)/medlem/matrikel/[id]/PersonsCard";
import {
  createGrant,
  reactivatePerson,
  revokeGrant,
  updatePerson,
  renewGrant,
} from "@/app/(app)/medlem/matrikel/actions";
import type {
  MembershipDetail,
  Person,
} from "@/app/(app)/medlem/matrikel/types";

function person(over: Partial<Person> & Pick<Person, "id">): Person {
  return {
    first_name: "F",
    last_name: "L",
    email: "person@example.com",
    phone: null,
    role: "familjemedlem",
    end_date: null,
    user_id: null,
    user: null,
    grants: [],
    ...over,
  };
}

const MEMBERSHIP: MembershipDetail = {
  id: 1,
  member_number: 1274,
  membership_status: "active",
  organization_name: null,
  address: null,
  postal_code: null,
  city: null,
  postal_address: null,
  billing_name: null,
  billing_address: null,
  billing_postal_code: null,
  billing_city: null,
  billing_email: null,
  billing_reference: null,
  publication_consent: {},
  payment_note: null,
  joined_date: "2019-03-01",
  notes: null,
  herds: [
    {
      id: 3,
      herd: "G1274",
      herd_name: "Solhaga",
      genebank_id: 1,
      is_active: true,
    },
  ],
  persons: [
    person({
      id: 11,
      first_name: "Anna",
      last_name: "Linkad",
      role: "huvudmedlem",
      user_id: 7,
      user: { id: 7, username: "anna.l", email: "anna@example.com" },
    }),
    person({ id: 12, first_name: "Bo", last_name: "Olinkad" }),
    person({
      id: 13,
      first_name: "Cecilia",
      last_name: "Avslutad",
      role: "skotare",
      end_date: "2026-01-01",
      user_id: 8,
      user: { id: 8, username: "cecilia.a", email: "cecilia@example.com" },
    }),
    person({
      id: 14,
      first_name: "David",
      last_name: "Avslutad",
      end_date: "2026-01-01",
    }),
  ],
};

const row = (name: RegExp) => screen.getByRole("row", { name });

afterEach(cleanup);

describe("PersonsCard — organisationens kontaktperson", () => {
  const contact = person({
    id: 11,
    first_name: "",
    last_name: "",
    role: "huvudmedlem",
  });
  const organization = {
    ...MEMBERSHIP,
    organization_name: "Exempelföreningen",
    persons: [contact],
  };

  it("displays an unnamed contact and allows editing the email alone", async () => {
    vi.mocked(updatePerson).mockResolvedValue({ ok: true });
    render(<PersonsCard membership={organization} canEdit />);
    const contactRow = row(/ingen namngiven kontaktperson/);
    expect(within(contactRow).getByText("Kontaktperson")).toBeInTheDocument();
    fireEvent.click(
      within(contactRow).getByRole("button", { name: "Redigera" }),
    );
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByLabelText("Förnamn")).not.toBeRequired();
    fireEvent.change(dialog.getByLabelText("E-post"), {
      target: { value: "kontakt@example.com" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Spara" }));
    await waitFor(() =>
      expect(updatePerson).toHaveBeenCalledWith(
        1,
        11,
        {
          email: "kontakt@example.com",
        },
        "prod",
      ),
    );
  });

  it("requires names when adding another person to the organisation", () => {
    render(<PersonsCard membership={organization} canEdit />);
    fireEvent.click(screen.getByRole("button", { name: "Lägg till person" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByLabelText(/^Förnamn/)).toBeRequired();
    expect(dialog.getByRole("button", { name: "Spara" })).toBeDisabled();
  });

  it("requires both names when editing an ended organisation contact", () => {
    const ended = { ...contact, end_date: "2026-01-01" };
    render(
      <PersonsCard
        membership={{ ...organization, persons: [ended] }}
        canEdit
      />,
    );
    fireEvent.click(
      within(row(/avslutad/)).getByRole("button", { name: "Redigera" }),
    );
    const dialog = within(screen.getByRole("dialog"));
    const firstName = dialog.getByLabelText(/^Förnamn/);
    const lastName = dialog.getByLabelText(/^Efternamn/);
    const save = dialog.getByRole("button", { name: "Spara" });
    expect(firstName).toBeRequired();
    expect(lastName).toBeRequired();
    // unchanged names: other fields can be saved, as the API allows
    expect(save).toBeEnabled();
    fireEvent.change(firstName, { target: { value: "Lo" } });
    expect(save).toBeDisabled();
    fireEvent.change(lastName, { target: { value: "Exempel" } });
    expect(save).toBeEnabled();
  });
});

describe("PersonsCard — importerad rad utan förnamn", () => {
  it("saves a phone change without asking for a first name", async () => {
    vi.mocked(updatePerson).mockResolvedValue({ ok: true });
    const imported = person({
      id: 21,
      first_name: "",
      last_name: "Testbiblioteket",
      role: "huvudmedlem",
    });
    render(
      <PersonsCard
        membership={{ ...MEMBERSHIP, persons: [imported] }}
        canEdit
      />,
    );
    fireEvent.click(
      within(row(/Testbiblioteket/)).getByRole("button", { name: "Redigera" }),
    );
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Telefon"), {
      target: { value: "070-1234567" },
    });
    const save = dialog.getByRole("button", { name: "Spara" });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() =>
      expect(updatePerson).toHaveBeenCalledWith(
        1,
        21,
        {
          phone: "070-1234567",
        },
        "prod",
      ),
    );
  });
});

describe("PersonsCard — Konto column", () => {
  it("shows the username and Koppla bort for a linked active person", () => {
    render(<PersonsCard membership={MEMBERSHIP} canEdit />);
    const cell = row(/Anna Linkad/);
    expect(within(cell).getByText("anna.l")).toBeInTheDocument();
    expect(
      within(cell).getByRole("button", { name: "Koppla bort" }),
    ).toBeInTheDocument();
    expect(
      within(cell).queryByRole("button", { name: "Koppla konto…" }),
    ).not.toBeInTheDocument();
  });

  it("offers Koppla konto… for an unlinked active person", () => {
    render(<PersonsCard membership={MEMBERSHIP} canEdit />);
    const cell = row(/Bo Olinkad/);
    expect(
      within(cell).getByRole("button", { name: "Koppla konto…" }),
    ).toBeInTheDocument();
  });

  it("keeps Koppla bort — but never Koppla konto… — on an ended linked person", () => {
    render(<PersonsCard membership={MEMBERSHIP} canEdit />);
    const cell = row(/Cecilia Avslutad/);
    expect(within(cell).getByText("cecilia.a")).toBeInTheDocument();
    expect(
      within(cell).getByRole("button", { name: "Koppla bort" }),
    ).toBeInTheDocument();
    expect(
      within(cell).queryByRole("button", { name: "Koppla konto…" }),
    ).not.toBeInTheDocument();
  });

  it("renders an em dash for an ended unlinked person", () => {
    render(<PersonsCard membership={MEMBERSHIP} canEdit />);
    const cell = row(/David Avslutad/);
    expect(within(cell).getByText("—")).toBeInTheDocument();
    expect(
      within(cell).queryByRole("button", { name: "Koppla konto…" }),
    ).not.toBeInTheDocument();
  });

  it("renders the column read-only when canEdit is false", () => {
    render(<PersonsCard membership={MEMBERSHIP} canEdit={false} />);
    expect(screen.getByText("Konto")).toBeInTheDocument();
    expect(screen.getByText("anna.l")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Koppla bort" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Koppla konto…" }),
    ).not.toBeInTheDocument();
  });
});

describe("PersonsCard — rollval vid redigering", () => {
  it("lets a familjemedlem become skötare and sends the role", async () => {
    vi.mocked(updatePerson).mockResolvedValue({ ok: true });
    render(<PersonsCard membership={MEMBERSHIP} canEdit />);
    fireEvent.click(
      within(row(/Bo Olinkad/)).getByRole("button", { name: "Redigera" }),
    );
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.mouseDown(dialog.getByLabelText("Roll"));
    fireEvent.click(screen.getByRole("option", { name: "Skötare" }));
    fireEvent.click(dialog.getByRole("button", { name: "Spara" }));
    await waitFor(() =>
      expect(updatePerson).toHaveBeenCalledWith(
        1,
        12,
        { role: "skotare" },
        "prod",
      ),
    );
  });

  it("sends only the phone, not the unchanged email or role, when only the phone is changed", async () => {
    vi.mocked(updatePerson).mockResolvedValue({ ok: true });
    render(<PersonsCard membership={MEMBERSHIP} canEdit />);
    fireEvent.click(
      within(row(/Bo Olinkad/)).getByRole("button", { name: "Redigera" }),
    );
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Telefon"), {
      target: { value: "070-1234567" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Spara" }));
    await waitFor(() =>
      expect(updatePerson).toHaveBeenLastCalledWith(
        1,
        12,
        {
          phone: "070-1234567",
        },
        "prod",
      ),
    );
  });

  it("explains what the chosen role changes", () => {
    render(<PersonsCard membership={MEMBERSHIP} canEdit />);
    fireEvent.click(
      within(row(/Bo Olinkad/)).getByRole("button", { name: "Redigera" }),
    );
    const dialog = within(screen.getByRole("dialog"));
    expect(
      dialog.getByText(/alla hushållets besättningar/),
    ).toBeInTheDocument();
    fireEvent.mouseDown(dialog.getByLabelText("Roll"));
    fireEvent.click(screen.getByRole("option", { name: "Skötare" }));
    expect(
      dialog.getByText(/bara åtkomst till de besättningar/),
    ).toBeInTheDocument();
  });

  it("shows no role select for the huvudmedlem", () => {
    render(<PersonsCard membership={MEMBERSHIP} canEdit />);
    fireEvent.click(
      within(row(/Anna Linkad/)).getByRole("button", { name: "Redigera" }),
    );
    expect(
      within(screen.getByRole("dialog")).queryByLabelText("Roll"),
    ).not.toBeInTheDocument();
  });
});

describe("PersonsCard — Avsluta och Återaktivera", () => {
  const openMenu = (name: RegExp) =>
    fireEvent.click(
      within(row(name)).getByRole("button", { name: /Fler åtgärder/ }),
    );

  it("calls the action Avsluta, not Ta bort", () => {
    render(<PersonsCard membership={MEMBERSHIP} canEdit />);
    openMenu(/Bo Olinkad/);
    expect(
      screen.getByRole("menuitem", { name: "Avsluta" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Ta bort" })).toBeNull();
  });

  it("reactivates an ended person after confirming", async () => {
    vi.mocked(reactivatePerson).mockResolvedValue({ ok: true });
    render(<PersonsCard membership={MEMBERSHIP} canEdit />);
    openMenu(/David Avslutad/);
    fireEvent.click(screen.getByRole("menuitem", { name: "Återaktivera" }));
    fireEvent.click(screen.getByRole("button", { name: "Bekräfta" }));
    await waitFor(() =>
      expect(reactivatePerson).toHaveBeenCalledWith(1, 14, "prod"),
    );
  });

  it("offers no Återaktivera for an active person", () => {
    render(<PersonsCard membership={MEMBERSHIP} canEdit />);
    openMenu(/Bo Olinkad/);
    expect(screen.queryByRole("menuitem", { name: "Återaktivera" })).toBeNull();
  });
});

describe("PersonsCard — Återaktivera döljs", () => {
  const ended = (over: Partial<Person>) =>
    ({
      ...MEMBERSHIP,
      persons: [
        person({ id: 11, role: "huvudmedlem" }),
        person({ id: 15, end_date: "2026-01-01", ...over }),
      ],
    }) as MembershipDetail;
  const menuFor = (membership: MembershipDetail) => {
    render(<PersonsCard membership={membership} canEdit />);
    fireEvent.click(
      screen.getAllByRole("button", { name: /Fler åtgärder/ })[1],
    );
  };

  it("hides it for an anonymised person", () => {
    menuFor(ended({ first_name: "Borttagen", last_name: "person" }));
    expect(screen.queryByRole("menuitem", { name: "Återaktivera" })).toBeNull();
  });

  it("hides it when the membership is inactive", () => {
    menuFor({ ...ended({}), membership_status: "inactive" });
    expect(screen.queryByRole("menuitem", { name: "Återaktivera" })).toBeNull();
  });

  it("shows it for an ended, named person in an active membership", () => {
    menuFor(ended({}));
    expect(
      screen.getByRole("menuitem", { name: "Återaktivera" }),
    ).toBeInTheDocument();
  });
});

describe("PersonsCard — vem som redan har åtkomst (#661)", () => {
  const grant = {
    id: 9,
    member_id: 11,
    herd_id: 3,
    herd: "G1274",
    valid_until: "2099-01-01",
    revoked_at: null,
  };
  const main = MEMBERSHIP.persons[0];
  const keeper = person({
    id: 16,
    first_name: "Sam",
    last_name: "Skötare",
    role: "skotare",
    user_id: 9,
    user: { id: 9, username: "sam.s", email: "sam@example.com" },
    grants: [grant],
  });
  const show = (persons: Person[], over: Partial<MembershipDetail> = {}) =>
    render(
      <PersonsCard membership={{ ...MEMBERSHIP, ...over, persons }} canEdit />,
    );
  const openMenu = () =>
    fireEvent.click(screen.getByRole("button", { name: /Fler åtgärder/ }));
  const openDialog = () => {
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Ge åtkomst" }));
    return within(screen.getByRole("dialog"));
  };

  afterEach(() => vi.clearAllMocks());

  it("shows the huvudmedlem's herds and offers no grant", () => {
    show([main]);
    expect(screen.getByText("G1274 (huvudmedlem)")).toHaveClass(
      "sb-badge-mossa",
    );
    openMenu();
    expect(screen.queryByRole("menuitem", { name: "Ge åtkomst" })).toBeNull();
  });

  it("shows no green grant for a person without an account", () => {
    show([{ ...keeper, user_id: null, user: null }]);
    expect(screen.getByText("G1274 t.o.m. 2099-01-01")).not.toHaveClass(
      "sb-badge-mossa",
    );
  });

  it("uses Kontaktperson for an organisation", () => {
    show([main], { organization_name: "Exempelföreningen" });
    expect(screen.getByText("G1274 (kontaktperson)")).toBeInTheDocument();
  });

  it("says the access comes with the account when none is linked", () => {
    show([{ ...main, user_id: null, user: null }]);
    expect(
      screen.getByText("G1274 (huvudmedlem, när kontot är kopplat)"),
    ).not.toHaveClass("sb-badge-mossa");
    openMenu();
    expect(screen.queryByRole("menuitem", { name: "Ge åtkomst" })).toBeNull();
  });

  it("claims no access in a membership that is not active", () => {
    show([{ ...main, grants: [grant] }], { membership_status: "friexemplar" });
    expect(screen.queryByText(/\(huvudmedlem\)/)).toBeNull();
    expect(
      screen.getByText("G1274 t.o.m. 2099-01-01 (gäller inte nu)"),
    ).not.toHaveClass("sb-badge-mossa");
    openMenu();
    expect(
      screen.getByRole("menuitem", { name: "Ge åtkomst" }),
    ).toBeInTheDocument();
  });

  it("revoking an extra grant does not claim that the access ends", async () => {
    vi.mocked(revokeGrant).mockResolvedValue({ ok: true });
    show([{ ...main, grants: [grant] }]);
    fireEvent.click(screen.getByRole("button", { name: "Återkalla" }));
    expect(
      screen.getByText(
        "Den extra åtkomsten till G1274 återkallas. Personen har kvar åtkomsten som huvudmedlem.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Bekräfta" }));
    await waitFor(() =>
      expect(showSnackbarMock).toHaveBeenCalledWith(
        "Extra åtkomst återkallad",
        "success",
      ),
    );
  });

  it("says that a grant on another household's herd ends", () => {
    show([{ ...main, grants: [{ ...grant, herd_id: 99, herd: "G9" }] }]);
    fireEvent.click(screen.getByRole("button", { name: "Återkalla" }));
    expect(
      screen.getByText("Personens åtkomst till G9 återkallas direkt."),
    ).toBeInTheDocument();
  });

  it("shows a keeper's date and calls a new grant a change", async () => {
    vi.mocked(createGrant).mockResolvedValue({ ok: true });
    show([keeper]);
    const dialog = openDialog();
    expect(dialog.getByRole("combobox")).toHaveTextContent(
      "G1274 — Solhaga (har åtkomst t.o.m. 2099-01-01)",
    );
    expect(
      dialog.getByText(
        "Ändrar den nuvarande åtkomsten. Lämnar du datumet tomt gäller den ett år från i dag.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Ändra åtkomst" }));
    await waitFor(() =>
      expect(showSnackbarMock).toHaveBeenCalledWith(
        "Åtkomst ändrad",
        "success",
      ),
    );
  });

  it("calls a new grant for a family member with access a change", () => {
    show([
      person({
        id: 12,
        user_id: 5,
        user: { id: 5, username: "fia", email: "fia@example.com" },
        grants: [{ ...grant, valid_until: null }],
      }),
    ]);
    const dialog = openDialog();
    expect(dialog.getByRole("combobox")).toHaveTextContent(
      "G1274 — Solhaga (har åtkomst tills vidare)",
    );
    expect(
      dialog.getByText(
        "Ändrar den nuvarande åtkomsten. Lämnar du datumet tomt gäller den tills vidare.",
      ),
    ).toBeInTheDocument();
    expect(
      dialog.getByRole("button", { name: "Ändra åtkomst" }),
    ).toBeInTheDocument();
  });

  it("names a revoked extra grant of the huvudmedlem as extra", () => {
    show([{ ...main, grants: [{ ...grant, revoked_at: "2026-01-01" }] }]);
    expect(
      screen.getByText("G1274 t.o.m. 2099-01-01 (extra åtkomst återkallad)"),
    ).toBeInTheDocument();
  });

  it("titles the dialog after what the button does", () => {
    show([keeper]);
    const dialog = openDialog();
    expect(dialog.getByText("Ändra besättningsåtkomst")).toBeInTheDocument();
  });

  it("reads the open dialog from the current props, not from a copy", () => {
    const view = (persons: Person[]) => (
      <PersonsCard membership={{ ...MEMBERSHIP, persons }} canEdit />
    );
    const { rerender } = render(view([keeper]));
    const dialog = openDialog();
    // The grant is revoked while the dialog is open.
    rerender(
      view([{ ...keeper, grants: [{ ...grant, revoked_at: "2026-12-01" }] }]),
    );
    expect(
      dialog.getByRole("button", { name: "Ge åtkomst" }),
    ).toBeInTheDocument();
  });

  it("rewrites the revoke confirmation when the role changes under it", () => {
    const view = (p: Person) => (
      <PersonsCard membership={{ ...MEMBERSHIP, persons: [p] }} canEdit />
    );
    const extra = { ...main, grants: [grant] };
    const { rerender } = render(view(extra));
    fireEvent.click(screen.getByRole("button", { name: "Återkalla" }));
    rerender(view({ ...extra, role: "familjemedlem" }));
    expect(
      screen.getByText("Personens åtkomst till G1274 återkallas direkt."),
    ).toBeInTheDocument();
  });

  it("closes the grant dialog when the role comes to give the herds", async () => {
    const view = (p: Person) => (
      <PersonsCard membership={{ ...MEMBERSHIP, persons: [p] }} canEdit />
    );
    const { rerender } = render(view(keeper));
    openDialog();
    rerender(view({ ...keeper, role: "huvudmedlem" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("gives a family member without a grant a new one", () => {
    show([person({ id: 12, user_id: 5 })]);
    const dialog = openDialog();
    expect(dialog.getByRole("combobox")).toHaveTextContent(/^G1274 — Solhaga$/);
    expect(
      dialog.getByRole("button", { name: "Ge åtkomst" }),
    ).toBeInTheDocument();
  });

  it.each([
    ["revoked", { revoked_at: "2026-01-01T00:00:00" }],
    ["expired", { valid_until: "2020-01-01" }],
  ])("treats a %s grant as none", (_, over) => {
    show([{ ...keeper, grants: [{ ...grant, ...over }] }]);
    const dialog = openDialog();
    expect(dialog.getByRole("combobox")).toHaveTextContent(/^G1274 — Solhaga$/);
    expect(
      dialog.getByRole("button", { name: "Ge åtkomst" }),
    ).toBeInTheDocument();
  });
});

describe("PersonsCard: medan en ändring sparas (#689)", () => {
  // its success closes whichever editor is open, with what was typed in it
  it("opens no person or grant editor", async () => {
    vi.mocked(renewGrant).mockImplementation(() => new Promise(() => {}));
    const skotare = person({
      id: 12,
      role: "skotare",
      grants: [
        {
          id: 1,
          herd_id: MEMBERSHIP.herds[0].id,
          herd: MEMBERSHIP.herds[0].herd,
          valid_until: "2027-01-01",
          revoked_at: null,
        },
      ],
    } as Partial<Person> & Pick<Person, "id">);
    render(
      <PersonsCard
        membership={{ ...MEMBERSHIP, persons: [skotare] }}
        canEdit
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Förnya/ }));
    });
    for (const name of [/^Redigera/, /^Lägg till person/, /^Fler åtgärder/])
      expect(screen.getByRole("button", { name })).toBeDisabled();
  });
});
