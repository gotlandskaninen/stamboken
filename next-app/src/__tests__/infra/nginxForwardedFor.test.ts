import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// next-app hands the last X-Forwarded-For entry to Flask's rate limiter,
// so nginx must overwrite/append it on EVERY location that proxies to next-app.
// A location that sets neither lets the client send its own address, e.g. a
// server action POSTed to /_next/probe, which Next forwards to the page that
// owns the action.
const NGINX_DIR = path.resolve(__dirname, "../../../../nginx");

function confFiles(): string[] {
  return fs
    .readdirSync(NGINX_DIR, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".conf"))
    .sort();
}

/**
 * Every `location … { … }` block that proxies to next-app, comments removed,
 * with the proxy_set_header lines in effect there. nginx inherits them from the
 * enclosing level only when a level has none of its own
 * (ngx_http_proxy_module, proxy_set_header).
 */
function nextAppLocations(conf: string) {
  const lines = conf.split("\n").filter((l) => !l.trim().startsWith("#"));
  const found: { header: string; headers: string }[] = [];
  // The proxy_set_header lines of each enclosing block, innermost last.
  const levels: string[][] = [[]];
  const inEffect = () => levels.findLast((l) => l.length > 0) ?? [];
  const ownHeaders = (from: number) => {
    const own: string[] = [];
    let depth = 0;
    for (let j = from; j < lines.length; j++) {
      if (depth === 1 && /^\s*proxy_set_header\s/.test(lines[j]))
        own.push(lines[j]);
      depth += (lines[j].match(/\{/g) ?? []).length;
      depth -= (lines[j].match(/\}/g) ?? []).length;
      if (depth <= 0) break;
    }
    return own;
  };
  for (let i = 0; i < lines.length; i++) {
    const opens = (lines[i].match(/\{/g) ?? []).length;
    const closes = (lines[i].match(/\}/g) ?? []).length;
    if (opens > closes) levels.push(ownHeaders(i));
    if (closes > opens) levels.pop();
    if (!/^\s*location\s.*\{\s*$/.test(lines[i])) continue;
    let depth = 0;
    let proxies = false;
    for (let j = i; j < lines.length; j++) {
      // Only the block's own proxy_pass: a nested location is listed by itself.
      if (
        depth === 1 &&
        /proxy_pass\s+http:\/\/(nextjs|next-app)\b/.test(lines[j])
      )
        proxies = true;
      depth += (lines[j].match(/\{/g) ?? []).length;
      depth -= (lines[j].match(/\}/g) ?? []).length;
      if (depth <= 0) break;
    }
    if (proxies)
      found.push({ header: lines[i].trim(), headers: inEffect().join("\n") });
  }
  return found;
}

describe("nginx forwarding headers for next-app", () => {
  const files = confFiles();

  it("finds the nginx configs", () => {
    expect(files).toContain("production/herdbook-production.conf");
  });

  // A file with no such location (upstreams, a redirect-only vhost) has
  // nothing to check, and an empty suite fails.
  const proxying = files
    .map((file) => ({
      file,
      locations: nextAppLocations(
        fs.readFileSync(path.join(NGINX_DIR, file), "utf8"),
      ),
    }))
    .filter(({ locations }) => locations.length > 0);

  it("covers the public host", () => {
    expect(proxying.map(({ file }) => file)).toContain(
      "production/gotlandskaninen.conf",
    );
  });

  describe.each(proxying)("$file", ({ locations }) => {
    it.each(locations.map((l) => [l.header, l.headers]))(
      "%s sets X-Real-IP and X-Forwarded-For",
      (_header, headers) => {
        expect(headers).toMatch(
          /proxy_set_header\s+X-Real-IP\s+\$remote_addr;/,
        );
        // $http_x_forwarded_for would hand the client's own header through.
        expect(headers).toMatch(
          /proxy_set_header\s+X-Forwarded-For\s+(\$proxy_add_x_forwarded_for|\$remote_addr);/,
        );
      },
    );
  });
});
