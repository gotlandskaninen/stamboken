import { act, fireEvent, screen } from "@testing-library/react";

/**
 * Clicks "Ja, numrera om och registrera" in an awaited act. The button shows while the registration's transition is
 * still ending; fireEvent's own sync act can then drop the render React has queued, and the dialog never updates
 * again. Only act drops it, a click in a browser does not.
 */
export const confirmRenumber = async () => {
  const button = await screen.findByRole("button", {
    name: "Ja, numrera om och registrera",
  });
  await act(async () => {
    fireEvent.click(button);
  });
};
