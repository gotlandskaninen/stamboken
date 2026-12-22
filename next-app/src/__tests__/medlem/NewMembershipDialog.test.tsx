// jest-dom matchers on vitest's expect (this project has no global setup —
// see src/__tests__/admin/landing.test.tsx).
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const {
  pushMock,
  refreshMock,
  createMembershipMock,
  getPendingMock,
  showSnackbarMock,
  addNotificationMock,
} = vi.hoisted(() => ({
  pushMock: vi.fn(),
  refreshMock: vi.fn(),
  createMembershipMock: vi.fn(),
  getPendingMock: vi.fn(),
  showSnackbarMock: vi.fn(),
  addNotificationMock: vi.fn(),
}));

vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
}));
vi.mock("@/app/(app)/medlem/matrikel/actions", () => ({
  createMembership: createMembershipMock,
  getPendingApplications: getPendingMock,
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: showSnackbarMock }),
}));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ addNotification: addNotificationMock }),
}));

import {
  NewMembershipButton,
  NewMembershipDialog,
} from "@/app/(app)/medlem/matrikel/NewMembershipDialog";

beforeEach(() => {
  pushMock.mockReset();
  refreshMock.mockReset();
  createMembershipMock.mockReset();
  getPendingMock.mockReset();
  getPendingMock.mockResolvedValue([]);
  showSnackbarMock.mockReset();
  addNotificationMock.mockReset();
  createMembershipMock.mockResolvedValue({ ok: true, id: 77 });
});

afterEach(cleanup);

// Required TextFields render their label as "Förnamn *" — anchor instead of
// matching the whole string. (A function matcher rather than
// `new RegExp(label)`: Semgrep's detect-non-literal-regexp gate flags that.)
const field = (label: string) =>
  screen.getByLabelText((content) => content.startsWith(label));

function fill(label: string, value: string) {
  fireEvent.change(field(label), { target: { value } });
}

describe("NewMembershipDialog", () => {
  it("requires the organisation's name and accepts an unnamed contact", async () => {
    render(<NewMembershipDialog open onClose={() => {}} />);
    const create = screen.getByRole("button", { name: "Skapa" });
    const organization = screen.getByRole("checkbox", {
      name: "Juridisk person (organisation)",
    });
    expect(create).toBeDisabled();
    fireEvent.click(organization);
    expect(field("Organisationsnamn")).toBeRequired();
    expect(field("Organisationsnamn")).toHaveAttribute("maxlength", "200");
    fill("Organisationsnamn", "  ");
    expect(create).toBeDisabled();
    fill("Organisationsnamn", "Exempelföreningen");
    expect(create).toBeEnabled();
    expect(field("Kontaktpersonens förnamn")).not.toBeRequired();
    expect(field("Kontaktpersonens efternamn")).not.toBeRequired();
    fill("Organisationsnummer", "12345-6789");
    expect(create).toBeDisabled();
    fill("Organisationsnummer", "123456-7897");
    fireEvent.click(organization);
    expect(create).toBeDisabled();
    expect(
      screen.queryByLabelText("Organisationsnummer"),
    ).not.toBeInTheDocument();
    fireEvent.click(organization);
    fireEvent.click(create);
    await waitFor(() =>
      expect(createMembershipMock).toHaveBeenCalledWith(
        expect.objectContaining({
          organization_name: "Exempelföreningen",
          organization_number: "123456-7897",
          first_name: "",
          last_name: "",
        }),
        "prod",
      ),
    );
  });

  it("sends the address trio and navigates to the new membership", async () => {
    render(<NewMembershipDialog open onClose={() => {}} />);

    fill("Förnamn", "Ny");
    fill("Efternamn", "Medlem");
    fill("Gatuadress", "Gatan 1");
    fill("Postnummer", "62355");
    fireEvent.blur(field("Postnummer"));
    fill("Postort", "Visby");

    // blur normalises 62355 -> "623 55" before the action is called
    expect(field("Postnummer")).toHaveValue("623 55");

    fireEvent.click(screen.getByRole("button", { name: "Skapa" }));

    await waitFor(() => expect(createMembershipMock).toHaveBeenCalledTimes(1));
    expect(createMembershipMock).toHaveBeenCalledWith(
      expect.objectContaining({
        first_name: "Ny",
        last_name: "Medlem",
        address: "Gatan 1",
        postal_code: "623 55",
        city: "Visby",
      }),
      "prod",
    );
    await waitFor(() =>
      expect(pushMock).toHaveBeenCalledWith("/medlem/matrikel/77"),
    );
  });

  it("reports a failed create through the snackbar and notifications", async () => {
    createMembershipMock.mockResolvedValue({
      ok: false,
      error: "Medlemsnumret är upptaget",
    });
    const onClose = vi.fn();
    render(<NewMembershipDialog open onClose={onClose} />);

    fill("Förnamn", "Ny");
    fill("Efternamn", "Medlem");
    fireEvent.click(screen.getByRole("button", { name: "Skapa" }));

    await waitFor(() =>
      expect(showSnackbarMock).toHaveBeenCalledWith(
        "Medlemsnumret är upptaget",
        "error",
      ),
    );
    expect(addNotificationMock).toHaveBeenCalledWith({
      title: "Kunde inte skapa medlemskap",
      message: "Medlemsnumret är upptaget",
      type: "error",
    });
    // The dialog stays open with the typed values intact, and nothing navigates.
    expect(onClose).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(field("Förnamn")).toHaveValue("Ny");
  });

  it("blocks an invalid postnummer", () => {
    render(<NewMembershipDialog open onClose={() => {}} />);

    fill("Förnamn", "Ny");
    fill("Efternamn", "Medlem");
    fill("Postnummer", "62");

    expect(
      screen.getByText("Postnummer ska vara fem siffror"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skapa" })).toBeDisabled();
  });
});

describe("NewMembershipButton", () => {
  it("forgets a cancelled draft when the dialog is opened again", async () => {
    render(<NewMembershipButton />);
    const openBtn = () =>
      screen.getByRole("button", { name: "Nytt medlemskap" });

    fireEvent.click(openBtn());
    fill("Förnamn", "Halvfärdig");
    expect(field("Förnamn")).toHaveValue("Halvfärdig");

    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    await waitFor(() =>
      expect(screen.queryByLabelText(/^Förnamn/)).not.toBeInTheDocument(),
    );

    fireEvent.click(openBtn());
    expect(field("Förnamn")).toHaveValue("");
  });
});

describe("NewMembershipDialog and pending applications (#362)", () => {
  const pending = [
    {
      id: 5,
      first_name: "Anna",
      last_name: "Öberg",
      email: "anna@example.com",
      created_at: "2026-12-01T09:30:00",
    },
  ];
  const warning = () => screen.queryByText(/väntande ansökan från/);

  it.each([
    ["the same name", "  anna ", "ÖBERG", ""],
    ["the same e-mail", "Bo", "Ek", " Anna@Example.com "],
  ])("warns and links on %s, without blocking", (_, first, last, email) => {
    render(
      <NewMembershipDialog
        open
        onClose={() => {}}
        pendingApplications={pending}
      />,
    );
    expect(warning()).not.toBeInTheDocument();
    fill("Förnamn", first);
    fill("Efternamn", last);
    fill("E-post", email);
    expect(warning()).toHaveTextContent(
      "Det finns en väntande ansökan från Anna Öberg, inskickad 2026-12-01 09:30:00. Godkänn den i stället.",
    );
    expect(
      screen.getByRole("link", { name: "Godkänn den i stället" }),
    ).toHaveAttribute("href", "/medlem/ansokningar/5");
    expect(screen.getByRole("button", { name: "Skapa" })).toBeEnabled();
  });

  it("tells two applications from the same person apart by when they came in", () => {
    render(
      <NewMembershipDialog
        open
        onClose={() => {}}
        pendingApplications={[
          { ...pending[0], id: 6, created_at: "2026-12-01T14:05:00" },
          ...pending,
        ]}
      />,
    );
    fill("Förnamn", "Anna");
    fill("Efternamn", "Öberg");
    expect(
      screen.getAllByText(/väntande ansökan från/).map((w) => w.textContent),
    ).toEqual([
      expect.stringContaining("inskickad 2026-12-01 14:05:00"),
      expect.stringContaining("inskickad 2026-12-01 09:30:00"),
    ]);
  });

  it("says nothing for only part of the name", () => {
    render(
      <NewMembershipDialog
        open
        onClose={() => {}}
        pendingApplications={pending}
      />,
    );
    fill("Förnamn", "Anna");
    fill("Efternamn", "Berg");
    expect(warning()).not.toBeInTheDocument();
  });

  // The clicks that start a read are awaited, or act() loses track of it.
  const click = (name: string) =>
    act(async () => {
      fireEvent.click(screen.getByRole("button", { name }));
    });
  async function openWithSlowRead() {
    let resolve = (_: typeof pending | null) => {};
    let reject = (_: Error) => {};
    getPendingMock.mockImplementation(
      () => new Promise((ok, no) => ([resolve, reject] = [ok, no])),
    );
    render(<NewMembershipButton />);
    await click("Nytt medlemskap");
    return {
      answer: (applications: typeof pending | null) =>
        act(async () => resolve(applications)),
      drop: () => act(async () => reject(new Error("Failed to fetch"))),
    };
  }
  const failed = () => screen.queryByText(/Det gick inte att kontrollera/);

  it("cannot create until the waiting applications are read", async () => {
    const { answer } = await openWithSlowRead();
    fill("Förnamn", "Anna");
    fill("Efternamn", "Öberg");
    expect(warning()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Skapa" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Kontrollerar..." }),
    ).toBeDisabled();
    await answer(pending);
    expect(warning()).toBeInTheDocument();
    expect(field("Förnamn")).toHaveValue("Anna");
    expect(screen.getByRole("button", { name: "Skapa" })).toBeEnabled();
  });

  it.each([
    ["the server could not read them", "answer"],
    ["the call itself fails", "drop"],
  ] as const)(
    "keeps the form and offers another try when %s",
    async (_, how) => {
      const read = await openWithSlowRead();
      fill("Förnamn", "Anna");
      fill("Efternamn", "Öberg");
      await (how === "drop" ? read.drop() : read.answer(null));
      expect(failed()).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Skapa" })).toBeEnabled();

      await click("Försök igen");
      expect(getPendingMock).toHaveBeenCalledTimes(2);
      expect(
        screen.getByRole("button", { name: "Försök igen" }),
      ).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Kontrollerar..." }),
      ).toBeDisabled();
      await read.answer(pending);
      expect(failed()).not.toBeInTheDocument();
      expect(warning()).toBeInTheDocument();
      expect(field("Förnamn")).toHaveValue("Anna");
      // A page refresh could take the dialog, and the form, with it.
      expect(refreshMock).not.toHaveBeenCalled();
    },
  );

  it("finds the name whichever way its Ö is encoded", () => {
    render(
      <NewMembershipDialog
        open
        onClose={() => {}}
        pendingApplications={pending}
      />,
    );
    fill("Förnamn", "Anna");
    fill("Efternamn", "O\u0308berg");
    expect(warning()).toBeInTheDocument();
  });

  it("shows no hit from the last open while reading again", async () => {
    getPendingMock.mockResolvedValueOnce(pending);
    let answer = (_: typeof pending) => {};
    getPendingMock.mockReturnValue(new Promise((ok) => (answer = ok)));
    render(<NewMembershipButton />);
    const reopen = async () => {
      await click("Nytt medlemskap");
      fill("Förnamn", "Anna");
      fill("Efternamn", "Öberg");
    };
    await reopen();
    expect(warning()).toBeInTheDocument();
    await click("Avbryt");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await reopen();
    expect(warning()).not.toBeInTheDocument();
    // React holds every later transition while a read is unanswered.
    await act(async () => answer([]));
  });

  it("has no link to follow while the membership is being created", async () => {
    let finish = (_: { ok: false; error: string }) => {};
    createMembershipMock.mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    );
    render(
      <NewMembershipDialog
        open
        onClose={() => {}}
        pendingApplications={pending}
      />,
    );
    fill("Förnamn", "Anna");
    fill("Efternamn", "Öberg");
    fireEvent.click(screen.getByRole("button", { name: "Skapa" }));
    await screen.findByRole("button", { name: "Skapar..." });
    expect(warning()).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    finish({ ok: false, error: "Nej" });
    expect(
      await screen.findByRole("link", { name: "Godkänn den i stället" }),
    ).toBeInTheDocument();
  });
});
