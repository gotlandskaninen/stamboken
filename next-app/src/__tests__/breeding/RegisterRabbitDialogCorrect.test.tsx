import "@/i18n";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RegisterRabbitDialog } from "@/components/herd/RegisterRabbitDialog";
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
  "@/app/(app)/stamboken/(dashboard)/min-besattning/actions",
  () => actions,
);
vi.mock("@/lib/mode-context", () => ({ useMode: () => "demo" }));
vi.mock("@/lib/user-context", () => ({
  useUser: () => ({ is_owner: ["G1"], fullname: "Testkonto" }),
  useOptionalUser: () => null,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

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
  { id: 10, birth_date: "2026-03-01", litter_number: 1 },
  {
    id: 11,
    birth_date: "2026-04-02",
    litter_number: 2,
    litter_size: 4,
    litter_size6w: 3,
  },
];
const form = (initial = values, needsReason = false) => (
  <RegisterRabbitDialog
    open
    herdId="G1"
    onClose={() => {}}
    breeding={litters[0]}
    correct={{
      individualId: 7,
      number: values.number,
      values: initial,
      litters,
      needsReason,
    }}
  />
);
function mockPreviews() {
  actions.suggestIndividualNumber.mockImplementation(async (id: number) => ({
    success: true,
    data: {
      breeding_id: id,
      suggested: id === 10 ? "G1-2611" : "G1-2621",
      suggested_position: 1,
      available_positions: [1, 2],
      can_register: true,
      can_issue_certificate: true,
      rows: [
        { id: id === 10 ? 41 : 51, position: 1, row: 1, label: "Rad A" },
        { id: id === 10 ? 42 : 52, position: 2, row: 2, label: "Rad B" },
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
  expect(screen.getByLabelText("Kull")).toHaveValue("10");
  expect(await screen.findByLabelText("Välj position")).toHaveValue("2");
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
  fireEvent.change(screen.getByLabelText("Anledning"), {
    target: { value: "Fel rad" },
  });
  fireEvent.change(screen.getByLabelText("Namn"), {
    target: { value: "Unge C" },
  });
  fireEvent.change(screen.getByLabelText("Kull"), { target: { value: "11" } });
  view.rerender(form({ ...values, sex: "female" }, true));
  await waitFor(() =>
    expect(screen.getByLabelText("Välj position")).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("Välj position"), {
    target: { value: "2" },
  });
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
  render(
    <RegisterRabbitDialog
      open
      herdId="G1"
      onClose={() => {}}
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
    />,
  );
  await clickInAct("Registrera");
  await clickInAct("Ångra");
  expect(
    screen.getByRole("dialog", { name: "Ångra registreringen?" }),
  ).toHaveTextContent("Det digitala intyget nr 123 återkallas.");
  await clickInAct("Avbryt");
  await clickInAct("Ångra och rätta");
  expect(
    screen.getByRole("dialog", { name: "Rätta registreringen" }),
  ).toBeVisible();
  expect(screen.getByLabelText("Namn")).toHaveValue("Unge B");
  expect(actions.getReceiptRegistration).toHaveBeenCalledWith(7, "demo");
});
