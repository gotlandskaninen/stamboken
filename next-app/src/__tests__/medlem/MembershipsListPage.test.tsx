import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import MembershipsListPage from "@/app/(app)/medlem/matrikel/page";

const { fetchApi, getUser } = vi.hoisted(() => ({
  fetchApi: vi.fn(),
  getUser: vi.fn(),
}));
vi.mock("@/lib/api", () => ({ fetchApi }));
vi.mock("@/lib/auth", () => ({ getUser }));
// The page's search params, as the client filters read them from the URL.
let urlParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/x",
  useSearchParams: () => urlParams,
}));
vi.mock("@/app/(app)/medlem/matrikel/MembershipsGridClient", () => ({
  MembershipsGridClient: () => null,
}));
vi.mock("@/app/(app)/medlem/matrikel/NewMembershipDialog", () => ({
  NewMembershipButton: ({
    pendingApplications,
  }: {
    pendingApplications: unknown;
  }) => <pre data-testid="pending">{JSON.stringify(pendingApplications)}</pre>,
}));
vi.mock("@/app/(app)/medlem/matrikel/ExportButtons", () => ({
  ExportButtons: () => null,
}));

afterEach(cleanup);

it.each([
  [["G", "M"], "G"], // a repeated key counts with its first value (#467)
  ["X", ""],
  ["M", "M"],
])(
  "passes only a single G or M on to the API and the filter (%j)",
  async (raw, expected) => {
    fetchApi.mockResolvedValue({ items: [], total: 0, page: 1, per_page: 25 });
    getUser.mockResolvedValue({ is_admin: false });
    urlParams = new URLSearchParams(
      [raw].flat().map((v) => ["active_herd", v as string]),
    );
    const { container } = render(
      await MembershipsListPage({
        // A repeated ?active_herd= arrives as an array.
        searchParams: Promise.resolve({
          active_herd: raw as unknown as string,
        }),
      }),
    );
    const url = new URL(fetchApi.mock.calls.at(-1)![0], "http://x");
    expect(url.searchParams.get("active_herd") ?? "").toBe(expected);
    expect(
      container.querySelector<HTMLInputElement>('input[name="active_herd"]')!
        .value,
    ).toBe(expected);
  },
);

it("sends no status the filter cannot show, and the field shows Alla (#467)", async () => {
  fetchApi.mockResolvedValue({ items: [], total: 0, page: 1, per_page: 25 });
  getUser.mockResolvedValue({ is_admin: false });
  urlParams = new URLSearchParams("status=okand&search=Anna&search=Bo");
  const { container } = render(
    await MembershipsListPage({
      searchParams: Promise.resolve({
        status: "okand",
        search: ["Anna", "Bo"] as unknown as string,
      }),
    }),
  );
  const url = new URL(fetchApi.mock.calls.at(-1)![0], "http://x");
  expect(url.searchParams.has("status")).toBe(false);
  expect(url.searchParams.get("search")).toBe("Anna");
  expect(
    container.querySelector<HTMLInputElement>('input[name="status"]')!.value,
  ).toBe("");
  expect(
    container.querySelector<HTMLInputElement>(
      'form[role="search"] input[type="text"]',
    )!.value,
  ).toBe("Anna");
});

const list = { items: [], total: 60, page: 1, per_page: 25 };

it.each([
  ["newest", "newest"],
  ["okand", ""],
])("keeps only a sort the field offers (%s, #362)", async (raw, expected) => {
  fetchApi.mockResolvedValue(list);
  getUser.mockResolvedValue({ is_admin: false });
  urlParams = new URLSearchParams({ sort: raw });
  const { container } = render(
    await MembershipsListPage({
      searchParams: Promise.resolve({ sort: raw }),
    }),
  );
  const url = new URL(fetchApi.mock.calls.at(-1)![0], "http://x");
  expect(url.searchParams.get("sort") ?? "").toBe(expected);
  expect(
    container.querySelector<HTMLInputElement>('input[name="sort"]')!.value,
  ).toBe(expected);
  const next = new URL(
    container.querySelector("a[href*='page=2']")!.getAttribute("href")!,
    "http://x",
  );
  expect(next.searchParams.get("sort") ?? "").toBe(expected);
});

it("hands the dialog only name and e-mail of the pending applications (#362)", async () => {
  const application = {
    id: 5,
    first_name: "Anna",
    last_name: "Ek",
    email: "anna@example.com",
  };
  fetchApi.mockImplementation(async (path: string) =>
    path.startsWith("/v2/member-applications")
      ? { items: [{ ...application, phone: "000" }] }
      : list,
  );
  getUser.mockResolvedValue({ is_matrikel_admin: true });
  urlParams = new URLSearchParams();
  const { getByTestId } = render(
    await MembershipsListPage({ searchParams: Promise.resolve({}) }),
  );
  expect(JSON.parse(getByTestId("pending").textContent!)).toEqual([
    application,
  ]);
});

it("shows the list and tells the dialog when the applications cannot be read, and asks for none without edit rights", async () => {
  fetchApi.mockImplementation(async (path: string) => {
    if (path.startsWith("/v2/member-applications")) throw new Error("nere");
    return list;
  });
  urlParams = new URLSearchParams();
  getUser.mockResolvedValue({ is_admin: true });
  const { getByTestId } = render(
    await MembershipsListPage({ searchParams: Promise.resolve({}) }),
  );
  expect(getByTestId("pending")).toHaveTextContent("null");
  cleanup();
  fetchApi.mockClear();
  getUser.mockResolvedValue({ is_manager: [1] });
  render(await MembershipsListPage({ searchParams: Promise.resolve({}) }));
  expect(fetchApi.mock.calls.map((c) => c[0])).not.toContainEqual(
    expect.stringContaining("member-applications"),
  );
});
