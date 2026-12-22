import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ApplicationDetailClient } from "@/app/(app)/medlem/ansokningar/[id]/ApplicationDetailClient";

vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/(app)/medlem/ansokningar/actions", () => ({
  approveApplication: vi.fn(),
  rejectApplication: vi.fn(),
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: vi.fn() }),
}));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ addNotification: vi.fn() }),
}));

afterEach(cleanup);

it("says what approving does and where the welcome mail goes (#362)", () => {
  render(
    <ApplicationDetailClient
      applicationId={1}
      email="anna@example.com"
      status="pending"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Godkänn" }));
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "Godkänn skapar medlemskapet med nästa lediga medlemsnummer och skickar välkomstmejlet till anna@example.com. Det går inte att ångra.",
  );
});
