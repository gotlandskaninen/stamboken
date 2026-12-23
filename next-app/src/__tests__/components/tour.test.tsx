import "@/i18n";
import i18n from "i18next";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserContext } from "@/lib/user-context";
import { headingSlugger } from "@/lib/headingSlug";
import {
  answerOffer,
  shouldOffer,
  stepsFor,
  visibleTarget,
} from "@/components/tour/tour";

const member = {
  id: 7,
  is_admin: false,
  is_manager: null,
  is_owner: ["G9999"],
  is_matrikel_admin: false,
  v2_prod_access: false,
} as unknown as UserContext;
const manager = { ...member, is_manager: [1], v2_prod_access: true };
const matrikelAdmin = { ...member, is_matrikel_admin: true };
const admin = { ...member, is_admin: true };
const USERS = { member, manager, matrikelAdmin, admin };

const everywhere = () => document.body;
const ids = (
  user: UserContext,
  find: (selector: string) => Element | null = everywhere,
) => stepsFor(user, find).map((s) => s.id);
const step = (user: UserContext, id: string) =>
  stepsFor(user, everywhere).find((s) => s.id === id);

describe("stepsFor", () => {
  it("gives an ordinary member no role, mode or admin steps", () => {
    const shown = ids(member);
    for (const id of ["mode", "roles", "adminPage", "matrikelPage"])
      expect(shown).not.toContain(id);
    expect(shown).toContain("tyckTill");
  });

  it("adds the mode switch and the role steps for a manager", () => {
    expect(ids(manager)).toEqual(
      expect.arrayContaining(["mode", "roles", "adminPage", "matrikelPage"]),
    );
  });

  it("gives the role step to those who keep the matrikel", () => {
    expect(ids(matrikelAdmin)).toContain("roles");
    expect(ids(admin)).toContain("roles");
  });

  it("promises editing and the guide only to those who keep the matrikel", () => {
    expect(step(manager, "matrikelPage")).toMatchObject({
      textKey: "matrikelPage.textRead",
      href: null,
    });
    for (const user of [matrikelAdmin, admin])
      expect(step(user, "matrikelPage")).toMatchObject({
        textKey: "matrikelPage.text",
        href: "/medlem/guide#matrikeln",
      });
  });

  it("links Adminpanelen to each role's own part", () => {
    const href = (user: UserContext) => step(user, "roles")!.href;
    expect(href(admin)).toBe("/stamboken/handbok#adminpanel");
    expect(href(manager)).toBe(
      "/stamboken/handbok#adminpanelen-för-genbanksansvarig",
    );
    expect(href(matrikelAdmin)).toBe("/medlem/guide#matrikeln");
    expect(step(matrikelAdmin, "adminPage")!.href).toBe(
      "/medlem/guide#matrikeln",
    );
  });

  it("keeps Inkorg on the role's link at the start, then lets the menu stand in", () => {
    const onPage = new Set(['[data-tour="menu"]']);
    const find = (sel: string) => (onPage.has(sel) ? document.body : null);
    // The menu button alone gives no Inkorg step to those without the link.
    expect(ids(member, find)).not.toContain("inkorg");
    const inkorg = step(member, "inkorg")!;
    expect(inkorg.target).toBe('[data-tour="nav-inkorg"], [data-tour="menu"]');
  });

  it("points Profil and mode at the account menu and roles at Administrera", () => {
    const targets = (user: UserContext, id: string) => step(user, id)!.target;
    expect(targets(member, "profil")).toBe(
      '[data-tour="user-menu"], [data-tour="menu"]',
    );
    expect(targets(manager, "mode")).toBe(
      '[data-tour="user-menu"], [data-tour="menu"]',
    );
    expect(targets(manager, "roles")).toBe(
      '[data-tour="admin-menu"], [data-tour="menu"]',
    );
  });

  it("skips steps whose target is not on the page, in order", () => {
    const onPage = new Set(['[data-tour="rabbit-card"]']);
    const find = (sel: string) => (onPage.has(sel) ? document.body : null);
    expect(ids(member, find)).toEqual(["kanin"]);
    // #676: Redigera comes first, only where the button is on the page.
    onPage.add('[data-tour="edit-rabbit"]');
    expect(ids(member, find)).toEqual(["redigera", "kanin"]);
    expect(ids(member, () => null)).toEqual([]);
  });
});

describe("visibleTarget", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("takes the first match that is on screen", () => {
    document.body.innerHTML =
      '<button data-tour="menu"></button><a data-tour="nav-profil"></a>';
    const [menu, link] = document.body.children;
    let shown: Element = link;
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
      this: Element,
    ) {
      return (this === shown ? [{}] : []) as unknown as DOMRectList;
    });
    const sel = '[data-tour="nav-profil"], [data-tour="menu"]';
    expect(visibleTarget(sel)).toBe(link);
    // Mobile: the nav is hidden, the menu button stands in.
    shown = menu;
    expect(visibleTarget(sel)).toBe(menu);
  });
});

describe("the offer's memory", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("asks each user until they answer", () => {
    expect(shouldOffer(1)).toBe(true);
    answerOffer(1);
    expect(shouldOffer(1)).toBe(false);
    expect(shouldOffer(2)).toBe(true);
  });

  it("does not ask when the browser cannot remember the answer", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(shouldOffer(1)).toBe(false);
  });
});

describe("the steps' texts and links, for every role", () => {
  const docs: Record<string, string> = {
    "/stamboken-online/manual": "public/stamboken/manual/USER_MANUAL.md",
    "/medlem/guide": "content/matrikel-guide/GUIDE.md",
    "/stamboken/handbok": "content/handbok/HANDBOK.md",
  };

  it.each(Object.entries(USERS))("are all there for %s", async (_, user) => {
    for (const s of stepsFor(user, everywhere)) {
      for (const key of [`${s.id}.title`, s.textKey])
        expect(i18n.exists(`tour.steps.${key}`, { lng: "sv" }), key).toBe(true);
      if (!s.href) continue;
      const [path, anchor] = s.href.split("#");
      const md = await readFile(docs[path], "utf8");
      const slug = headingSlugger();
      const anchors = [...md.matchAll(/^#{1,6} (.+)$/gm)].map((m) =>
        slug(m[1]),
      );
      expect(anchors, s.href).toContain(anchor);
    }
  });
});

describe("visibleTarget", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  // 720–1279 px: the menu button and the Tyck till tab are both on screen, the menu first in the page.
  it("takes the alternatives in the order written, not in page order", () => {
    document.body.innerHTML =
      '<button data-tour="menu"></button><button data-tour="tyck-till"></button>';
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
      {},
    ] as unknown as DOMRectList);
    const found = visibleTarget('[data-tour="tyck-till"], [data-tour="menu"]');
    expect(found?.getAttribute("data-tour")).toBe("tyck-till");
  });
});
