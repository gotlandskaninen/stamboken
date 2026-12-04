import { beforeEach, expect, test, vi } from "vitest";
import { fetchApi } from "@/lib/api";
import {
  markNoticesRead,
  reviewBuyerEmail,
  setMailNotices,
} from "@/app/(app)/stamboken/(dashboard)/notiser/actions";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, fetchApi: vi.fn() };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const mockedFetch = vi.mocked(fetchApi);

beforeEach(() => {
  vi.clearAllMocks();
  mockedFetch.mockResolvedValue({ mail_enabled: true });
});

test("every write passes the tab's environment as expectedMode", async () => {
  await markNoticesRead({ all: true }, "demo");
  await setMailNotices(true, "demo");
  await reviewBuyerEmail(7, { confirm: true }, "demo");
  expect(mockedFetch).toHaveBeenCalledTimes(3);
  for (const call of mockedFetch.mock.calls) {
    expect(call[1]).toMatchObject({ expectedMode: "demo" });
  }
});
