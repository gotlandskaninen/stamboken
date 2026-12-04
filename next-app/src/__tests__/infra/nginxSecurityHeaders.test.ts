import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// nginx inherits add_header from the level above only when a block has no
// add_header of its own. A location that adds e.g. Cache-Control must
// therefore repeat its server's headers, or its responses go out without them.
const NGINX_DIR = path.resolve(__dirname, "../../../../nginx");

type Block = {
  head: string;
  headers: string[];
  includes: string[];
  serverName?: string;
  children: Block[];
};

/** The block tree of an nginx config, read as nginx reads quotes and comments. */
function parse(text: string): Block {
  const root: Block = { head: "", headers: [], includes: [], children: [] };
  const stack = [root];
  let buf = "";
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      buf += ch;
      if (ch === "\\") buf += text[++i] ?? "";
      else if (ch === quote) quote = "";
      continue;
    }
    // A comment starts only at the start of a word: /a#b is one word.
    if (ch === "#" && (buf === "" || /\s$/.test(buf))) {
      while (i < text.length && text[i] !== "\n") i++;
      buf += " ";
      continue;
    }
    // ${name} is a variable inside an argument, not a block.
    if (ch === "$" && text[i + 1] === "{") {
      const variable = /^\$\{\w+\}/.exec(text.slice(i))?.[0];
      if (!variable) throw new Error("unclosed ${ in an nginx config");
      buf += variable;
      i += variable.length - 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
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

// nginx reads "Name" and Name as the same header.
const headerName = (stmt: string) =>
  stmt
    .split(" ")[1]
    .replace(/^(["'])(.*)\1$/, "$2")
    .toLowerCase();

type Case = {
  file: string;
  host: string;
  head: string;
  own: string[];
  inherited: string[];
};

/** Every block below a server that sets its own add_header, with the set it would otherwise inherit. */
function overriding(file: string, server: Block): Case[] {
  const host = server.serverName ?? "server";
  const cases: Case[] = [];
  const walk = (block: Block, inherited: string[]) => {
    for (const child of block.children) {
      if (child.headers.length === 0) {
        walk(child, inherited);
        continue;
      }
      cases.push({
        file,
        host,
        head: child.head,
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
  .readdirSync(NGINX_DIR, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".conf"))
  .sort()
  .map((file) => ({
    file,
    root: parse(fs.readFileSync(path.join(NGINX_DIR, file), "utf8")),
  }));

const servers = files.flatMap(({ file, root }) =>
  root.children
    .filter((b) => b.head === "server")
    .map((server) => ({ file, server })),
);

// Headers some server sets: a location that sets one must get it from its own
// server too, so that e.g. HSTS cannot outlive its removal from the server.
const serverLevel = new Set(
  servers.flatMap(({ server }) => server.headers.map(headerName)),
);

const cases = servers.flatMap(({ file, server }) => overriding(file, server));

describe("nginx security headers in location blocks", () => {
  it("parses quotes and comments as nginx does", () => {
    const root = parse(`log_format x '{"a":"b"}';
      server { location / {
        return 302 '/a#b'; # a comment; with { and }
        add_header Cache-Control "x; y" always;
        add_header X-Request-ID \${request_id};
      } }`);
    expect(root.children.map((b) => b.head)).toEqual(["server"]);
    expect(root.children[0].children[0].headers).toEqual([
      'add_header Cache-Control "x; y" always',
      "add_header X-Request-ID ${request_id}",
    ]);
    expect(headerName('add_header "Strict-Transport-Security" x')).toBe(
      "strict-transport-security",
    );
    expect(() => parse("add_header X ${a")).toThrow();
    expect(() => parse("error_log ${a.log; add_header X ${b};")).toThrow();
  });

  it("finds the production vhosts", () => {
    expect(files.map(({ file }) => file)).toEqual(
      expect.arrayContaining([
        "herdbook-local-production.conf",
        "production/gotlandskaninen.conf",
        "production/herdbook-production.conf",
        "production/stamboken-legacy.conf",
      ]),
    );
  });

  // An included file can hold add_header or a whole server, which this test would not see.
  it.each(files.map(({ file, root }) => [file, root]))(
    "%s has no include",
    (_file, root) => {
      const includes: string[] = [];
      const walk = (b: Block) => {
        includes.push(...b.includes);
        b.children.forEach(walk);
      };
      walk(root as Block);
      expect(includes).toEqual([]);
    },
  );

  it.each(
    ["gotlandskaninen.se", "sb.gotlandskaninen.se"].flatMap((host) =>
      ["/_next/", "/static/", "/uppladdningar/"].map((loc) => [host, loc]),
    ),
  )("checks %s location %s", (host, loc) => {
    expect(
      cases.some((c) => c.host === host && c.head === `location ${loc}`),
    ).toBe(true);
  });

  it.each(cases.map((c) => [`${c.file} ${c.host} › ${c.head}`, c]))(
    "%s repeats the headers it would inherit",
    (_name, c) => {
      const { own, inherited } = c as Case;
      // Every inherited header exactly as its server sends it: no line missing,
      // and no second line with another value (browsers use the first HSTS).
      const names = new Set(inherited.map(headerName));
      for (const name of names) {
        const lines = (set: string[]) =>
          set.filter((h) => headerName(h) === name);
        expect(lines(own)).toEqual(lines(inherited));
      }
      expect(
        own.filter(
          (h) => serverLevel.has(headerName(h)) && !names.has(headerName(h)),
        ),
      ).toEqual([]);
    },
  );
});
