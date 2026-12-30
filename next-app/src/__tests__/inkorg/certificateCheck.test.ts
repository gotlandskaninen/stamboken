import { afterEach, expect, it, vi } from "vitest";
import {
  checkCertificate,
  checkReportCertificate,
} from "@/app/(app)/stamboken/(dashboard)/inskick/ny/certificateCheck";

const answered = () =>
  vi.fn(async (url: string) => {
    void url;
    return new Response(JSON.stringify({ rows: { far: "finns" } }));
  });

afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = "sb_mode=; max-age=0";
});

it("asks the API of the mode the form was opened in, and nothing after a switch (#786)", async () => {
  const fetch = answered();
  vi.stubGlobal("fetch", fetch);
  document.cookie = "sb_mode=prod";
  expect(await checkCertificate("G1", { far: "G1-2101" }, "prod")).toEqual({
    far: "finns",
  });
  expect(fetch.mock.calls[0][0]).toBe(
    "/api/v2/inkorg/intygskontroll?far=G1-2101&herd=G1",
  );
  expect(await checkCertificate("G1", {}, "demo")).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("asks through the link's own API, as the link (#786)", async () => {
  const fetch = answered();
  vi.stubGlobal("fetch", fetch);
  await checkReportCertificate(
    "G1",
    2025,
    { mor: "G1-2102" },
    { link: "/api-test" },
  );
  expect(fetch.mock.calls[0][0]).toBe(
    "/api-test/v2/arsrapport/besattning/G1/2025/intygskontroll?mor=G1-2102&via=lank",
  );
});

it("says nothing when the API refuses or cannot be reached (#786)", async () => {
  document.cookie = "sb_mode=prod";
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 403 }));
  expect(await checkCertificate("G1", {}, "prod")).toBeNull();
  vi.stubGlobal("fetch", async () => {
    throw new Error("offline");
  });
  expect(await checkCertificate("G1", {}, "prod")).toBeNull();
});
