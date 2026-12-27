import { describe, expect, it } from "vitest";
import {
  formatDate,
  formatTime,
  noticeHref,
  planImage,
  statusText,
  warningText,
  type InskickStatus,
} from "@/lib/inkorg";
import { badgeLabel, navItemsFor } from "@/components/shell/nav-items";

describe("statusText", () => {
  it.each<[InskickStatus, string]>([
    ["mottaget", "Mottaget"],
    ["under_arbete", "Under arbete"],
    ["fragat", "Vi har frågat dig något"],
    ["klart", "Klart"],
    ["avfardat", "Avfärdat"],
    ["delvis_avfardat", "Delvis avfärdat"],
    ["avslutat", "Avslutat"],
  ])("%s -> %s", (status, text) => {
    expect(statusText(status)).toBe(text);
  });

  it("passes an unknown status through", () => {
    expect(statusText("nytt_lage")).toBe("nytt_lage");
  });
});

describe("planImage", () => {
  it("sends a PDF unchanged", () => {
    expect(planImage("application/pdf", null)).toEqual({ action: "keep" });
  });

  it("sends an image the browser cannot decode unchanged", () => {
    expect(planImage("image/heic", null)).toEqual({ action: "keep" });
  });

  it("keeps a JPEG already within 3000 px", () => {
    expect(planImage("image/jpeg", { width: 3000, height: 2000 })).toEqual({
      action: "keep",
    });
  });

  it("scales a large landscape photo to 3000 px on the long side", () => {
    expect(planImage("image/jpeg", { width: 4032, height: 3024 })).toEqual({
      action: "resize",
      width: 3000,
      height: 2250,
    });
  });

  it("scales a large portrait photo to 3000 px on the long side", () => {
    expect(planImage("image/jpeg", { width: 3024, height: 4032 })).toEqual({
      action: "resize",
      width: 2250,
      height: 3000,
    });
  });

  it("re-encodes a small PNG as JPEG at its own size", () => {
    expect(planImage("image/png", { width: 1000, height: 800 })).toEqual({
      action: "resize",
      width: 1000,
      height: 800,
    });
  });
});

describe("warningText", () => {
  it("uses the house wording for blur", () => {
    expect(warningText("suddig")).toBe("Bilden ser suddig ut. Ta om den?");
  });

  it("has a fallback for an unknown code", () => {
    expect(warningText("nytt")).toMatch(/Ta om den/);
  });
});

describe("noticeHref", () => {
  it("only links to address review when the manager can see the rabbit number", () => {
    expect(
      noticeHref({
        kind: "kopare_adresskontroll",
        item_id: null,
        individual_number: null,
      }),
    ).toBe("/stamboken/inskick");
  });

  it("sends a sale request's notices to Min besättning or the rabbit (#374)", () => {
    for (const kind of [
      "forsaljning_begard",
      "forsaljning_avvisad",
      "forsaljning_skickad",
      "forsaljning_atertagen", // nothing to answer any longer (Jonas 2026-12-09)
    ])
      expect(
        noticeHref({
          kind,
          item_id: null,
          individual_number: "G2-2501",
          herd: "G9002",
        }),
      ).toBe("/stamboken/min-besattning?herd=G9002");
    expect(
      noticeHref({
        kind: "forsaljning_godkand",
        item_id: null,
        individual_number: "G2-2501",
      }),
    ).toBe("/stamboken/individ/G2-2501");
  });

  it("sends a waiting litter's notice to the report, or to Kullar och parningar after the round (#584)", () => {
    const doe = { item_id: null, individual_number: "G2-2501" }; // a manager sees the number: still not the rabbit
    expect(noticeHref({ kind: "kull_kan_slutforas", ...doe })).toBe(
      "/stamboken/arsrapport",
    );
    expect(noticeHref({ kind: "kull_registreras", ...doe })).toBe(
      "/stamboken/min-besattning?tab=breeding",
    );
  });

  it("sends the notice of the matrikel's address to where it is changed (#748)", () => {
    expect(
      noticeHref({
        kind: "mejladress",
        item_id: null,
        individual_number: null,
      }),
    ).toBe("/stamboken/profil#kontaktuppgifter");
  });

  it("sends klar notices to Mina inskick", () => {
    expect(
      noticeHref({ kind: "klar", item_id: 7, individual_number: null }),
    ).toBe("/stamboken/inskick#arende-7");
  });

  it("sends queue notices to the item in the inbox", () => {
    expect(
      noticeHref({ kind: "ny_post", item_id: 7, individual_number: null }),
    ).toBe("/stamboken/inkorg/7");
  });
});

describe("nav visibility and badge", () => {
  const keys = (w: boolean, herd = true) =>
    navItemsFor(w, herd).map((i) => i.key);

  it("keeps Mina inskick and Profil out of the nav, and Inkorg from non-workers", () => {
    expect(keys(false)).not.toContain("inskick");
    expect(keys(false)).not.toContain("profil");
    expect(keys(false)).not.toContain("inkorg");
  });

  it("shows Min besättning only to those with a herd", () => {
    expect(keys(false, true)).toContain("min-besattning");
    expect(keys(false, false)).not.toContain("min-besattning");
  });

  it("shows Årsrapport to everyone", () => {
    expect(keys(false)).toContain("arsrapport");
    expect(
      navItemsFor(false, true).find((i) => i.key === "arsrapport")?.href,
    ).toBe("/stamboken/arsrapport");
  });

  it("shows Inkorg to queue workers, last", () => {
    expect(keys(true).at(-1)).toBe("inkorg");
    expect(navItemsFor(true, true).find((i) => i.key === "inkorg")?.href).toBe(
      "/stamboken/inkorg",
    );
  });

  it("formats the unread count", () => {
    expect(badgeLabel(0)).toBeNull();
    expect(badgeLabel(3)).toBe("3");
    expect(badgeLabel(120)).toBe("99+");
  });
});

describe("Stockholm time", () => {
  // 23:30 UTC on 14 November is already the 15th in Stockholm (CET), wherever the server runs.
  it("formats a UTC instant in Europe/Stockholm", () => {
    expect(formatTime("2026-11-14T23:30:00+00:00")).toBe("2026-11-15 00:30:00");
    expect(formatDate("2026-11-14T23:30:00+00:00")).toBe("2026-11-15");
  });
});
