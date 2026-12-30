import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { beforeAll, expect, it, vi } from "vitest";
import { ManualPdf } from "@/components/manual/ManualPdf";

const dir = vi.hoisted(() => {
  const { mkdtempSync } = require("node:fs") as typeof import("node:fs");
  return mkdtempSync("/tmp/manual-pdf-");
});
vi.mock("@/lib/manual-server", () => ({
  MANUAL_DIR: dir,
  MANUAL_IMAGE_URL: "/stamboken/manual/",
}));

beforeAll(() => () => rmSync(dir, { recursive: true }));

it("has no button when the image was built without the PDF", async () => {
  expect(await ManualPdf()).toBeNull();
});

it("downloads the PDF and says how big it is", async () => {
  writeFileSync(path.join(dir, "stamboken-manual.pdf"), Buffer.alloc(4.2e6));
  render(await ManualPdf());
  const link = screen.getByRole("link", {
    name: "Ladda ner manualen som PDF (4 MB)",
  });
  expect(link.getAttribute("href")).toBe(
    "/stamboken/manual/stamboken-manual.pdf",
  );
  expect(link.hasAttribute("download")).toBe(true);
});
