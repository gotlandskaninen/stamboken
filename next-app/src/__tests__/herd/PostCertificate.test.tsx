import "@/i18n";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PostCertificate } from "@/components/herd/PostCertificate";

afterEach(cleanup);

describe("PostCertificate (#939)", () => {
  it("sends what the form holds, without the empty lines, and says what happens next", async () => {
    const send = vi.fn(async () => ({ ok: true as const, data: { id: 7 } }));
    render(
      <PostCertificate
        facts={[
          ["Intygsnummer", "23999"],
          ["Mor", ""],
        ]}
        send={send}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Jag skickar intyget med post" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    expect(send).toHaveBeenCalledWith(
      "Jag skickar intyget med post.\nIntygsnummer: 23999",
    );
    expect((await screen.findByRole("status")).textContent).toContain(
      "ärende 7",
    );
  });
});
