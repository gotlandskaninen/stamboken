import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { IndividualAutocomplete } from "@/components/herd/IndividualAutocomplete";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/redux/api/apiSlice", () => ({ useFetchIndividualsQuery: query }));
afterEach(cleanup);

// #875: the server picks and sorts the parents; the list shows them as they come, and says who has left.
it("keeps the server's order, and says which of the herd's rabbits have left", () => {
  const rabbit = (number: string, status: string, herd: string) => ({
    number,
    name: number,
    status,
    herd,
  });
  query.mockReturnValue({
    currentData: {
      herd_list: true,
      items: [
        rabbit("G1-1", "active", "G1"),
        rabbit("G1-2", "slaktad", "G1"),
        rabbit("G1-3", "active", "G2"),
      ],
    },
    isFetching: false,
  });
  render(
    <IndividualAutocomplete
      label="Far"
      sex="male"
      genebankId={1}
      herdId="G1"
      value={null}
      onChange={vi.fn()}
    />,
  );
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "Far" }));
  expect(
    screen
      .getAllByRole("option")
      .map((o) => o.querySelector(".MuiChip-label")?.textContent),
  ).toEqual(["Aktiv", "slaktad", "Flyttad"]);
  expect(query.mock.lastCall![0]).toMatchObject({
    parents: true,
    herd_id: "G1",
    per_page: 200,
  });
});

it("shows the whole list again for a rabbit already chosen", () => {
  query.mockReturnValue({ currentData: { items: [] }, isFetching: false });
  render(
    <IndividualAutocomplete
      label="Far"
      sex="male"
      genebankId={1}
      herdId="G1"
      value={{ number: "G1-1", name: "Bo" } as never}
      onChange={vi.fn()}
    />,
  );
  expect(screen.getByDisplayValue("G1-1 – Bo")).toBeTruthy();
  expect(query.mock.lastCall![0]).toMatchObject({ search: "" });
});

it("does not send the form on Enter while another one is searched for", () => {
  query.mockReturnValue({ currentData: { items: [] }, isFetching: false });
  render(
    <IndividualAutocomplete
      label="Far"
      sex="male"
      genebankId={1}
      herdId="G1"
      value={{ number: "G1-1", name: "Bo" } as never}
      onChange={vi.fn()}
    />,
  );
  const field = screen.getByRole("combobox", { name: "Far" });
  fireEvent.focus(field);
  // fireEvent answers false when the browser's own action, here to send the form, is stopped
  expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(true);
  fireEvent.change(field, { target: { value: "G1-2" } });
  expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(false);
});
