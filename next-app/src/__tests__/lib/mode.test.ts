import { describe, it, expect, afterEach } from "vitest";
import { parseMode, readModeCookieClient, MODE_COOKIE } from "@/lib/mode";

describe("parseMode", () => {
  it("returns 'prod' for the exact string 'prod'", () => {
    expect(parseMode("prod")).toBe("prod");
  });

  it("returns 'demo' for the exact string 'demo'", () => {
    expect(parseMode("demo")).toBe("demo");
  });

  // #320: demo takes an explicit choice. A missing cookie (a failed lookup) must not send a real user's
  // writes to the testmiljö; Flask refuses prod to an account without access.
  it("defaults to 'prod' for undefined", () => {
    expect(parseMode(undefined)).toBe("prod");
  });

  it("is case-sensitive: 'DEMO' is not on the allow-list, defaults to 'prod'", () => {
    expect(parseMode("DEMO")).toBe("prod");
  });

  it("defaults to 'prod' for any unknown value", () => {
    expect(parseMode("anything-else")).toBe("prod");
  });

  it("defaults to 'prod' for the empty string", () => {
    expect(parseMode("")).toBe("prod");
  });
});

describe("readModeCookieClient", () => {
  afterEach(() => {
    // Clear the sb_mode cookie between tests (jsdom persists document.cookie).
    document.cookie = `${MODE_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  });

  it("returns parseMode() of the sb_mode value = 'prod'", () => {
    document.cookie = `${MODE_COOKIE}=prod`;
    expect(readModeCookieClient()).toBe("prod");
  });

  it("returns 'demo' when sb_mode=demo", () => {
    document.cookie = `${MODE_COOKIE}=demo`;
    expect(readModeCookieClient()).toBe("demo");
  });

  it("returns 'prod' when the sb_mode cookie is absent (#320)", () => {
    expect(readModeCookieClient()).toBe("prod");
  });

  it("returns 'prod' for a tampered/unknown sb_mode value", () => {
    document.cookie = `${MODE_COOKIE}=hacked`;
    expect(readModeCookieClient()).toBe("prod");
  });

  // The test host's /api is production's: there the browser is in demo whatever the cookie says,
  // also on a page outside the middleware's matcher (a report link's session has no sb_mode).
  it("returns 'demo' on the test host, with no cookie or an old prod one", () => {
    const { jsdom } = globalThis as unknown as {
      jsdom: { reconfigure(o: { url: string }): void };
    };
    const before = window.location.href;
    jsdom.reconfigure({ url: "https://sb.gotlandskaninen.se/rapport" });
    try {
      expect(readModeCookieClient()).toBe("demo");
      document.cookie = `${MODE_COOKIE}=prod`;
      expect(readModeCookieClient()).toBe("demo");
    } finally {
      document.cookie = `${MODE_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
      jsdom.reconfigure({ url: before });
    }
  });

  it("extracts sb_mode from among other cookies", () => {
    document.cookie = "other=1";
    document.cookie = `${MODE_COOKIE}=prod`;
    document.cookie = "another=2";
    expect(readModeCookieClient()).toBe("prod");
  });
});
