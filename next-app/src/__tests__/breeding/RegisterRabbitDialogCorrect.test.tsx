import "@/i18n";
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import {
  RegisterRabbitDialog,
  type RegistrationCorrection,
} from "@/components/herd/RegisterRabbitDialog";
import { clickInAct } from "./clickInAct";

const actions = vi.hoisted(() => ({
  correctRegistration: vi.fn(),
  getReceiptRegistration: vi.fn(),
  getCorrectionLitters: vi.fn(),
  promoteBunny: vi.fn(),
  getColors: vi.fn(async () => ({})),
  suggestIndividualNumber: vi.fn(),
  checkIndividualNumber: vi.fn(),
  askFirstLitter: vi.fn(),
  registerIndividual: vi.fn(),
}));
vi.mock(
  "@/components/register/PaperNumberBoxes",
  () => import("../paperNumberStub"),
);
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/actions",
  () => actions,
);
vi.mock("@/lib/mode-context", () => ({ useMode: () => "demo" }));
vi.mock("@/lib/user-context", () => ({
  useUser: () => ({ is_owner: ["G1"], fullname: "Testkonto" }),
  useOptionalUser: () => null,
}));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const values = {
  number: "G1-2612",
  breeding_id: 10,
  bunny_id: 42,
  position: 2,
  litter_size: 4,
  litter_size6w: 3,
  sex: "male",
  color: "svart",
  name: "Unge B",
  eye_color: "brun",
  claw_color: "mörk",
  belly_color: "vit",
  color_note: "brokig",
  hair_notes: "kort",
  rex: true,
  certificate_type: "paper" as const,
  paper_number: "G1-2611",
  paper_certificate: "SYN-123",
};
const litters = [
  {
    id: 10,
    mother_name: "Luna",
    father_name: "Storm",
    birth_date: "2026-03-01",
    litter_number: 1,
    registration_closed: "litter_size" as const,
  },
  {
    id: 12,
    birth_date: "2025-12-01",
    litter_number: 8,
    registration_closed: "ceiling" as const,
  },
  {
    id: 13,
    birth_date: "2025-11-01",
    registration_closed: "no_litter_number" as const,
  },
  {
    id: 11,
    mother: "G1-2411",
    mother_name: "Flora",
    father: "G2-2412",
    birth_date: "2026-04-02",
    litter_number: 2,
    litter_size: 4,
    litter_size6w: 3,
  },
];
const form = (
  initial: RegistrationCorrection["values"] = values,
  needsReason = false,
  options: RegistrationCorrection["litters"] = litters,
  onClose: () => void = () => {},
) => (
  <RegisterRabbitDialog
    open
    herdId="G1"
    onClose={onClose}
    breeding={litters[0]}
    correct={{
      individualId: 7,
      number: values.number,
      values: initial,
      litters: options,
      needsReason,
    }}
  />
);
function mockPreviews(overrides = {}) {
  actions.suggestIndividualNumber.mockImplementation(async (id: number) => ({
    success: true,
    data: {
      breeding_id: id,
      suggested: id === 10 ? "G1-2611" : "G1-2621",
      suggested_position: 1,
      available_positions: [1, 2],
      can_register: true,
      can_issue_certificate: true,
      ...overrides,
      rows: [
        {
          id: id === 10 ? 41 : 51,
          position: 1,
          row: 1,
          label: "Rad A",
          fate: "undecided",
        },
        {
          id: id === 10 ? 42 : 52,
          position: 2,
          row: 2,
          label: "Rad B",
          fate: "undecided",
        },
      ],
    },
  }));
  actions.checkIndividualNumber.mockResolvedValue({
    success: true,
    data: { status: "match", stamboken_number: values.number, conflicts: [] },
  });
}
function open(needsReason = false) {
  mockPreviews();
  return render(form(values, needsReason));
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  sessionStorage.clear();
});

it("opens with the current rabbit, its own row and the transcribed paper", async () => {
  open();
  expect(
    screen.getByRole("dialog", { name: "Rätta registreringen" }),
  ).toBeVisible();
  for (const value of [
    "Unge B",
    "brun",
    "mörk",
    "vit",
    "brokig",
    "kort",
    "svart",
    "SYN-123",
    "G1-2611",
    "4",
    "3",
  ])
    expect(screen.getByDisplayValue(value)).toBeVisible();
  expect(screen.getByLabelText(/^Kön/)).toHaveValue("male");
  expect(screen.getByLabelText(/^Päls/)).toHaveValue("rex");
  expect(screen.getByRole("heading", { name: "Kull och rad" })).toBeVisible();
  expect(
    screen.getByText(
      "Kullen efter Luna × Storm, född 1 mars 2026. Numret är G1-2612.",
    ),
  ).toBeVisible();
  expect(screen.queryByLabelText("Kull")).toBeNull();
  expect(screen.queryByLabelText("Rad i kullistan")).toBeNull();
  await clickInAct("Byt rad eller kull");
  expect(screen.getByLabelText("Kull")).toHaveValue("10");
  expect(await screen.findByLabelText("Rad i kullistan")).toHaveValue("2");
  await waitFor(() =>
    expect(actions.checkIndividualNumber).toHaveBeenCalledWith(
      expect.objectContaining({
        individual_id: 7,
        breeding_id: 10,
        bunny_id: 42,
        paper_number: "G1-2611",
        paper_certificate: "SYN-123",
      }),
      "demo",
    ),
  );
  expect(actions.suggestIndividualNumber).toHaveBeenCalledWith(
    10,
    undefined,
    7,
  );
  expect(screen.queryByText("Ta foto av intyget")).toBeNull();
  expect(screen.queryByText(/Uppgifterna jag har fyllt i/)).toBeNull();
  expect(actions.askFirstLitter).not.toHaveBeenCalled();
});

it.each([null, "brun"])(
  "discloses the optional fields when eye colour is %s",
  async (eye_color) => {
    mockPreviews();
    render(
      form({
        ...values,
        color_note: null,
        eye_color,
        claw_color: null,
        belly_color: null,
        hair_notes: null,
      }),
    );
    const toggle = screen.getByRole("button", {
      name: eye_color ? "Färre uppgifter" : "Fler uppgifter",
    });
    expect(toggle).toHaveAttribute("aria-expanded", String(!!eye_color));
    const labels = [
      "Färganteckning",
      "Ögonfärg",
      "Klofärg",
      "Bukfärg",
      "Avvikande hårlag",
    ];
    for (const label of labels)
      expect(!!screen.queryByRole("textbox", { name: label })).toBe(
        !!eye_color,
      );
    if (!eye_color) await clickInAct("Fler uppgifter");
    for (const label of labels)
      expect(screen.getByLabelText(label)).toBeVisible();
    await clickInAct("Färre uppgifter");
    expect(screen.queryByRole("textbox", { name: "Ögonfärg" })).toBeNull();
  },
);

it.each([
  ["Kull", "11", "G1-2621"],
  ["Rad i kullistan", "1", "G1-2611"],
])(
  "restores the original litter and row after changing %s",
  async (label, value, number) => {
    open();
    await clickInAct("Byt rad eller kull");
    expect(
      screen.queryByRole("button", { name: "Byt rad eller kull" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Behåll kull och rad" }),
    ).toBeVisible();
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    expect(await screen.findByText(`Numret blir ${number}.`)).toBeVisible();
    await clickInAct("Behåll kull och rad");
    expect(screen.queryByLabelText("Kull")).toBeNull();
    expect(screen.queryByText(/^Numret blir/)).toBeNull();
    await clickInAct("Byt rad eller kull");
    expect(screen.getByLabelText("Kull")).toHaveValue("10");
    expect(screen.getByLabelText("Rad i kullistan")).toHaveValue("2");
    expect(
      screen.getByRole("button", { name: "Spara rättelsen" }),
    ).toBeEnabled();
  },
);

it("opens the litter controls when the litter cannot accept the rabbit", async () => {
  mockPreviews({ can_register: false });
  render(form());
  expect(screen.queryByLabelText("Kull")).toBeNull();
  expect(
    await screen.findByText("Det går inte att spara. Se texten vid Kull."),
  ).toBeVisible();
  expect(
    screen.getByText("Antal registrerade kaniner matchar redan kullstorleken."),
  ).toBeVisible();
  expect(screen.getByLabelText("Kull")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Byt rad eller kull" }),
  ).toBeNull();
});

it("opens the litter controls when a save fails", async () => {
  open();
  expect(screen.queryByLabelText("Kull")).toBeNull();
  actions.correctRegistration.mockResolvedValue({
    success: false,
    error: "Kullen har ändrats.",
  });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Spara rättelsen" }),
    ).toBeEnabled(),
  );
  await clickInAct("Spara rättelsen");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Kullen har ändrats.",
  );
  expect(screen.getByLabelText("Kull")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Byt rad eller kull" }),
  ).toBeNull();
});

it("shows the litter controls and paper number hint for an invalid paper number", () => {
  open();
  expect(screen.queryByLabelText("Kull")).toBeNull();
  fireEvent.change(screen.getByLabelText(/^Individnummer på pappret/), {
    target: { value: "G" },
  });
  expect(
    screen.getByText("Det går inte att spara. Se texten vid Kull."),
  ).toBeVisible();
  expect(
    screen.getByText(
      "Individnumret börjar med besättningen, till exempel G1972-2611. Intygsnumret skriver du i fältet Intygsnummer.",
    ),
  ).toBeVisible();
  expect(screen.getByLabelText("Kull")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Byt rad eller kull" }),
  ).toBeNull();
});

it("shows the previewed number when the paper number changes on the same row", async () => {
  open();
  actions.checkIndividualNumber.mockResolvedValue({
    success: true,
    data: { stamboken_number: "G1-2613" },
  });
  fireEvent.change(screen.getByLabelText(/^Individnummer på pappret/), {
    target: { value: "G1-2614" },
  });
  expect(await screen.findByText("Numret blir G1-2613.")).toBeVisible();
});

it("lists born litters by birth date, newest first across years", async () => {
  open();
  await clickInAct("Byt rad eller kull");
  expect(
    within(screen.getByLabelText("Kull"))
      .getAllByRole("option")
      .map((o) => o.getAttribute("value")),
  ).toEqual(["11", "10", "12", "13"]);
  const options = within(screen.getByLabelText("Kull"));
  expect(options.getByRole("option", { name: /Kull 1$/ })).toBeEnabled();
  expect(
    options.getByRole("option", { name: /Kull 8 \(kullen är full\)/ }),
  ).toBeDisabled();
  expect(
    options.getByRole("option", { name: /\(saknar kullnummer\)/ }),
  ).toBeDisabled();
});

it("shows the colour number, name and description in the registration colour picker", async () => {
  actions.getColors.mockResolvedValueOnce({
    Gotlandskanin: [
      { id: 22, name: "Viltgrå", comment: "Grå med viltteckning" },
    ],
  });
  open();
  const color = await screen.findByRole("combobox", { name: /Färg/ });
  fireEvent.keyDown(color, { key: "ArrowDown" });
  expect(
    await screen.findByRole("option", {
      name: /22 Viltgrå.*Grå med viltteckning/,
    }),
  ).toBeVisible();
});

it("offers only open roster rows and the rabbit's own position", async () => {
  mockPreviews();
  const suggestion = {
    has_roster: true,
    suggested: "G1-2611",
    suggested_position: 1,
    available_positions: [1, 2, 3, 4, 5, 6, 7, 8, 9],
    can_register: true,
    can_issue_certificate: true,
    rows: [
      { id: 41, position: 1, fate: "undecided" },
      { id: 42, position: 2, fate: "kept_unregistered" },
      { id: 43, position: 3, fate: "undecided" },
      { id: 44, position: 4, fate: "died" },
    ],
  };
  actions.suggestIndividualNumber
    .mockResolvedValueOnce({ success: true, data: suggestion })
    .mockResolvedValueOnce({
      success: true,
      data: { ...suggestion, rows: [] }, // every row in the other litter already has a rabbit
    });
  render(form(values));
  await clickInAct("Byt rad eller kull");
  const slot = screen.getByLabelText("Rad i kullistan");
  await waitFor(() => expect(slot).toBeEnabled());
  expect(
    within(slot)
      .getAllByRole("option")
      .map((o) => o.textContent),
  ).toEqual(["G1-2611", "G1-2612", "G1-2613"]);
  expect(slot).toHaveValue("2");
  fireEvent.change(screen.getByLabelText("Kull"), { target: { value: "11" } });
  await screen.findByText("Kullen har inga öppna rader i kullistan.");
  expect(
    within(screen.getByLabelText("Rad i kullistan")).queryAllByRole("option"),
  ).toHaveLength(0);
  expect(
    screen.getByRole("button", { name: "Spara rättelsen" }),
  ).toBeDisabled();
});

it.each(["digital", "paper"] as const)(
  "selects another free position in its own litter without a roster row (%s)",
  async (certificateType) => {
    mockPreviews();
    actions.suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        suggested: "G1-2611",
        suggested_position: 1,
        available_positions: [1, 2, 3],
        rows: [],
        can_register: true,
        can_issue_certificate: true,
      },
    });
    actions.correctRegistration.mockResolvedValue({
      success: true,
      number: "G1-2613",
    });
    render(
      form({
        ...values,
        bunny_id: null,
        certificate_type: certificateType,
        paper_number: certificateType === "paper" ? values.paper_number : null,
        paper_certificate:
          certificateType === "paper" ? values.paper_certificate : null,
      }),
    );
    await clickInAct("Byt rad eller kull");
    const slot = screen.getByLabelText("Rad i kullistan");
    expect(
      await within(slot).findByRole("option", { name: "G1-2613" }),
    ).toBeVisible();
    expect(screen.queryByText(/^Numret blir/)).toBeNull();
    fireEvent.change(slot, { target: { value: "3" } });
    expect(
      screen.getByText(
        certificateType === "digital"
          ? "Numret blir G1-2613. Intyget ersätts."
          : "Numret blir G1-2613.",
      ),
    ).toBeVisible();
    if (certificateType === "paper")
      await waitFor(() =>
        expect(actions.checkIndividualNumber).toHaveBeenCalledWith(
          expect.objectContaining({
            position: 3,
            paper_number: values.paper_number,
          }),
          "demo",
        ),
      );
    await clickInAct("Spara rättelsen");
    expect(actions.correctRegistration).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        values: expect.objectContaining({
          position: 3,
          bunny_id: null,
          ...(certificateType === "digital" && {
            expected_number: "G1-2613",
            expected_row: 0,
          }),
        }),
      }),
      "demo",
    );
  },
);

it("keeps the opening snapshot and edits when a stale save gets a 409", async () => {
  const view = open(true);
  const detail = "Någon har ändrat kaninen. Ladda om sidan.";
  actions.correctRegistration.mockResolvedValue({
    success: false,
    error: detail,
    status: 409,
  });
  expect(
    screen.getByRole("button", { name: "Spara rättelsen" }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Anledning (obligatorisk)"), {
    target: { value: "Fel rad" },
  });
  fireEvent.change(screen.getByLabelText("Namn"), {
    target: { value: "Unge C" },
  });
  await clickInAct("Byt rad eller kull");
  fireEvent.change(screen.getByLabelText("Kull"), { target: { value: "11" } });
  view.rerender(form({ ...values, sex: "female" }, true));
  await waitFor(() =>
    expect(screen.getByLabelText("Rad i kullistan")).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("Rad i kullistan"), {
    target: { value: "2" },
  });
  expect(
    screen.getByText(
      "Kaninen flyttas till kullen efter Flora × G2-2412, född 2 april 2026, och får numret G1-2622.",
    ),
  ).toBeVisible();
  expect(screen.getByText("Numret blir G1-2622.")).toBeVisible();
  await clickInAct("Spara rättelsen");
  expect(await screen.findByRole("alert")).toHaveTextContent(detail);
  expect(screen.getByLabelText("Namn")).toHaveValue("Unge C");
  expect(screen.getByLabelText("Kull")).toHaveValue("11");
  const [id, body, env] = actions.correctRegistration.mock.calls[0];
  expect([id, env]).toEqual([7, "demo"]);
  expect(body).toMatchObject({
    shown: values,
    reason: "Fel rad",
    values: { name: "Unge C", breeding_id: 11, position: 2, bunny_id: 52 },
  });
  for (const key of [
    "registration_key",
    "attested",
    "litter_number",
    "photo_item_id",
    "photo_note",
    "without_photo_reason",
  ])
    expect(body.values).not.toHaveProperty(key);
  expect(sessionStorage.length).toBe(0);
});

it.each([
  [
    "certificate_quota_exceeded",
    "har 3 levande efter 6 veckor. Stämmer inte antalet? Rätta det under Kullar och parningar, Redigera.",
  ],
  [
    "litter_size6w_required",
    "saknar antalet levande efter 6 veckor. Fyll i det under Kullar och parningar, Redigera.",
  ],
])("explains %s at the selected litter", async (reason, detail) => {
  const count = reason === "litter_size6w_required" ? null : 3;
  mockPreviews({
    can_issue_certificate: false,
    certificate_blocked_reason: reason,
    certified_max_count: count,
  });
  actions.suggestIndividualNumber.mockResolvedValueOnce({
    success: true,
    data: { can_register: true, can_issue_certificate: true },
  });
  render(
    form(
      values,
      false,
      litters.map((l) => (l.id === 11 ? { ...l, litter_size6w: count } : l)),
    ),
  );
  await clickInAct("Byt rad eller kull");
  fireEvent.change(screen.getByLabelText("Kull"), { target: { value: "11" } });
  expect(
    await screen.findByText(
      `Kullen efter Flora × G2-2412, född 2 april 2026, ${detail}`,
    ),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Spara rättelsen" }),
  ).toBeDisabled();
  expect(
    !!screen.queryByText("Det går inte att spara. Se texten vid Kull."),
  ).toBe(count !== null);
});

it("opens both registration actions directly from the new rabbit's receipt", async () => {
  mockPreviews();
  const digital = {
    ...values,
    certificate_type: "digital",
    paper_number: null,
    paper_certificate: null,
  };
  actions.promoteBunny.mockResolvedValue({
    success: true,
    data: {
      individual: { id: 7, number: values.number },
      certificate: "123",
      certificate_error: null,
    },
  });
  actions.getReceiptRegistration.mockResolvedValue({
    values: digital,
    can_undo: true,
    can_correct: true,
    needs_reason: false,
    blocked: null,
    until: null,
  });
  actions.getCorrectionLitters.mockResolvedValue(litters);
  function Receipt() {
    const [open, setOpen] = useState(true);
    return (
      <RegisterRabbitDialog
        open={open}
        herdId="G1"
        onClose={() => setOpen(false)}
        breeding={{ ...litters[0], litter_size: 4, litter_size6w: 3 }}
        bunny={{
          id: 42,
          breeding_id: 10,
          slot_order: 2,
          observed_sex: "male",
          observed_color: "svart",
          label: "Unge B",
          notes: null,
          fate: "undecided",
          provisional_number: values.number,
          individual: null,
        }}
      />
    );
  }
  render(<Receipt />);
  await clickInAct("Registrera");
  await clickInAct("Ångra");
  expect(
    screen.getByRole("dialog", { name: "Ångra registreringen?" }),
  ).toHaveTextContent("Det digitala intyget nr 123 återkallas.");
  await clickInAct("Avbryt");
  await clickInAct("Rätta");
  expect(
    screen.getByRole("dialog", { name: "Rätta registreringen" }),
  ).toBeVisible();
  expect(screen.getByLabelText("Namn")).toHaveValue("Unge B");
  expect(actions.getReceiptRegistration).toHaveBeenCalledWith(7, "demo");
  await clickInAct("Avbryt");
  expect(screen.getByRole("button", { name: "Rätta" })).toBeVisible();
  await clickInAct("Rätta");
  actions.correctRegistration.mockResolvedValue({
    success: true,
    number: "G1-2613",
  });
  await clickInAct("Spara rättelsen");
  await waitFor(() => expect(screen.queryAllByRole("dialog")).toHaveLength(0));
});

it("opens the litter controls when its own litter lacks the six-week count", async () => {
  mockPreviews({
    can_issue_certificate: false,
    certificate_blocked_reason: "litter_size6w_required",
  });
  render(form({ ...values, litter_size6w: null }));
  expect(
    await screen.findByText(/saknar antalet levande efter 6 veckor/),
  ).toBeVisible();
  expect(screen.getByLabelText("Kull")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Spara rättelsen" }),
  ).toBeDisabled();
});

it("keeps a load error for the rabbit's litter after Behåll kull och rad", async () => {
  let fail: (value: unknown) => void = () => {};
  actions.suggestIndividualNumber.mockReturnValue(
    new Promise((resolve) => {
      fail = resolve;
    }),
  );
  render(form());
  await clickInAct("Byt rad eller kull");
  await act(async () => fail({ success: false, error: "unexpected_error" }));
  const alert = await screen.findByRole("alert");
  await clickInAct("Behåll kull och rad");
  expect(screen.getByRole("alert")).toBe(alert);
  expect(screen.getByLabelText("Kull")).toBeVisible();
});

it("Back does what Avbryt does (#689)", () => {
  mockPreviews();
  const onClose = vi.fn();
  render(form(values, false, litters, onClose));
  act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
  expect(onClose).toHaveBeenCalledOnce();
});

it.each([
  ["a receipt on Min besättning", "/stamboken/min-besattning", "push"],
  ["the rabbit's own page", "/stamboken/individ/G1-2612", "replace"],
] as const)(
  "saved from %s, goes to the rabbit with %s (#689)",
  async (_, path, how) => {
    window.history.replaceState(null, "", path);
    mockPreviews();
    actions.correctRegistration.mockResolvedValue({
      success: true,
      number: "G1-2612",
    });
    open();
    await clickInAct("Spara rättelsen");
    await waitFor(() =>
      expect(router[how]).toHaveBeenCalledWith("/stamboken/individ/G1-2612"),
    );
    window.history.replaceState(null, "", "/");
  },
);

it("Back asks before a changed correction is lost (#689)", () => {
  mockPreviews();
  const onClose = vi.fn();
  render(form(values, false, litters, onClose));
  fireEvent.change(screen.getByDisplayValue("Unge B"), {
    target: { value: "Unge C" },
  });
  act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
  expect(screen.getByText("Stäng utan att spara?")).toBeVisible();
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Fortsätt fylla i" }));
  expect(screen.getByDisplayValue("Unge C")).toBeTruthy();
});
