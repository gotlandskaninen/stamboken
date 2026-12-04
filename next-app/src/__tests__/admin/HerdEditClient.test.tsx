import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const updateHerd = vi.hoisted(() => vi.fn());
const saveHerdContact = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/app/(app)/stamboken/(dashboard)/admin/besattningar/actions", () => ({
  updateHerd,
  saveHerdContact,
}));

import { HerdEditClient } from "@/app/(app)/stamboken/(dashboard)/admin/besattningar/[herdId]/HerdEditClient";
import type { HerdDetail } from "@/app/(app)/stamboken/(dashboard)/admin/besattningar/[herdId]/page";
import {
  CONFLICT_TEXT,
  type ReaderContact,
} from "@/components/herd-contact/contactTypes";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const persons = [
  { id: 1, name: "Anna Exempel", role: "huvudmedlem" },
  { id: 2, name: "Ida Exempel", role: "familjemedlem" },
];
const row = (
  source: "egen" | "person" | "medlemskap",
  privacy = "private",
) => ({
  source,
  privacy: privacy as "private",
  pending: false,
  alternative: null,
});
const contact = (over: Partial<ReaderContact> = {}): ReaderContact => ({
  mode: "person",
  contact_member: persons[0],
  persons,
  rows: {
    name: row("person"),
    email: row("person"),
    mobile_phone: row("egen"),
    physical_address: row("medlemskap"),
  },
  ...over,
});
const herd = (over: Partial<HerdDetail> = {}): HerdDetail => ({
  id: 5,
  herd: "G1274",
  herd_name: "Exempelgården",
  name: "Anna Exempel",
  name_privacy: "private",
  physical_address: "Byvägen 1|623 00|Roma",
  email: "anna@example.invalid",
  mobile_phone: "070-000 00 00",
  wire_phone: null,
  www: null,
  is_active: true,
  genebank_id: 1,
  genebank_name: "Gotlandskaninen",
  owners: [],
  contact: contact(),
  ...over,
});

describe("HerdEditClient contact", () => {
  it("admin edit shows the two parts and sends contact patch", async () => {
    saveHerdContact.mockResolvedValue({ success: true });
    render(<HerdEditClient herd={herd()} />);
    expect(screen.getByText("Från medlemskapet")).toBeInTheDocument();
    expect(screen.getByText("Egna för besättningen")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Redigera kontakt" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Mobil" }), {
      target: { value: "070-222 22 22" },
    });
    const form = screen
      .getByRole("textbox", { name: "Mobil" })
      .closest("form")!;
    fireEvent.click(within(form).getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(saveHerdContact).toHaveBeenCalledTimes(1));
    expect(saveHerdContact).toHaveBeenCalledWith("G1274", {
      contact: expect.objectContaining({
        rows: {
          mobile_phone: expect.objectContaining({
            source: "egen",
            value: "070-222 22 22",
          }),
        },
      }),
    });
    expect(updateHerd).not.toHaveBeenCalled();
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("admin shows missing contact", () => {
    render(
      <HerdEditClient
        herd={herd({
          name: null,
          email: null,
          mobile_phone: null,
          physical_address: null,
          contact: contact({ mode: "ingen", contact_member: null }),
        })}
      />,
    );
    expect(screen.getByText("Kontakt saknas")).toBeInTheDocument();
  });

  it("the other fields save without contact keys", async () => {
    updateHerd.mockResolvedValue(undefined);
    render(<HerdEditClient herd={herd()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Hemsida" }), {
      target: { value: "https://example.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateHerd).toHaveBeenCalled());
    expect(updateHerd).toHaveBeenCalledWith("G1274", {
      www: "https://example.invalid",
      place_shown: { www: { value: null } },
    });
  });

  it("a phone erased after the form opened is not written back", async () => {
    updateHerd.mockResolvedValue(undefined);
    const { rerender } = render(
      <HerdEditClient herd={herd({ wire_phone: "0498-12 34 56" })} />,
    );
    rerender(<HerdEditClient herd={herd({ wire_phone: null })} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Hemsida" }), {
      target: { value: "https://example.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateHerd).toHaveBeenCalled());
    expect(updateHerd.mock.calls[0][1]).toStrictEqual({
      www: "https://example.invalid",
      place_shown: { www: { value: null } },
    });
  });

  it("a changed phone is sent with the number the form showed", async () => {
    updateHerd.mockResolvedValue(undefined);
    render(<HerdEditClient herd={herd({ wire_phone: "0498-12 34 56" })} />);
    fireEvent.change(
      screen.getByRole("textbox", { name: "Fast telefonnummer" }),
      { target: { value: "0498-99 99 99" } },
    );
    fireEvent.click(screen.getByLabelText("Besättningen är aktiv"));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateHerd).toHaveBeenCalled());
    expect(updateHerd.mock.calls[0][1]).toStrictEqual({
      wire_phone: "0498-99 99 99",
      is_active: false,
      place_shown: { wire_phone: { value: "0498-12 34 56" } },
    });
  });

  it("a 409 shows the conflict and the form follows the reloaded herd", async () => {
    updateHerd.mockResolvedValueOnce({
      error: "Kontaktuppgifterna har ändrats sedan sidan öppnades.",
      status: 409,
      type: "contact-changed",
    });
    const { rerender } = render(
      <HerdEditClient herd={herd({ wire_phone: "0498-12 34 56" })} />,
    );
    const phone = () =>
      screen.getByRole("textbox", { name: "Fast telefonnummer" });
    fireEvent.change(phone(), { target: { value: "0498-99 99 99" } });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(CONFLICT_TEXT);
    expect(refresh).toHaveBeenCalledTimes(1);
    // the number was erased meanwhile: the reloaded form starts from the stored row
    rerender(<HerdEditClient herd={herd({ wire_phone: null })} />);
    expect(phone()).toHaveValue("");
    updateHerd.mockResolvedValueOnce(undefined);
    fireEvent.change(phone(), { target: { value: "0498-99 99 99" } });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Spara" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateHerd).toHaveBeenCalledTimes(2));
    expect(updateHerd.mock.calls[1][1]).toStrictEqual({
      wire_phone: "0498-99 99 99",
      place_shown: { wire_phone: { value: null } },
    });
  });

  it("the page's Spara is disabled while the contact editor is open", () => {
    render(<HerdEditClient herd={herd()} />);
    const page = screen.getByRole("button", { name: "Spara" });
    fireEvent.change(screen.getByRole("textbox", { name: "Hemsida" }), {
      target: { value: "https://example.invalid" },
    });
    expect(page).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Redigera kontakt" }));
    const form = screen
      .getByRole("textbox", { name: "Mobil" })
      .closest("form")!;
    const all = screen.getAllByRole("button", { name: "Spara" });
    const outside = all.filter((b) => !form.contains(b));
    expect(outside).toHaveLength(1);
    expect(outside[0]).toBeDisabled();
  });

  it("Spara is off until a field changes, and a save stays on the page", async () => {
    updateHerd.mockResolvedValue(undefined);
    const { rerender } = render(<HerdEditClient herd={herd()} />);
    const spara = screen.getByRole("button", { name: "Spara" });
    expect(spara).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Hemsida" }), {
      target: { value: "https://example.invalid" },
    });
    fireEvent.click(spara);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Ändringen är sparad.",
    );
    expect(spara).toBeDisabled();
    rerender(
      <HerdEditClient herd={herd({ www: "https://example.invalid" })} />,
    );
    expect(screen.getByText("Ändringen är sparad.")).toBeInTheDocument();
    // a new change clears the receipt
    fireEvent.click(screen.getByLabelText("Besättningen är aktiv"));
    expect(screen.queryByText("Ändringen är sparad.")).toBeNull();
    expect(spara).toBeEnabled();
  });

  it("the fields are locked from the save till the reloaded herd", async () => {
    let done!: () => void;
    updateHerd.mockReturnValue(new Promise<void>((r) => (done = r)));
    const { rerender } = render(<HerdEditClient herd={herd()} />);
    const www = screen.getByRole("textbox", { name: "Hemsida" });
    const active = screen.getByLabelText("Besättningen är aktiv");
    fireEvent.change(www, { target: { value: "https://a.example.invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    try {
      await waitFor(() => expect(updateHerd).toHaveBeenCalled());
      expect(www).toBeDisabled();
      expect(active).toBeDisabled();
      expect(screen.getByRole("button", { name: "Spara" })).toBeDisabled();
    } finally {
      done(); // a transition left pending would hang the later tests
    }
    // the save is over (Redigera follows `pending`), the form still waits for the herd as saved
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Redigera kontakt" }),
      ).toBeEnabled(),
    );
    expect(www).toBeDisabled();
    rerender(
      <HerdEditClient herd={herd({ www: "https://a.example.invalid" })} />,
    );
    expect(www).toBeEnabled();
    expect(active).toBeEnabled();
  });

  it("a herd during the save keeps the draft, the herd after it replaces the form", async () => {
    let done!: () => void;
    updateHerd.mockReturnValue(new Promise<void>((r) => (done = r)));
    const { rerender } = render(<HerdEditClient herd={herd()} />);
    const www = screen.getByRole("textbox", { name: "Hemsida" });
    fireEvent.change(www, { target: { value: "https://a.example.invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    try {
      await waitFor(() => expect(updateHerd).toHaveBeenCalled());
      // the router holds herds back till the save ends; should one come, the draft stays
      rerender(
        <HerdEditClient herd={herd({ www: "https://b.example.invalid" })} />,
      );
      expect(www).toHaveValue("https://a.example.invalid");
    } finally {
      done();
    }
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(www).toHaveValue("https://a.example.invalid");
    // the reload asked for after the answer is after the write
    rerender(
      <HerdEditClient herd={herd({ www: "https://b.example.invalid" })} />,
    );
    expect(www).toHaveValue("https://b.example.invalid");
    expect(screen.getByRole("button", { name: "Spara" })).toBeDisabled();
  });

  it("reloads during the save do not leave a phantom switch change", async () => {
    let done!: () => void;
    updateHerd.mockReturnValueOnce(new Promise<void>((r) => (done = r)));
    const { rerender } = render(<HerdEditClient herd={herd()} />);
    fireEvent.click(screen.getByLabelText("Besättningen är aktiv"));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    try {
      await waitFor(() => expect(updateHerd).toHaveBeenCalled());
      // two reloads before the answer, of unknown age
      rerender(<HerdEditClient herd={herd({ is_active: false })} />);
      rerender(<HerdEditClient herd={herd({ is_active: true })} />);
    } finally {
      done();
    }
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    rerender(<HerdEditClient herd={herd({ is_active: false })} />);
    expect(screen.getByLabelText("Besättningen är aktiv")).not.toBeChecked();
    updateHerd.mockResolvedValue(undefined);
    fireEvent.change(
      screen.getByRole("textbox", { name: "Fast telefonnummer" }),
      { target: { value: "0498-11 11 11" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateHerd).toHaveBeenCalledTimes(2));
    expect(updateHerd.mock.calls[1][1]).not.toHaveProperty("is_active");
  });

  it("after a save the reloaded herd replaces the whole form", async () => {
    updateHerd.mockResolvedValue(undefined);
    const { rerender } = render(
      <HerdEditClient herd={herd({ wire_phone: "0498-12 34 56" })} />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Hemsida" }), {
      target: { value: "https://example.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await screen.findByText("Ändringen är sparad.");
    // meanwhile another admin erased the phone and made the herd inactive
    rerender(
      <HerdEditClient
        herd={herd({ www: "https://example.invalid", is_active: false })}
      />,
    );
    expect(screen.getByLabelText("Besättningen är aktiv")).not.toBeChecked();
    expect(
      screen.getByRole("textbox", { name: "Fast telefonnummer" }),
    ).toHaveValue("");
    expect(screen.getByRole("button", { name: "Spara" })).toBeDisabled();
    expect(screen.getByText("Ändringen är sparad.")).toBeInTheDocument();
  });

  it("a form without a draft follows a herd reloaded by a contact answer", async () => {
    updateHerd.mockResolvedValue(undefined);
    const { rerender } = render(
      <HerdEditClient herd={herd({ wire_phone: "111" })} />,
    );
    // saved as 222 in another tab, then a contact answer here reloads the herd
    rerender(<HerdEditClient herd={herd({ wire_phone: "222" })} />);
    const phone = screen.getByRole("textbox", { name: "Fast telefonnummer" });
    expect(phone).toHaveValue("222");
    fireEvent.change(phone, { target: { value: "333" } });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateHerd).toHaveBeenCalled());
    expect(updateHerd.mock.calls[0][1]).toStrictEqual({
      wire_phone: "333",
      place_shown: { wire_phone: { value: "222" } },
    });
  });

  it("a new save clears the old error at once", async () => {
    updateHerd.mockResolvedValueOnce({ error: "Något gick fel.", status: 500 });
    render(<HerdEditClient herd={herd()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Hemsida" }), {
      target: { value: "https://example.invalid" },
    });
    const spara = screen.getByRole("button", { name: "Spara" });
    fireEvent.click(spara);
    await screen.findByRole("alert");
    await waitFor(() => expect(spara).toBeEnabled());
    // the real router holds the transition till the reload: the old error must not wait for it
    let done!: () => void;
    updateHerd.mockReturnValueOnce(new Promise<void>((r) => (done = r)));
    fireEvent.click(spara);
    try {
      await waitFor(() => expect(updateHerd).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      done();
    }
  });

  it("the owners heading reads its count as a word apart", () => {
    const owners = [
      { id: 1, username: "anna", fullname: "Anna Exempel" },
      { id: 2, username: "ida", fullname: null },
    ];
    render(<HerdEditClient herd={herd({ owners })} />);
    // a screen reader reads the text as is: "Ägare2" without the space
    expect(screen.getByRole("heading", { name: /Ägare/ }).textContent).toBe(
      "Ägare 2",
    );
    expect(screen.getByRole("link", { name: "Anna Exempel" })).toHaveAttribute(
      "href",
      "/stamboken/admin/anvandare/1",
    );
    expect(screen.getByRole("link", { name: "ida" })).toBeInTheDocument();
  });

  it("focus goes back to Redigera when the editor closes", () => {
    render(<HerdEditClient herd={herd()} />);
    fireEvent.click(screen.getByRole("button", { name: "Redigera kontakt" }));
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(
      screen.getByRole("button", { name: "Redigera kontakt" }),
    ).toHaveFocus();
  });

  it("the admin page names Profil → Kontakt without linking to the admin's own profile", () => {
    render(<HerdEditClient herd={herd()} />);
    expect(
      screen.getByText(/ändrar Anna själv under Profil → Kontakt/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Profil → Kontakt" })).toBeNull();
  });

  it("shows missing contact for a kept fritext name without persons", () => {
    const fritext = contact({
      mode: "fritext",
      contact_member: null,
      persons: [],
    });
    render(<HerdEditClient herd={herd({ contact: fritext })} />);
    expect(screen.getByText("Kontakt saknas")).toBeInTheDocument();
    cleanup();
    render(<HerdEditClient herd={herd()} />);
    expect(screen.queryByText("Kontakt saknas")).toBeNull();
  });

  it("a failed save keeps the draft and allows a retry", async () => {
    saveHerdContact
      .mockResolvedValueOnce({
        success: false,
        error: "Kunde inte nå servern. Försök igen.",
      })
      .mockResolvedValueOnce({ success: true });
    render(<HerdEditClient herd={herd()} />);
    fireEvent.click(screen.getByRole("button", { name: "Redigera kontakt" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Mobil" }), {
      target: { value: "070-222 22 22" },
    });
    const form = screen
      .getByRole("textbox", { name: "Mobil" })
      .closest("form")!;
    fireEvent.click(within(form).getByRole("button", { name: "Spara" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("textbox", { name: "Mobil" })).toHaveValue(
      "070-222 22 22",
    );
    fireEvent.click(within(form).getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(saveHerdContact).toHaveBeenCalledTimes(2));
  });

  it("the contact editor cannot be opened while the page save is pending", async () => {
    let done!: () => void;
    updateHerd.mockReturnValue(new Promise<void>((r) => (done = r)));
    render(<HerdEditClient herd={herd()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Hemsida" }), {
      target: { value: "https://example.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateHerd).toHaveBeenCalled());
    const edit = screen.getByRole("button", { name: "Redigera kontakt" });
    expect((edit as HTMLButtonElement).disabled).toBe(true);
    done();
    await waitFor(() =>
      expect((edit as HTMLButtonElement).disabled).toBe(false),
    );
  });

  const asking = () =>
    herd({
      contact: contact({
        rows: {
          ...contact().rows,
          mobile_phone: {
            ...row("egen"),
            pending: true,
            alternative: "070-111 11 11",
          },
        },
      }),
    });
  const btn = (n: string) =>
    screen.getByRole("button", { name: n }) as HTMLButtonElement;

  it("the answer buttons wait while the page saves", async () => {
    let done!: () => void;
    updateHerd.mockReturnValue(new Promise<void>((r) => (done = r)));
    render(<HerdEditClient herd={asking()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Hemsida" }), {
      target: { value: "https://example.invalid" },
    });
    fireEvent.click(btn("Spara"));
    await waitFor(() => expect(updateHerd).toHaveBeenCalled());
    expect(btn("Ja, behåll").disabled).toBe(true);
    fireEvent.click(btn("Ja, behåll"));
    expect(saveHerdContact).not.toHaveBeenCalled();
    done();
    await waitFor(() => expect(btn("Ja, behåll").disabled).toBe(false));
  });

  it("the page Spara waits while an answer is pending", async () => {
    let done!: (r: { success: true }) => void;
    saveHerdContact.mockReturnValue(new Promise((r) => (done = r)));
    render(<HerdEditClient herd={asking()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Hemsida" }), {
      target: { value: "https://example.invalid" },
    });
    fireEvent.click(btn("Ja, behåll"));
    await waitFor(() => expect(saveHerdContact).toHaveBeenCalled());
    expect(btn("Spara").disabled).toBe(true);
    expect(btn("Redigera kontakt").disabled).toBe(true);
    fireEvent.click(btn("Spara"));
    expect(updateHerd).not.toHaveBeenCalled();
    done({ success: true });
    await waitFor(() => expect(btn("Spara").disabled).toBe(false));
  });
});
