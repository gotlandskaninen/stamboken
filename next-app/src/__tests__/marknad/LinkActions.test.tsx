import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LinkActions } from "@/components/marknad/LinkActions.client";
import * as actions from "@/app/(app)/(public)/annonser/actions";

vi.mock("@/app/(app)/(public)/annonser/actions", () => ({
  lookUpLink: vi.fn(),
  extendByLink: vi.fn(),
  endByLink: vi.fn(),
}));

afterEach(cleanup);
const look = vi.mocked(actions.lookUpLink);
const view = {
  ok: true as const,
  id: 7,
  title: "Testa",
  expires_at: "2099-01-05T10:00:00+00:00",
  may_extend: true,
  reason: null,
};
beforeEach(() => {
  vi.resetAllMocks();
  look.mockResolvedValue(view);
  window.history.replaceState(null, "", "/annonser/forlang#7.token");
});
const open = () =>
  render(
    <StrictMode>
      <LinkActions />
    </StrictMode>,
  );
const press = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }));

describe("the reminder's link", () => {
  it("opening the extend page posts nothing but the lookup", async () => {
    open();
    await screen.findByRole("button", { name: "Förläng 90 dagar" });
    expect(look).toHaveBeenCalledTimes(1);
    expect(look).toHaveBeenCalledWith("7.token");
    expect(actions.extendByLink).not.toHaveBeenCalled();
    expect(actions.endByLink).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
    expect(
      screen.getByText("Annonsen ligger uppe till 5 januari 2099."),
    ).toBeTruthy();
  });

  it("speaks of an ad that has run out in the past tense", async () => {
    look.mockResolvedValue({
      ...view,
      expires_at: "2020-01-05T10:00:00+00:00",
    });
    open();
    expect(
      await screen.findByText("Annonsen låg uppe till 5 januari 2020."),
    ).toBeTruthy();
  });

  it("extends once, and then has no button left", async () => {
    vi.mocked(actions.extendByLink).mockResolvedValue({
      ok: true,
      expires_at: "2027-04-05T10:00:00+00:00",
    });
    open();
    await press("Förläng 90 dagar");
    expect(
      await screen.findByText("Den ligger nu uppe till 5 april 2027."),
    ).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(actions.extendByLink).toHaveBeenCalledWith("7.token");
  });

  it("says why it cannot be extended, and removes after a question", async () => {
    look.mockResolvedValue({
      ...view,
      may_extend: false,
      reason: "Kaninen finns i en nyare annons.",
    });
    vi.mocked(actions.endByLink).mockResolvedValue({ ok: true });
    open();
    await press("Ta bort annonsen");
    expect(actions.endByLink).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Förläng/ })).toBeNull();
    await press("Ta bort annonsen");
    expect(await screen.findByText("Annonsen är borttagen.")).toBeTruthy();
    expect(actions.endByLink).toHaveBeenCalledWith("7.token");
  });

  it("shows the server's words for a link that no longer works", async () => {
    look.mockResolvedValue({
      ok: false,
      status: 404,
      error: "Länken gäller inte längre.",
    });
    open();
    expect(await screen.findByText("Länken gäller inte längre.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks for the mail's link when the address has none", () => {
    window.history.replaceState(null, "", "/annonser/forlang");
    open();
    expect(
      screen.getByText("Öppna länken i mejlet för att förlänga annonsen."),
    ).toBeTruthy();
    expect(look).not.toHaveBeenCalled();
  });
});
