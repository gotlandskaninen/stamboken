import { act, fireEvent, screen } from "@testing-library/react";

/**
 * Clicks the button in an awaited act. A button that shows while the registration's transition is still ending
 * could be clicked in fireEvent's own sync act; act's sync exit then drops the render React has queued, and the
 * dialog no longer updates at that priority. Only act drops it, a click in a browser does not.
 */
export const clickInAct = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
  });
};

export const confirmRenumber = () =>
  clickInAct("Ja, numrera om och registrera");
