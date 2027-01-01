import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { redirect } from "next/navigation";
import { useState, type ComponentProps } from "react";
import "@/i18n";
import { ApiError, fetchApi } from "@/lib/api";
import { ModeProvider } from "@/lib/mode-context";
import { type UserContext, UserProvider } from "@/lib/user-context";
import {
  RegistrationBox,
  type RegistrationStatus,
} from "@/components/individual/RegistrationBox";
import { undoRegistration } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions";
import VerifieraPage from "@/app/(app)/stamboken/verifiera/[uuid]/page";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  fetchApi: vi.fn(),
}));
// the undo dialog counts the rabbit's photos
vi.mock("@/components/individual/photo-actions", () => ({
  listPhotos: vi.fn(async () => ({ ok: false })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const number = "G1-2611";
const individual = { id: 11, number, genebank_id: 1 };
const available: RegistrationStatus = {
  can_undo: true,
  can_correct: true,
  needs_reason: false,
  until: "2026-12-15",
  blocked: null,
  values: {
    number,
    position: 1,
    breeding_id: 2,
    bunny_id: 3,
    litter_size: 2,
    litter_size6w: 2,
    sex: "female",
    color: null,
    name: null,
    color_note: null,
    eye_color: null,
    claw_color: null,
    belly_color: null,
    hair_notes: null,
    rex: false,
    certificate_type: "paper",
    paper_certificate: "123",
    paper_number: number,
  },
};

function blocked(
  title: string,
  detail: string,
  until: string | null = available.until,
): RegistrationStatus {
  return {
    ...available,
    can_undo: false,
    can_correct: false,
    values: null,
    blocked: { title, detail },
    until,
  };
}
function show(
  status: RegistrationStatus,
  manager = false,
  rabbit: ComponentProps<typeof RegistrationBox>["individual"] = individual,
) {
  const onCorrect = vi.fn();
  function Box() {
    const [undoOpen, setUndoOpen] = useState(false);
    return (
      <RegistrationBox
        individual={rabbit}
        status={status}
        onCorrect={onCorrect}
        undoOpen={undoOpen}
        onUndoOpenChange={setUndoOpen}
      />
    );
  }
  render(
    <UserProvider
      user={{ is_admin: false, is_manager: manager ? [1] : [] } as UserContext}
    >
      <ModeProvider mode="demo">
        <Box />
      </ModeProvider>
    </UserProvider>,
  );
  return onCorrect;
}
function confirmDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Ångra" }));
  return within(screen.getByRole("dialog"));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("Registreringen", () => {
  it("shows the herd's deadline and hands correction to the caller", () => {
    const correct = show(available);
    expect(
      screen.getByText(
        "Registrerade du fel? Du kan ångra eller rätta till och med 2026-12-15.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rätta" }));
    expect(correct).toHaveBeenCalledOnce();
  });

  it("offers no correction, in words either, while its certificate is corrected (#870)", () => {
    show({ ...available, can_correct: false });
    expect(
      screen.getByText(
        "Registrerade du fel? Du kan ångra till och med 2026-12-15.",
      ),
    ).toBeTruthy();
    cleanup();
    show({ ...available, can_correct: false, needs_reason: true });
    expect(
      screen.getByText("Du kan ångra registreringen om du anger en anledning."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Rätta" })).toBeNull();
  });

  it("hides the box when the server closes the herd's window", () => {
    show(
      blocked(
        "window_closed",
        "Registreringen gjordes för mer än 7 dagar sedan.",
      ),
    );
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  const noPost =
    "Kaninen registrerades innan det gick att ångra en registrering, eller i gamla appen.";
  it.each([
    ["on the last day for the herd", "2026-12-15", false, true],
    ["past the herd's deadline", "2026-12-14", false, false],
    ["without a certificate date for the herd", null, false, false],
    [
      "past the deadline for a manager who also holds the herd",
      "2026-12-14",
      true,
      true,
    ],
    ["without a deadline for a manager", null, true, true],
  ] as const)(
    "handles a registration without a post %s",
    (_, until, manager, visible) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
      show(blocked("no_registration_post", noPost, until), manager);
      expect(!!screen.queryByRole("heading", { name: "Registreringen" })).toBe(
        visible,
      );
      expect(!!screen.queryByText(noPost)).toBe(visible);
      expect(screen.queryByRole("button")).toBeNull();
    },
  );

  it("shows the server's block detail without actions", () => {
    const detail =
      "En köpbegäran väntar. Avvisa den först, så kan registreringen ångras.";
    show(blocked("sale_request_open", detail));
    expect(screen.getByText(detail)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks the herd to confirm, then shows a server conflict inside the dialog", async () => {
    const detail = "Kaninen är såld. Registreringen kan inte ångras.";
    vi.mocked(fetchApi).mockRejectedValueOnce(
      new ApiError({ status: 409, title: "sold", detail }),
    );
    show(available);
    const dialog = confirmDialog();
    expect(dialog.queryByRole("textbox")).toBeNull();
    expect(dialog.getByText(new RegExp(number))).toBeTruthy();
    expect(
      dialog.getByText(/Pappersintyget kan registreras igen/),
    ).toBeTruthy();
    expect(dialog.getByText(/Raden i kullistan blir ledig igen/)).toBeTruthy();
    expect(fetchApi).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Ångra" }));
    expect((await dialog.findByRole("alert")).textContent).toBe(detail);
    expect(fetchApi).toHaveBeenCalledWith(
      "/v2/individual/11/undo-registration",
      expect.objectContaining({
        method: "POST",
        expectedMode: "demo",
        body: JSON.stringify({ number }),
      }),
    );
    expect(redirect).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "describes a digital registration with a current PDF (%s)",
    (issued) => {
      show(
        {
          ...available,
          values: {
            ...available.values!,
            bunny_id: null,
            certificate_type: "digital",
            paper_certificate: null,
            paper_number: null,
          },
        },
        false,
        {
          ...individual,
          digital_certificate: "123",
          current_certificate: issued
            ? { verification_token: "test-token", issued_at: "2026-12-10" }
            : null,
        },
      );
      const dialog = confirmDialog();
      expect(
        !!dialog.queryByText("Det digitala intyget nr 123 återkallas."),
      ).toBe(issued);
      expect(dialog.queryByText(/Pappersintyget/)).toBeNull();
      expect(
        dialog.getByText(/tas bort om den är tom och oförändrad/),
      ).toBeTruthy();
    },
  );

  it("requires a reason only when the server asks for one", async () => {
    show({ ...available, needs_reason: true }, true);
    expect(screen.queryByText(/till och med/)).toBeNull();
    const dialog = confirmDialog();
    const reason = dialog.getByRole("textbox", { name: "Anledning" });
    const undo = dialog.getByRole("button", {
      name: "Ångra",
    }) as HTMLButtonElement;
    fireEvent.change(reason, { target: { value: "   " } });
    expect(undo.disabled).toBe(true);
    fireEvent.change(reason, { target: { value: "  Fel kull  " } });
    vi.mocked(fetchApi).mockRejectedValueOnce(
      new ApiError({
        status: 409,
        title: "already_undone",
        detail: "Registreringen är redan ångrad.",
      }),
    );
    fireEvent.click(undo);
    await dialog.findByRole("alert");
    expect(fetchApi).toHaveBeenCalledWith(
      "/v2/individual/11/undo-registration",
      expect.objectContaining({
        body: JSON.stringify({ number, reason: "Fel kull" }),
      }),
    );
  });

  it("returns to the rabbit's herd with its number for the undo confirmation", async () => {
    vi.mocked(fetchApi).mockResolvedValueOnce({
      number,
      litter_deleted: false,
      kept: [],
    });
    await undoRegistration(individual.id, { number }, "prod");
    expect(redirect).toHaveBeenCalledWith(
      `/stamboken/min-besattning?tab=breeding&herd=G1&angrad=${number}`,
    );
  });

  it("shows only the revocation on the public check page, even if identifying fields are present", async () => {
    vi.mocked(fetchApi).mockResolvedValueOnce({
      verified: true,
      is_current: false,
      revoked_at: "2026-12-14T12:00:00",
      individual_number: number,
      individual_name: "Testkanin",
      digital_certificate: 98765,
      replaced_by_date: null,
    });
    render(
      await VerifieraPage({ params: Promise.resolve({ uuid: "test-token" }) }),
    );
    expect(
      screen.getByRole("heading", { name: "Intyget är återkallat." }),
    ).toBeTruthy();
    expect(
      screen.getByText("Registreringen ångrades 2026-12-14."),
    ).toBeTruthy();
    expect(screen.queryByText(/G1-2611|Testkanin|98765/)).toBeNull();
    expect(screen.queryByRole("link", { name: /kaninens sida/i })).toBeNull();
  });
});
