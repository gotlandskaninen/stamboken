import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { Mode } from "@/lib/mode";
import { ProdAccessGate } from "@/components/shell/ProdAccessGate";

const mocks = vi.hoisted(() => ({
  mode: "prod" as Mode,
  prodAccess: false,
  setMode: vi.fn(async () => {}),
  refresh: vi.fn(),
}));

vi.mock("@/lib/mode-context", () => ({ useMode: () => mocks.mode }));
vi.mock("@/lib/user-context", () => ({
  useUser: () => ({ v2_prod_access: mocks.prodAccess }),
}));
vi.mock("@/app/(app)/(auth)/actions", () => ({ setMode: mocks.setMode }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

const page = () =>
  render(
    <ProdAccessGate>
      <p>Sidan</p>
    </ProdAccessGate>,
  );

// #320: with no sb_mode (a failed lookup) an account without access reads riktiga stamboken, where Flask
// refuses every page. It is told why and taken to the testmiljö instead of "Något gick fel".
describe("ProdAccessGate", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_API_TEST_URL", "/api-test");
    mocks.mode = "prod";
    mocks.prodAccess = false;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("tells an account without access why, and takes it to the testmiljö", async () => {
    page();
    expect(screen.queryByText("Sidan")).not.toBeInTheDocument();
    expect(
      screen.getByText(/inte tillgång till riktiga stamboken än/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Gå till testmiljön" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(mocks.setMode).toHaveBeenCalledWith("demo");
  });

  it.each([
    ["an account with access", () => (mocks.prodAccess = true)],
    ["the testmiljö", () => (mocks.mode = "demo")],
    [
      "a stack without a testmiljö",
      () => vi.stubEnv("NEXT_PUBLIC_API_TEST_URL", ""),
    ],
  ])("shows the page to %s", (_name, arrange) => {
    arrange();
    page();
    expect(screen.getByText("Sidan")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
