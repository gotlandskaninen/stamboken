import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// nginx inherits add_header from the level above only when a block has no
// add_header of its own. A location that adds e.g. Cache-Control must
// therefore repeat its server's headers, or its responses go out without them.
const PROD_DIR = path.resolve(__dirname, "../../../../nginx/production");

type Block = {
  head: string;
  headers: string[];
  includes: string[];
  serverName?: string;
  children: Block[];
};

/** The block tree of an nginx config: comments dropped, `;` and braces in quotes kept. */
function parse(text: string): Block {
  const root: Block = { head: "", headers: [], includes: [], children: [] };
  const stack = [root];
  let buf = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "#" && !quoted) {
      while (i < text.length && text[i] !== "\n") i++;
      buf += " ";
      continue;
    }
    if (ch === '"') quoted = !quoted;
    if (quoted) {
      buf += ch;
    } else if (ch === "{") {
      const block = {
        head: buf.trim(),
        headers: [],
        includes: [],
        children: [],
      };
      stack.at(-1)!.children.push(block);
      stack.push(block);
      buf = "";
    } else if (ch === "}") {
      stack.pop();
      buf = "";
    } else if (ch === ";") {
      const stmt = buf.trim().replace(/\s+/g, " ");
      if (stmt.startsWith("add_header ")) stack.at(-1)!.headers.push(stmt);
      if (stmt.startsWith("include ")) stack.at(-1)!.includes.push(stmt);
      if (stmt.startsWith("server_name "))
        stack.at(-1)!.serverName = stmt.slice(12);
      buf = "";
    } else {
      buf += ch;
    }
  }
  expect(stack).toHaveLength(1);
  return root;
}

type Case = { name: string; own: string[]; inherited: string[] };

/** Every block below a server that sets its own add_header, with the set it would otherwise inherit. */
function overriding(server: Block): Case[] {
  const name = server.serverName ?? "server";
  const cases: Case[] = [];
  const walk = (block: Block, inherited: string[]) => {
    for (const child of block.children) {
      if (child.headers.length === 0) {
        walk(child, inherited);
        continue;
      }
      cases.push({
        name: `${name} › ${child.head}`,
        own: child.headers,
        inherited,
      });
      walk(child, child.headers);
    }
  };
  walk(server, server.headers);
  return cases;
}

const files = fs
  .readdirSync(PROD_DIR)
  .filter((f) => f.endsWith(".conf"))
  .sort();

const servers = files.flatMap((file) =>
  parse(fs.readFileSync(path.join(PROD_DIR, file), "utf8"))
    .children.filter((b) => b.head === "server")
    .map((server) => ({ file, server })),
);

describe("nginx security headers in location blocks", () => {
  it("finds the production vhosts", () => {
    expect(files).toEqual(
      expect.arrayContaining([
        "gotlandskaninen.conf",
        "herdbook-production.conf",
        "stamboken-legacy.conf",
      ]),
    );
  });

  // An included file can hold add_header, which this test would not see.
  it.each(
    servers.map(({ file, server }) => [`${file} ${server.serverName}`, server]),
  )("%s has no include", (_file, server) => {
    const includes: string[] = [];
    const walk = (b: Block) => {
      includes.push(...b.includes);
      b.children.forEach(walk);
    };
    walk(server as Block);
    expect(includes).toEqual([]);
  });

  const cases = servers.flatMap(({ file, server }) =>
    overriding(server).map((c) => ({ ...c, name: `${file} ${c.name}` })),
  );

  it("checks the static locations on the public host", () => {
    const names = cases.map((c) => c.name);
    for (const loc of ["/_next/", "/static/", "/uppladdningar/"]) {
      expect(
        names.some(
          (n) =>
            n.startsWith("gotlandskaninen.conf ") &&
            n.endsWith(`location ${loc}`),
        ),
      ).toBe(true);
    }
  });

  it.each(cases.map((c) => [c.name, c]))(
    "%s repeats the headers it would inherit",
    (_name, c) => {
      const { own, inherited } = c as Case;
      expect(inherited.length).toBeGreaterThan(0);
      expect(own).toEqual(expect.arrayContaining(inherited));
    },
  );
});
