import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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
/** An answer shows a moment before the buttons are free again. */
const press = async (name: string) => {
  const button = (await screen.findByRole("button", {
    name,
  })) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
};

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
    expect(screen.getByText("Kaninen finns i en nyare annons.")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ändra annonsen" }).getAttribute("href"),
    ).toBe("/stamboken/annonser/7");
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

  it("takes a second link opened in the same tab, and forgets the first ad", async () => {
    look.mockImplementation(async (token) =>
      token === "7.token" ? view : { ...view, id: 8, title: "Andra" },
    );
    open();
    await press("Ta bort annonsen");
    window.location.hash = "8.token";
    await screen.findByRole("heading", { name: "Andra" });
    expect(window.location.hash).toBe("");
    expect(screen.queryByText(/Det går inte att ångra/)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Testa" })).toBeNull();
    expect(look).toHaveBeenLastCalledWith("8.token");
  });

  it("offers the ad when the link died with a lost answer, else all ads", async () => {
    const extend = vi.mocked(actions.extendByLink);
    extend.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    extend.mockResolvedValue({
      ok: false,
      status: 404,
      error: "Länken gäller inte längre.",
    });
    open();
    await press("Förläng 90 dagar");
    await screen.findByRole("alert");
    await press("Förläng 90 dagar");
    expect(
      (await screen.findByRole("link", { name: "Se annonsen" })).getAttribute(
        "href",
      ),
    ).toBe("/annonser/7");
    cleanup();
    look.mockResolvedValue({ ok: false, status: 404, error: "Borta." });
    window.history.replaceState(null, "", "/annonser/forlang#7.token");
    open();
    expect(
      (await screen.findByRole("link", { name: "Alla annonser" })).getAttribute(
        "href",
      ),
    ).toBe("/annonser");
  });

  it("shows nothing of the first ad while the second link is looked up", async () => {
    look.mockImplementation((token) =>
      token === "7.token" ? Promise.resolve(view) : new Promise(() => {}),
    );
    open();
    await screen.findByRole("heading", { name: "Testa" });
    window.location.hash = "8.token";
    await waitFor(() => expect(look).toHaveBeenCalledWith("8.token"));
    expect(screen.queryByRole("heading", { name: "Testa" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Förläng|Ta bort/ }),
    ).toBeNull();
  });

  it("drops a late answer for the link that was replaced", async () => {
    let late!: (answer: typeof view) => void;
    look.mockImplementation((token) =>
      token === "7.token"
        ? new Promise((resolve) => (late = resolve))
        : Promise.resolve({ ...view, id: 8, title: "Andra" }),
    );
    open();
    window.location.hash = "8.token";
    await waitFor(() => expect(look).toHaveBeenCalledWith("8.token"));
    await act(async () => late(view));
    await screen.findByRole("heading", { name: "Andra" });
    expect(screen.queryByRole("heading", { name: "Testa" })).toBeNull();
  });
});
