import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "@/i18n";
import { LinkApiBase } from "@/app/(app)/rapport/apiBase";

const requestHeaders = new Headers();
vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));
vi.mock("@/app/(app)/client-providers", () => ({
  ClientProviders: ({ children }: { children: React.ReactNode }) => children,
}));

afterEach(cleanup);

const Base = () => <p>bas {React.useContext(LinkApiBase)}</p>;

// #366: the browser's own calls from the link pages, and the testmiljö banner, follow the host.
it("sends the test host's calls to the test API, with the banner", async () => {
  const { default: Layout } = await import("@/app/(app)/rapport/layout");
  for (const [host, base, banner] of [
    ["sb.gotlandskaninen.se", "bas /api-test", true],
    ["gotlandskaninen.se", "bas /api", false],
  ] as const) {
    requestHeaders.set("host", host);
    render(await Layout({ children: <Base /> }));
    expect(screen.getByText(base)).toBeTruthy();
    expect(!!screen.queryByText(/Allt återställs varje natt/)).toBe(banner);
    cleanup();
  }
});
