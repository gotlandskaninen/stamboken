import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// A v1 digital certificate's QR code points at HERDBOOK_HOST +
// /individual/<number>/verify. When that host is the public one, nginx must
// send the scan on to the legacy app, which is the only one that answers it.
const CONF = path.resolve(
  __dirname,
  "../../../../nginx/production/gotlandskaninen.conf",
);

describe("v1 certificate QR on the public host", () => {
  const conf = fs.readFileSync(CONF, "utf8");
  // nginx: an exact or `^~` prefix location wins over any regex; otherwise the
  // first regex location that matches, in the order written.
  const locations = [
    ...conf.matchAll(/^\s*location (=|\^~|~\*?) (\S+) \{(.*(?:\n.*)?)/gm),
  ];
  const redirected = (url: string) => {
    const winner =
      locations.find(
        ([, kind, path]) =>
          (kind === "=" && url === path) ||
          (kind === "^~" && url.startsWith(path)),
      ) ??
      locations.find(
        ([, kind, pattern]) =>
          kind.startsWith("~") &&
          new RegExp(pattern, kind === "~*" ? "i" : "").test(url),
      );
    return /^\s*return 301 https:\/\/stamboken\.gotlandskaninen\.se\$request_uri;/.test(
      winner?.[3] ?? "",
    );
  };

  it.each([
    ["/individual/G1234-2102/verify", true],
    ["/individual/M12-2201/verify", true],
    ["/individual/G1234-2102/verify/extra", false],
    ["/individual//verify", false],
    ["/stamboken/verifiera/9b2f0c1e-0000-4000-8000-000000000000", false],
  ])("%s → %s", (url, expected) => {
    expect(redirected(url)).toBe(expected);
  });
});
