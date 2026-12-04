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

type Block = { header: string; own: string[]; blocks: Block[] };

/** The config as a tree of blocks with their own directives, comments removed. */
function parse(conf: string): Block {
  const root: Block = { header: "", own: [], blocks: [] };
  const stack = [root];
  let words = "";
  // As nginx reads it: `#` starts a comment only where a word could start,
  // and is plain text inside quotes or a word.
  const tokens = conf.match(
    /"[^"]*"|'[^']*'|#.*|[{};]|\s+|[^{};"'\s#][^{};"'\s]*/g,
  );
  for (const token of tokens ?? []) {
    if (token.startsWith("#")) continue;
    const block = stack[stack.length - 1];
    if (token === "{") {
      const child = { header: words.trim(), own: [], blocks: [] };
      block.blocks.push(child);
      stack.push(child);
    } else if (token === "}") stack.pop();
    else if (token === ";") block.own.push(words.trim());
    else {
      words += token;
      continue;
    }
    words = "";
  }
  return root;
}

/** proxy_pass in the block or in its `if`/`limit_except`, not in a nested location. */
function proxiesToNext(block: Block): boolean {
  return (
    block.own.some((d) =>
      /^proxy_pass\s+http:\/\/(nextjs|next-app)\b/.test(d),
    ) ||
    block.blocks.some(
      (b) => !b.header.startsWith("location") && proxiesToNext(b),
    )
  );
}

/**
 * Every location that proxies to next-app, with the proxy_set_header lines in
 * effect there. nginx inherits them from the enclosing level only when a level
 * has none of its own (ngx_http_proxy_module, proxy_set_header). A level with
 * an `include` may have some, so it inherits nothing here.
 */
function nextAppLocations(conf: string) {
  const found: { header: string; headers: string }[] = [];
  const walk = (block: Block, outer: string[]) => {
    const own = block.own.filter((d) =>
      /^(proxy_set_header|include)\s/.test(d),
    );
    const inEffect = own.length > 0 ? own : outer;
    if (block.header.startsWith("location") && proxiesToNext(block))
      found.push({
        header: block.header,
        headers: inEffect.map((d) => `${d};`).join("\n"),
      });
    block.blocks.forEach((b) => walk(b, inEffect));
  };
  walk(parse(conf), []);
  return found;
}

describe("nginx forwarding headers for next-app", () => {
  const files = confFiles();

  const parent = `location / {
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_pass http://nextjs;`;

  it.each([
    "location /a { client_max_body_size 1M; proxy_set_header Host $host; proxy_pass http://nextjs; }",
    "location /a { include more.conf; proxy_pass http://nextjs; }",
  ])("sees that a nested level stops the inheritance: %s", (nested) => {
    const [, inner] = nextAppLocations(`${parent}\n${nested}\n}`);
    expect(inner.headers).not.toContain("X-Forwarded-For");
  });

  it.each([
    "location /a { client_max_body_size 1M;# big\nproxy_set_header Host $host; proxy_pass http://nextjs; }",
    'add_header X-Note "a #b";\nlocation /a { proxy_set_header Host $host; proxy_pass http://nextjs; }',
  ])("reads # as nginx does: %s", (nested) => {
    const found = nextAppLocations(`${parent}\n${nested}\n}`);
    expect(found.map((l) => l.header)).toEqual(["location /", "location /a"]);
    expect(found[1].headers).toBe("proxy_set_header Host $host;");
  });

  it("sees a proxy_pass inside an if", () => {
    expect(
      nextAppLocations("location /a { if ($x) { proxy_pass http://nextjs; } }"),
    ).toEqual([{ header: "location /a", headers: "" }]);
  });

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
