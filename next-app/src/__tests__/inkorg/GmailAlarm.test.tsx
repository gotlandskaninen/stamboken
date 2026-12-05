import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { fetchApi } from "@/lib/api";
import { GmailAlarm } from "@/app/(app)/stamboken/(dashboard)/inkorg/GmailAlarm";

vi.mock("@/lib/api", () => ({ fetchApi: vi.fn() }));

const api = vi.mocked(fetchApi);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

type Status = {
  enabled: boolean;
  last_run_at: string | null;
  last_error: string | null;
  alarm: boolean;
  spam_unread: number | null;
};

const ok: Status = {
  enabled: true,
  last_run_at: "2026-12-05T12:00:00+00:00",
  last_error: null,
  alarm: false,
  spam_unread: 0,
};

async function show(
  gmail: Partial<typeof ok> & { spam_unread?: number | null },
) {
  api.mockResolvedValue({ gmail: { ...ok, ...gmail } });
  const { container } = render(<>{await GmailAlarm()}</>);
  return container;
}

describe("GmailAlarm", () => {
  it("says nothing when the reader runs and spam has nothing unread", async () => {
    expect((await show({})).textContent).toBe("");
    expect((await show({ spam_unread: null })).textContent).toBe("");
  });

  it("counts the unread mail in spam, in a note and not an alarm", async () => {
    await show({ spam_unread: 2 });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByText(/^2 olästa mejl i skräpposten i föreningens brevlåda\./),
    ).toBeInTheDocument();
    cleanup();
    await show({ spam_unread: 1 });
    expect(screen.getByText(/^1 oläst mejl i skräpposten/)).toBeInTheDocument();
  });

  it("leaves the spam out while reading is off", async () => {
    expect((await show({ enabled: false, spam_unread: 4 })).textContent).toBe(
      "",
    );
  });

  it("shows the alarm and the spam together", async () => {
    await show({
      alarm: true,
      last_error: "g0001: ValueError",
      spam_unread: 3,
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Fel vid inläsning av mejl: g0001: ValueError",
    );
    expect(screen.getByText(/^3 olästa mejl/)).toBeInTheDocument();
  });
});
