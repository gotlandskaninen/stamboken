import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import "@/i18n";
import { ModeProvider } from "@/lib/mode-context";
import { UndoRegistrationDialog } from "@/components/individual/UndoRegistrationDialog";

const listPhotos = vi.hoisted(() => vi.fn());
vi.mock("@/components/individual/photo-actions", () => ({ listPhotos }));

const list = (count: number, individual_id = 7) => ({
  ok: true,
  data: { individual_id, photos: Array(count).fill({}) },
});
const UNKNOWN = "Har kaninen bilder tas de bort. Det går inte att ångra.";

async function open(kits_back?: number) {
  render(
    <ModeProvider mode="prod">
      <UndoRegistrationDialog
        open
        number="G1-2401"
        individualId={7}
        status={{
          values: null,
          can_undo: true,
          can_correct: false,
          until: null,
          blocked: null,
          needs_reason: false,
          kits_back,
        }}
        busy={false}
        error={null}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    </ModeProvider>,
  );
  await act(async () => {});
  return shown();
}

/** The dialog's text without what only keeps a place. */
function shown() {
  const dialog = screen.getByRole("dialog").cloneNode(true) as HTMLElement;
  dialog.querySelectorAll("[aria-hidden]").forEach((el) => el.remove());
  return dialog.textContent;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("says that the kits marked with the registration are alive again (#931)", async () => {
  listPhotos.mockResolvedValue(list(0));
  const back = "1 unge i kullistan som markerades som död blir levande igen.";
  expect(await open(1)).toContain(back);
  cleanup();
  expect(await open(0)).not.toContain("blir levande igen");
});

describe("UndoRegistrationDialog: the photos (#703)", () => {
  it.each([
    [1, "Kaninens bild tas bort. Det går inte att ångra."],
    [3, "Kaninens 3 bilder tas bort. Det går inte att ångra."],
  ])("says that %i go", async (count, text) => {
    listPhotos.mockResolvedValue(list(count));
    expect(await open()).toContain(text);
    expect(listPhotos).toHaveBeenCalledWith("G1-2401", "prod");
  });

  it("says nothing of photos when there are none", async () => {
    listPhotos.mockResolvedValue(list(0));
    expect(await open()).not.toMatch(/bild/i);
  });

  it.each([0, 1, 3])(
    "keeps the photo line's place, so the buttons stay, with %i photos",
    async (count) => {
      listPhotos.mockResolvedValue(list(count));
      await open();
      const room = screen.getByText(UNKNOWN, { selector: "[aria-hidden]" });
      expect(room).not.toBeVisible();
    },
  );

  it.each([
    ["is refused", async () => ({ ok: false })],
    ["fails", () => Promise.reject(new Error("down"))],
    ["is another rabbit's", async () => list(3, 9)],
    ["has not come", () => new Promise(() => {})],
  ])("says that any photos go when the list %s", async (_, answer) => {
    listPhotos.mockImplementation(answer);
    expect(await open()).toContain(UNKNOWN);
  });
});
