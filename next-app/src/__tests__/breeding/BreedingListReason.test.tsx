import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import { BreedingList } from "@/components/herd/BreedingList";
import { SnackbarProvider } from "@/components/SnackbarProvider";
import { UserProvider, type UserContext } from "@/lib/user-context";

vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
// A plain input in place of the calendar field: this test is about the reason, not the picker.
vi.mock("@mui/x-date-pickers/DatePicker", () => ({
  DatePicker: (props: {
    label: string;
    value: Date | null;
    onChange: (d: Date | null) => void;
  }) => (
    <input
      aria-label={props.label}
      defaultValue={props.value ? props.value.toISOString().slice(0, 10) : ""}
      onChange={(e) =>
        props.onChange(e.target.value ? new Date(e.target.value) : null)
      }
    />
  ),
}));

const litter = (individuals: unknown[]) => ({
  id: 1,
  breeding_herd: "G1",
  mother: "G1-1",
  father: "G2-1",
  birth_date: "2026-03-15",
  breed_date: "2026-02-12",
  litter_size: 2,
  litter_size6w: 2,
  individuals,
});

const user = (is_owner: string[] | null) =>
  ({ is_owner, is_manager: [1] }) as unknown as UserContext;

function setup(owner: string[] | null, individuals: unknown[]) {
  const onUpdate = vi.fn(async () => true);
  render(
    <ThemeProvider theme={createTheme()}>
      <SnackbarProvider>
        <UserProvider user={user(owner)}>
          <BreedingList
            breedings={[litter(individuals)]}
            isLoading={false}
            onUpdate={onUpdate}
            openId={1}
          />
        </UserProvider>
      </SnackbarProvider>
    </ThemeProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "breeding.edit" }));
  return onUpdate;
}

const changeDate = () =>
  fireEvent.change(screen.getByLabelText("breeding.birthDate"), {
    target: { value: "2026-03-20" },
  });

Element.prototype.scrollIntoView = vi.fn();

afterEach(cleanup);

describe("BreedingList: the reason for a changed birth date (#484)", () => {
  it("asks a non-owner, once the date changes on a litter with rabbits, and sends it", async () => {
    const onUpdate = setup(["G9"], [{ number: "G1-2601" }]);
    expect(screen.queryByLabelText(/breeding.reason$/)).toBeNull();
    changeDate();
    const field = screen.getByLabelText(/breeding.reason/);
    expect(screen.getByText("breeding.reasonHelp")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    expect(onUpdate).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: " Skrev fel dag " } });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        birth_date: "2026-03-20",
        reason: "Skrev fel dag",
      }),
    );
  });

  it("asks neither the owner nor for a litter without rabbits", () => {
    setup(["G1"], [{ number: "G1-2601" }]);
    changeDate();
    expect(screen.queryByLabelText(/breeding.reason/)).toBeNull();
    cleanup();
    setup(["G9"], []);
    changeDate();
    expect(screen.queryByLabelText(/breeding.reason/)).toBeNull();
  });

  it("sends no reason typed for a date that was put back", async () => {
    const onUpdate = setup(["G9"], [{ number: "G1-2601" }]);
    changeDate();
    fireEvent.click(screen.getByRole("button", { name: "common.save" })); // refused: no reason yet
    fireEvent.change(screen.getByLabelText(/breeding.reason/), {
      target: { value: "Skrev fel dag" },
    });
    fireEvent.change(screen.getByLabelText("breeding.birthDate"), {
      target: { value: "2026-03-15" },
    });
    expect(screen.queryByLabelText(/breeding.reason/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    expect(onUpdate).toHaveBeenCalledWith(
      expect.not.objectContaining({ reason: expect.anything() }),
    );
    changeDate(); // another day: the field comes back empty
    expect(screen.getByLabelText(/breeding.reason/)).toHaveValue("");
  });

  it("shows the server's refusal at the reason field", async () => {
    const onUpdate = setup(["G9"], [{ number: "G1-2601" }]);
    onUpdate.mockResolvedValueOnce({
      reasonError: "Ange en anledning.",
    } as never);
    changeDate();
    fireEvent.change(screen.getByLabelText(/breeding.reason/), {
      target: { value: "x" },
    });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    expect(await screen.findByText("Ange en anledning.")).toBeVisible();
  });

  it("shows the field when the server asks a user the client took for an owner", async () => {
    const onUpdate = setup(["G1"], [{ number: "G1-2601" }]);
    onUpdate.mockResolvedValueOnce({
      reasonError: "Ange en anledning.",
    } as never);
    changeDate();
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    const field = await screen.findByLabelText(/breeding.reason/);
    expect(screen.getByText("Ange en anledning.")).toBeVisible();
    fireEvent.change(field, { target: { value: "Fel dag" } });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    expect(onUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: "Fel dag" }),
    );
  });
});
