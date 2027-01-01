import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #889: in "Ny i inkorgen" and "Rutiner" bold means a text as it stands on screen (labels end with a colon).
const root = path.resolve(__dirname, "../../..");
const handbook = readFileSync(
  path.join(root, "content/handbok/HANDBOK.md"),
  "utf8",
);
const parts = handbook
  .split(/^## /m)
  .filter((part) => /^(Ny i inkorgen|Rutiner)\n/.test(part));

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "__tests__" ? [] : sources(file);
    return /\.tsx?$/.test(entry.name) ? [file] : [];
  });

const screen = [
  ...sources(path.join(root, "src")),
  path.join(root, "messages/sv.json"),
]
  .map((file) => readFileSync(file, "utf8"))
  .join("\n")
  // a comment that quotes a button is not the button
  .replace(/(?<![\w/])\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "") // not "image/*"
  .replace(/\s+/g, " ");

const letter = /\p{L}/u;
// Whole words only, without a pattern built from the text (Semgrep: detect-non-literal-regexp)
const shown = (text: string) =>
  screen
    .split(text)
    .some(
      (before, i, parts) =>
        i < parts.length - 1 &&
        !letter.test(before.slice(-1)) &&
        !letter.test(parts[i + 1].slice(0, 1)),
    );

// Put together by the code, so not one string in it: each part must be.
const composed: Record<string, string[]> = {
  "Ingen stämmer, skriv själv": ["Ingen stämmer", "skriv", "själv"],
  "Fråga uppfödaren vem som är far": ["Fråga uppfödaren vem som är"],
  "Står det något annat på fotot? Skriv själv": [
    "Står det något annat på fotot?",
    "Skriv själv",
  ],
  "Bekräfta maskningen och nästa": ["Bekräfta", "maskningen", "och nästa"],
  "Bekräfta kopian och nästa": ["Bekräfta", "kopian", "och nästa"],
};

const bold = parts.flatMap((part) =>
  [...part.matchAll(/\*\*([^*]+)\*\*/g)]
    .map((match) => match[1].replace(/\s+/g, " "))
    .filter((text) => !text.endsWith(":") && !text.startsWith("Gör så här")),
);

describe("the handbook's routines", () => {
  it("name buttons and texts that are on screen", () => {
    expect(parts).toHaveLength(2);
    expect(
      [...new Set(bold)].filter(
        (text) => !(composed[text] ?? [text]).every(shown),
      ),
    ).toEqual([]);
  });

  it("would catch a made-up button", () => {
    expect(shown("Trolla fram intyget")).toBe(false);
  });
});
