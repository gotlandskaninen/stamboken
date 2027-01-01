import { describe, expect, it } from "vitest";
import {
  accountOrLink,
  buildSalePayload,
  provenSale,
  buildSavePayload,
  canEditDocuments,
  canSave,
  canSell,
  CLOSED_STATES,
  colorNamesFor,
  initialCertForm,
  initialSaveMode,
  itemActions,
  docStatusLabel,
  klarLeft,
  klarSteps,
  lacksRole,
  nextOpenDocument,
  numberCheckOf,
  OPEN_STATES,
  people,
  problemField,
  problemText,
  takeRead,
  waited,
  type CertForm,
  type InboxDocument,
  type InboxItem,
  type ItemAction,
  type ItemState,
  type QueueUser,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

// Synthetic users: an admin, a manager of genebank 1, of genebank 2, and a
// helper (in the queue, no manager role).
const admin: QueueUser = { id: 1, is_admin: true, is_manager: null };
const boss1: QueueUser = { id: 2, is_admin: false, is_manager: [1] };
const boss2: QueueUser = { id: 5, is_admin: false, is_manager: [2] };
const helper: QueueUser = { id: 3, is_admin: false, is_manager: null };
const someone = { id: 9, name: "Konto 9" };
const holder = (u: QueueUser) => ({ id: u.id, name: `Konto ${u.id}` });

const item = (
  state: ItemState,
  assigned: { id: number; name: string } | null,
  genebank: number | null = 1,
) => ({ state, assigned_to: assigned, genebank_id: genebank });

describe("itemActions, by docs/inkorg.md", () => {
  it.each<[string, ReturnType<typeof item>, QueueUser, ItemAction[]]>([
    ["new item, helper", item("ny", null), helper, ["ta"]],
    ["new item, its manager", item("ny", null), boss1, ["ta", "tilldela"]],
    ["new item, another genebank's manager", item("ny", null), boss2, ["ta"]],
    [
      "new item without genebank, any manager",
      item("ny", null, null),
      boss2,
      ["ta", "tilldela"],
    ],
    [
      "with the manager",
      item("hos_genbanksansvarig", null),
      boss1,
      ["ta", "tilldela"],
    ],
    [
      "taken by me",
      item("tagen", holder(helper)),
      helper,
      [
        "hos_genbanksansvarig",
        "vantar_foralder",
        "ofullstandig",
        "dubblett",
        "skrap",
      ],
    ],
    [
      "taken by me, a manager",
      item("tagen", holder(boss1)),
      boss1,
      [
        "tilldela",
        "hos_genbanksansvarig",
        "vantar_foralder",
        "ofullstandig",
        "dubblett",
        "skrap",
      ],
    ],
    [
      "taken by someone else, helper",
      item("tagen", someone),
      helper,
      ["ta_over"],
    ],
    [
      "taken by someone else, admin",
      item("tagen", someone),
      admin,
      ["ta_over", "tilldela"],
    ],
    [
      "mine, waiting for a parent",
      item("vantar_foralder", holder(helper)),
      helper,
      ["arbeta_vidare", "dubblett", "skrap"],
    ],
    [
      "mine, incomplete",
      item("ofullstandig", holder(helper)),
      helper,
      ["arbeta_vidare", "dubblett", "skrap"],
    ],
    [
      "mine, waiting for the breeder",
      item("vantar_uppfodare", holder(helper)),
      helper,
      ["arbeta_vidare", "dubblett", "skrap"],
    ],
    [
      "someone else's, waiting",
      item("vantar_foralder", someone),
      helper,
      ["ta_over"],
    ],
    ["done, its manager", item("klar", someone), boss1, ["oppna"]],
    ["duplicate, admin", item("dubblett", someone), admin, ["oppna"]],
    ["junk, another genebank's manager", item("skrap", someone), boss2, []],
    [
      "done, helper (even the last handler)",
      item("klar", holder(helper)),
      helper,
      [],
    ],
  ])("%s", (_name, facts, user, expected) => {
    expect(itemActions(facts, user)).toEqual(expected);
  });

  it("offers no taking of an item of a genebank the user has no role in", () => {
    const mine = [1];
    expect(itemActions(item("ny", null, 2), helper, mine)).toEqual([]);
    expect(itemActions(item("tagen", someone, 2), helper, mine)).toEqual([]);
    expect(itemActions(item("ny", null, 1), helper, mine)).toEqual(["ta"]);
    expect(itemActions(item("ny", null, null), helper, mine)).toEqual(["ta"]);
    expect(itemActions(item("ny", null, 2), admin, [])).toEqual([
      "ta",
      "tilldela",
    ]);
  });

  it.each(["kon", "forsaljningsbegaran"])(
    "offers nothing on an item decided outside the queue (%s, #368 and #374)",
    (ref_type) => {
      const kon = (state: ItemState, assigned: typeof someone | null) => ({
        ...item(state, assigned),
        ref_type,
        documents: 0,
      });
      expect(itemActions(kon("ny", null), boss1)).toEqual([]);
      expect(
        itemActions(kon("tagen", { id: boss1.id, name: "B" }), boss1),
      ).toEqual([]);
      expect(itemActions(kon("klar", null), boss1)).toEqual([]);
    },
  );

  // The "Byta läge" table: target state -> the states …/lage accepts it from.
  const LAGE_FROM: Partial<Record<ItemAction, ItemState[]>> = {
    arbeta_vidare: ["vantar_foralder", "ofullstandig", "vantar_uppfodare"], // via …/ta
    hos_genbanksansvarig: ["tagen"],
    vantar_foralder: ["tagen"],
    ofullstandig: ["tagen"],
    dubblett: ["tagen", "vantar_uppfodare", "vantar_foralder", "ofullstandig"],
    skrap: ["tagen", "vantar_uppfodare", "vantar_foralder", "ofullstandig"],
    oppna: ["klar", "dubblett", "skrap"],
  };

  it("never offers a state change the doc forbids, for any role, state or handler", () => {
    // ny and hos_genbanksansvarig never have a handler, the held states always do
    for (const state of [...OPEN_STATES, ...CLOSED_STATES])
      for (const user of [admin, boss1, boss2, helper])
        for (const assigned of state === "ny" ||
        state === "hos_genbanksansvarig"
          ? [null]
          : [someone, holder(user)])
          for (const action of itemActions(item(state, assigned), user)) {
            const from = LAGE_FROM[action];
            if (from) expect(from, `${action} from ${state}`).toContain(state);
            if (action === "oppna")
              expect(user === admin || user === boss1).toBe(true);
            if (action === "tilldela")
              expect(CLOSED_STATES).not.toContain(state);
            if (from && action !== "oppna") expect(assigned?.id).toBe(user.id);
          }
  });
});

describe("klar for an item without documents", () => {
  const empty = (state: ItemState, assigned: { id: number; name: string }) => ({
    ...item(state, assigned),
    documents: 0,
  });
  it("is offered to the handler of a held item, whatever its kind", () => {
    for (const state of ["tagen", "ofullstandig", "vantar_uppfodare"] as const)
      expect(itemActions(empty(state, holder(helper)), helper)).toContain(
        "klar",
      );
    // the item arrives with an array of documents in the working view
    expect(
      itemActions({ ...item("tagen", holder(helper)), documents: [] }, helper),
    ).toContain("klar");
  });
  it("is offered once every document is done or dismissed (#374)", () => {
    const done = (statuses: InboxDocument["status"][]) => ({
      ...item("tagen", holder(helper)),
      documents: statuses.map((status) => ({ status })),
    });
    expect(itemActions(done(["klar", "avfardad"]), helper)).toContain("klar");
    // working view (#599): offered while something is left too, disabled there (klarLeft)
    expect(itemActions(done(["klar", "sparad"]), helper)).toContain("klar");
    const counted = { ...item("tagen", holder(helper)), documents: 2 };
    expect(itemActions({ ...counted, documents_done: 2 }, helper)).toContain(
      "klar",
    );
    expect(
      itemActions({ ...counted, documents_done: 1 }, helper),
    ).not.toContain("klar");
    // another feature's item closes by its own decision
    expect(
      itemActions({ ...done(["klar"]), ref_type: "sale_proposal" }, helper),
    ).not.toContain("klar");
  });
  it("is not offered while a bought rabbit lacks its sale (#602)", () => {
    const done = {
      ...item("tagen", holder(helper)),
      documents: [{ status: "klar" as const }],
    };
    const missing = {
      document: 1,
      number: "G9001-2511",
      herd: "G9001",
      rabbits: [{ document: 1, number: "G9001-2511", herd: "G9001" }],
    };
    expect(itemActions(done, helper)).toContain("klar");
    // only as the handler's own decision, with its own name
    const waiting = itemActions({ ...done, sale_missing: missing }, helper);
    expect(waiting).not.toContain("klar");
    expect(waiting).toContain("klar_utan_forsaljning");
    expect(itemActions(done, helper)).not.toContain("klar_utan_forsaljning");
    // Skräp and Dubblett are a decision that nothing was bought
    expect(itemActions({ ...done, sale_missing: missing }, helper)).toContain(
      "skrap",
    );
  });
  it("is not offered with documents, to others, or on a closed item", () => {
    const withDocs = { ...item("tagen", holder(helper)), documents: 2 };
    expect(itemActions(withDocs, helper)).not.toContain("klar");
    expect(itemActions(empty("tagen", someone), helper)).not.toContain("klar");
    expect(itemActions(empty("klar", holder(helper)), helper)).not.toContain(
      "klar",
    );
  });
});

describe("the two gates", () => {
  const facts = (
    state: ItemState,
    assigned = holder(helper),
    ref_type: string | null = null,
  ) => ({
    ...item(state, assigned),
    ref_type,
  });
  it("saving needs the item taken by me, in tagen, without ref_type", () => {
    expect(canSave(facts("tagen"), helper)).toBe(true);
    expect(canSave(facts("vantar_foralder"), helper)).toBe(false);
    expect(canSave(facts("tagen", someone), helper)).toBe(false);
    expect(canSave(facts("tagen", holder(helper), "arsrapport"), helper)).toBe(
      false,
    );
    expect(canSave(facts("tagen", someone), admin)).toBe(false);
  });
  it("a sale is saved on a report photo (#515) but not on another feature's item", () => {
    const sell = (ref_type: string | null, kind = "kontroll") => ({
      ...facts("tagen", holder(helper), ref_type),
      kind,
    });
    expect(canSell(sell("individual"), helper)).toBe(true);
    expect(canSell(sell(null), helper)).toBe(true);
    expect(canSell(sell("kon"), helper)).toBe(false);
    expect(canSell(sell("individual", "uppladdning"), helper)).toBe(false);
    expect(
      canSell({ ...sell("individual"), state: "vantar_foralder" }, helper),
    ).toBe(false);
  });
  it("document changes need me as the handler in any held state", () => {
    expect(canEditDocuments(facts("ofullstandig"), helper)).toBe(true);
    expect(canEditDocuments(facts("tagen", someone), admin)).toBe(false);
    expect(canEditDocuments(facts("klar"), helper)).toBe(false);
  });
});

describe("nextOpenDocument", () => {
  const docs = [
    { id: 1, status: "klar" as const },
    { id: 2, status: "sparad" as const },
    { id: 3, status: "vantar_foralder" as const },
    { id: 4, status: "ny" as const },
  ];
  it("starts with the first open document", () => {
    expect(nextOpenDocument(docs, null)).toBe(2);
  });
  it("keeps a saved certificate until it is masked", () => {
    expect(nextOpenDocument(docs, 2)).toBe(2);
  });
  it("skips the current one, and documents waiting for a parent", () => {
    expect(nextOpenDocument(docs, 2, true)).toBe(4);
  });
  it("goes round the list", () => {
    expect(nextOpenDocument(docs, 4, true)).toBe(2);
  });
  it("is null when nothing is open", () => {
    expect(nextOpenDocument([{ id: 1, status: "avfardad" }], 1)).toBeNull();
    expect(nextOpenDocument([{ id: 1, status: "ny" }], 1, true)).toBeNull();
    expect(nextOpenDocument([], null)).toBeNull();
  });
});

describe("the …/spara payload", () => {
  const filled: CertForm = {
    ...initialCertForm(null),
    paper_number: " g9001-2512 ",
    paper_certificate: " 900123 ",
    name: "Testa",
    sex: "female",
    birth_date: "2025-05-10",
    color: "viltgrå",
    litter_size: "5",
    litter_size6w: "4",
    mother: "G9001-2131",
    father: "g9002-2214",
  };

  it("starts empty while there is no proposal", () => {
    expect(Object.values(initialCertForm(null)).every((v) => v === "")).toBe(
      true,
    );
  });
  it("takes a proposed value per field, none from avviker or osäker", () => {
    const form = initialCertForm({
      fields: {
        name: { value: "Testa", source: "läst" },
        litter_size: { value: 5, source: "härlett" },
        mother: { value: null, source: "avviker", read: "G9001 2131" },
        father: { value: null, source: "osäker", read: "G9OO2 2214" },
      },
      checks: [],
    });
    expect(form).toMatchObject({
      name: "Testa",
      litter_size: "5",
      mother: "",
      father: "",
    });
  });
  it("takes the count alive at 6 weeks only as read, never from the registry", () => {
    const count = (source: "läst" | "härlett") =>
      initialCertForm({
        fields: { litter_size6w: { value: 4, source } },
        checks: [],
      }).litter_size6w;
    expect(count("läst")).toBe("4");
    expect(count("härlett")).toBe("");
  });
  it("starts on the paper certificate when the proposal found the rabbit", () => {
    const found = { value: "G9001-2512", source: "läst" as const };
    expect(initialSaveMode({ fields: { individual: found }, checks: [] })).toBe(
      "pappersintyg",
    );
    expect(initialSaveMode({ fields: {}, checks: [] })).toBe("ny_kanin");
    expect(initialSaveMode(null)).toBe("ny_kanin");
  });
  it("the optional colours go with a new rabbit only when typed (#729)", () => {
    const form = { ...filled, eye_color: " Brun ", claw_color: "  " };
    const sent = buildSavePayload("ny_kanin", form);
    expect(sent.eye_color).toBe("Brun");
    expect(sent).not.toHaveProperty("claw_color");
    expect(sent).not.toHaveProperty("belly_color");
  });

  it("a new rabbit: every field of the certificate, numbers trimmed and upper case", () => {
    expect(buildSavePayload("ny_kanin", filled)).toEqual({
      action: "ny_kanin",
      paper_number: "G9001-2512",
      paper_certificate: "900123",
      mother: "G9001-2131",
      father: "G9002-2214",
      birth_date: "2025-05-10",
      name: "Testa",
      sex: "female",
      color: "viltgrå",
      litter_size: 5,
      litter_size6w: 4,
      rex: false,
    });
  });
  it("sends the coat as a boolean", () => {
    expect(
      buildSavePayload("ny_kanin", filled, undefined, true),
    ).toHaveProperty("rex", true);
    expect(buildSavePayload("pappersintyg", filled)).not.toHaveProperty("rex");
  });
  it("leaves out empty optional fields and counts that are not numbers", () => {
    const payload = buildSavePayload("ny_kanin", {
      ...filled,
      name: " ",
      sex: "",
      color: "",
      litter_size: "",
      litter_size6w: "fyra",
    });
    expect(payload).not.toHaveProperty("name");
    expect(payload).not.toHaveProperty("sex");
    expect(payload).not.toHaveProperty("color");
    expect(payload).not.toHaveProperty("litter_size");
    expect(payload).not.toHaveProperty("litter_size6w");
  });
  it("sends the chosen Stamboken number after a number conflict", () => {
    const resolution = {
      expected_number: "G9001-2513",
      choice: "use_stamboken_number" as const,
    };
    expect(buildSavePayload("ny_kanin", filled, resolution)).toMatchObject({
      resolution,
    });
  });
  it("the paper certificate on a rabbit that exists: the three numbers and the litter counts (#516)", () => {
    expect(
      buildSavePayload("pappersintyg", { ...filled, individual: "g9001-2511" }),
    ).toEqual({
      action: "pappersintyg",
      individual: "G9001-2511",
      paper_certificate: "900123",
      paper_number: "G9001-2512",
      litter_size: 5,
      litter_size6w: 4,
    });
    expect(
      buildSavePayload("pappersintyg", {
        ...filled,
        litter_size: "",
        litter_size6w: "",
      }),
    ).not.toHaveProperty("litter_size6w");
  });
});

describe("the …/overlat payload", () => {
  it("a buyer herd in the association", () => {
    expect(
      buildSalePayload({
        individual: "g9001-2511",
        herd: " g9002 ",
        outside: false,
        date: "2026-10-03",
      }),
    ).toEqual({ individual: "G9001-2511", herd: "G9002", date: "2026-10-03" });
  });
  it("a herd picked from the list sends its code, not its label", () => {
    const sale = {
      individual: "G9001-2511",
      outside: false,
      date: "2026-10-03",
    };
    expect(buildSalePayload({ ...sale, herd: "G9002 – Testgården" }).herd).toBe(
      "G9002",
    );
  });
  it("outside the association: the genebank's GX1 or MX1", () => {
    const sale = { herd: "G9002", outside: true, date: "2026-10-03" };
    expect(buildSalePayload({ ...sale, individual: "G9001-2511" }).herd).toBe(
      "GX1",
    );
    expect(buildSalePayload({ ...sale, individual: "M9001-2511" }).herd).toBe(
      "MX1",
    );
    expect(buildSalePayload({ ...sale, individual: "" }).herd).toBe("");
  });
});

describe("problemField", () => {
  const p = (status: number, title: string, detail: string) => ({
    status,
    title,
    detail,
  });
  it.each([
    [
      p(
        409,
        "number_conflict",
        "Numret G9001-2512 finns redan på en annan kanin.",
      ),
      "paper_number",
    ],
    [
      p(
        422,
        "too_young",
        "Kaninen måste vara minst 42 dagar gammal för att registreras.",
      ),
      "birth_date",
    ],
    [p(409, "litter_order_conflict", "Kullen är född före …"), "birth_date"],
    [
      p(
        400,
        "Ogiltig försäljning",
        "Försäljningsdatumet får inte ligga i framtiden.",
      ),
      "date",
    ],
    [
      p(
        400,
        "Ogiltig försäljning",
        "Individen kan bara flyttas till en besättning inom samma genbank.",
      ),
      "herd",
    ],
    [
      p(
        409,
        "Conflict",
        "A conflict prevented registration — a certificate number may already be in use",
      ),
      "paper_certificate",
    ],
    [
      p(409, "Conflict", "Mor eller far ändrades samtidigt. Försök igen."),
      null,
    ],
    [
      p(400, "Bad Request", "Välj mor och far bland registrerade kaniner."),
      "mother",
    ],
    [
      p(403, "Forbidden", "Du får inte registrera kaniner i den här kullen."),
      "mother",
    ],
    [
      p(
        400,
        "Bad Request",
        "Fadern måste vara registrerad i samma genbank som modern.",
      ),
      "father",
    ],
    [p(400, "Bad Request", "Ange antal födda (minst 1)."), "litter_size"],
    [
      p(400, "Bad Request", "Ange antal levande vid 6 veckor (minst 1)."),
      "litter_size6w",
    ],
    [
      p(
        400,
        "Bad Request",
        "Antal levande vid 6 veckor kan inte vara fler än antal födda.",
      ),
      "litter_size6w",
    ],
    [
      p(400, "Bad Request", "Födelsedatum måste anges som ÅÅÅÅ-MM-DD."),
      "birth_date",
    ],
    [
      p(400, "Bad Request", "name must be a string of at most 50 characters"),
      "name",
    ],
    [
      p(400, "Bad Request", "Intygsnummer krävs för pappersintyg."),
      "paper_certificate",
    ],
    [
      p(400, "Ogiltig begäran", "Individual certificate already exists"),
      "paper_certificate",
    ],
    [
      p(
        400,
        "Ogiltig begäran",
        "Ange intygsnumret (paper_certificate), högst 20 tecken.",
      ),
      "paper_certificate",
    ],
    [
      p(
        400,
        "Bad Request",
        "Individnumret börjar med besättningen, till exempel G1274-2611. Intygsnumret skriver du i fältet Intygsnummer.",
      ),
      "paper_number",
    ],
    [
      p(
        400,
        "Bad Request",
        "Det här är intygsnumret. Skriv individnumret här, till exempel G1274-2611.",
      ),
      "paper_number",
    ],
    [p(404, "Hittades inte", "Kaninen finns inte i Stamboken."), "individual"],
    [
      p(
        400,
        "Ogiltig begäran",
        "Ange köparens besättning (herd) och datum (date, ÅÅÅÅ-MM-DD).",
      ),
      "herd",
    ],
    [p(409, "Konflikt", "Ta posten först."), null],
    [p(400, "Bad Request", "Parningsdatum måste anges som ÅÅÅÅ-MM-DD."), null],
  ])("%o -> %s", (problem, field) => {
    expect(problemField(problem)).toBe(field);
  });

  it("goes by the field the API names before the title and the wording", () => {
    const named = (field: unknown, title = "Ogiltig begäran") => ({
      status: 400,
      title,
      detail: "Något som ingen mönstermatchning känner igen.",
      extensions: { field },
    });
    expect(problemField(named("mother"))).toBe("mother");
    expect(problemField(named("date", "number_conflict"))).toBe("date");
    // Not a field of the forms: the fallback decides.
    expect(problemField(named("__proto__"))).toBeNull();
    expect(problemField(named(42))).toBeNull();
  });

  it("words the bare rule keys and leaves Swedish details as they are", () => {
    const p = (detail: string) => ({
      status: 400,
      title: "Bad Request",
      detail,
    });
    expect(problemText(p("litter_size6w_required"))).toMatch(
      /levande efter 6 veckor/,
    );
    expect(problemField(p("litter_size6w_required"))).toBe("litter_size6w");
    expect(problemText(p("max_reached"))).toMatch(/Kullen är full/);
    expect(problemText(p("Ta posten först."))).toBe("Ta posten först.");
  });
});

describe("numberCheckOf", () => {
  it("reads the check from a 409 number_conflict", () => {
    const check = numberCheckOf({
      status: 409,
      title: "number_conflict",
      detail: "…",
      extensions: {
        stamboken_number: "G9001-2513",
        paper_number: "G9001-2512",
        check_status: "conflict",
        conflicts: [],
        choices: ["use_stamboken_number"],
        actions: [],
      },
    });
    expect(check).toMatchObject({
      status: "conflict",
      stamboken_number: "G9001-2513",
      paper_number: "G9001-2512",
    });
  });
  it("is null for any other problem", () => {
    expect(
      numberCheckOf({
        status: 409,
        title: "Konflikt",
        detail: "Ta posten först.",
      }),
    ).toBeNull();
  });
});

describe("waited", () => {
  const now = Date.parse("2026-11-14T12:00:00Z");
  it.each([
    ["2026-11-14T11:30:00Z", "under en timme"],
    ["2026-11-14T11:00:00Z", "1 timme"],
    ["2026-11-13T12:00:00Z", "24 timmar"],
    ["2026-11-10T12:00:00Z", "4 dagar"],
  ])("%s", (from, text) => expect(waited(from, now)).toBe(text));
});

describe("people", () => {
  it("is me, the handlers in the list and the extra, once each, by name", () => {
    const items = [
      { assigned_to: { id: 7, name: "Bertil" } },
      { assigned_to: null },
      { assigned_to: { id: 7, name: "Bertil" } },
    ] as InboxItem[];
    expect(
      people({ id: 3, name: "Cecilia" }, items, [{ id: 8, name: "Anna" }]).map(
        (p) => p.id,
      ),
    ).toEqual([8, 7, 3]);
  });
});

describe("colorNamesFor", () => {
  const lists = {
    Gotlandskanin: [{ name: "Svart" }],
    Mellerudskanin: [{ name: "Vit" }, { name: "Grå" }],
  };
  it("picks the list of the genebank, by its name", () => {
    expect(colorNamesFor(lists, "Mellerud")).toEqual(["Vit", "Grå"]);
    expect(colorNamesFor(lists, "Gotland")).toEqual(["Svart"]);
  });
  it("is empty when the genebank is unknown", () => {
    expect(colorNamesFor(lists, undefined)).toEqual([]);
    expect(colorNamesFor(null, "Mellerud")).toEqual([]);
  });
});

describe("lacksRole", () => {
  it("is true for an item of a genebank the user has no role in", () => {
    expect(lacksRole(helper, 2, [1])).toBe(true);
    expect(lacksRole(helper, 1, [1])).toBe(false);
  });
  it("is false for an admin, an item without genebank, or unknown genebanks", () => {
    expect(lacksRole(admin, 2, [1])).toBe(false);
    expect(lacksRole(helper, null, [1])).toBe(false);
    expect(lacksRole(helper, 2, null)).toBe(false);
  });
});

describe("provenSale, the panel's rule for a proof of a registered sale", () => {
  const sale = { herd: "GX1", date: "2026-10-03" };
  const proof = { id: 2, doc_type: "bevis" } as unknown as InboxDocument;
  const rows = (changes: object = {}) => [
    { herd: "G9001", date: "2025-06-01", kind: "BIRTH", buyer: "none" },
    {
      herd: "GX1",
      date: "2026-10-03",
      kind: "TRANSFER",
      buyer: "present",
      ...changes,
    },
  ];

  it("is the active move of the rabbit to the same herd on the same date, wherever it was registered", () => {
    expect(provenSale(proof, sale, rows())).toMatchObject({ buyer: "present" });
    expect(
      provenSale(proof, sale, rows({ kind: "CORRECTION" })),
    ).not.toBeNull();
    expect(provenSale(proof, sale, rows({ buyer: "none" }))).toMatchObject({
      buyer: "none",
    });
  });
  it("is not another herd's or date's row, nor a yearly report", () => {
    for (const changes of [
      { herd: "G9002" },
      { date: "2026-10-04" },
      { kind: "ATTESTATION" },
    ]) {
      expect(provenSale(proof, sale, rows(changes))).toBeNull();
    }
  });
  it("is only for a proof", () => {
    const certificate = {
      id: 3,
      doc_type: "intyg",
    } as unknown as InboxDocument;
    expect(provenSale(certificate, sale, rows())).toBeNull();
  });
});

describe("takeRead (Ta inläst)", () => {
  it("puts what was read in the field's own form, or offers nothing", () => {
    const colors = ["viltgrå", "svart"];
    expect(takeRead("mother", "g1 2511", colors)).toBe("G1-2511");
    expect(takeRead("father", "G9OO1 2211", colors)).toBe("G9OO1 2211");
    expect(takeRead("birth_date", "250510", colors)).toBe("2025-05-10");
    expect(takeRead("birth_date", "10/5-25", colors)).toBe("2025-05-10");
    expect(takeRead("birth_date", "10/5", colors)).toBeNull();
    expect(takeRead("birth_date", "31/2-25", colors)).toBeNull();
    expect(takeRead("sex", "Hona", colors)).toBe("female");
    expect(takeRead("sex", "hane", colors)).toBe("male");
    expect(takeRead("sex", "?", colors)).toBeNull();
    expect(takeRead("litter_size", "5 st", colors)).toBe("5");
    expect(takeRead("litter_size6w", "fem", colors)).toBeNull();
    expect(takeRead("color", "Svart", colors)).toBe("svart");
    expect(takeRead("color", "lila", colors)).toBeNull();
    expect(takeRead("color", "lila", [])).toBe("lila");
    expect(takeRead("paper_certificate", " SYN 777 ", colors)).toBe("SYN 777");
  });
});

describe("accountOrLink", () => {
  it("names the buyer herd of a sale request at genbanksansvarig (#374), which has no sender", () => {
    const facts = { kind: "kontroll", herd: "G9001", sender: null };
    expect(accountOrLink({ ...facts, ref_type: "forsaljningsbegaran" })).toBe(
      "Försäljningsbegäran från besättning G9001",
    );
    expect(accountOrLink(facts)).toBe("Länken för besättning G9001");
  });
});

describe("klarLeft (#599)", () => {
  const d = (
    status: InboxDocument["status"],
    doc_type: InboxDocument["doc_type"] = "intyg",
    cert_format: string | null = null,
  ) => ({ status, doc_type, cert_format, has_copy: false });
  it("says what is left per document", () => {
    expect(klarLeft({ documents: [d("ny")] })).toEqual([
      "spara kaninen, lägg bilden på kaninens sida",
    ]);
    expect(klarLeft({ documents: [d("ny", "bevis")] })).toEqual([
      "lägg in dokumentet",
    ]);
    expect(klarLeft({ documents: [d("sparad")] })).toEqual([
      "lägg bilden på kaninens sida",
    ]);
    const paper_waits = {
      event: 5,
      rows: {},
      says: {},
      on_paper: {},
      settled: false,
    }; // #870
    expect(klarLeft({ documents: [{ ...d("sparad"), paper_waits }] })).toEqual([
      "lägg in det rättade intyget, eller avfärda fotot",
    ]);
    // it has got another certificate since: only the photo is left
    const got = { ...paper_waits, got: { number: "4711", digital: true } };
    const other = { ...d("sparad"), paper_waits: got };
    expect(klarLeft({ documents: [other] })).toEqual(["avfärda fotot"]);
    expect(klarSteps({ documents: [other] })[0].steps[1].text).toBe(
      "Fotot är avfärdat",
    );
    expect(docStatusLabel(other)).toBe("Fotot behövs inte");
    expect(docStatusLabel({ status: "avfardad", replaced: true })).toBe(
      "Ersatt av det rättade intyget",
    );
    expect(klarLeft({ documents: [d("vantar_foralder")] })).toEqual([
      "lägg in föräldern",
    ]);
    expect(klarLeft({ documents: [d("klar")] })).toEqual([]);
  });
  it("numbers more than one document and skips done and dismissed ones", () => {
    expect(
      klarLeft({ documents: [d("klar"), d("ny"), d("avfardad"), d("sparad")] }),
    ).toEqual([
      "dokument 2: spara kaninen, lägg bilden på kaninens sida",
      "dokument 4: lägg bilden på kaninens sida",
    ]);
  });
  it("asks for a digital certificate's photo to be dismissed, and waits for a sale request's answer (Codex 2026-12-20)", () => {
    expect(klarLeft({ documents: [d("ny", "intyg", "digitalt_v2")] })).toEqual([
      "avfärda fotot av det digitala intyget",
    ]);
    const refused = { ...d("ny", "intyg", "digitalt_v2"), name_refused: true };
    expect(klarLeft({ documents: [refused] })).toEqual([
      "sök upp kaninen under Köpt kanin och registrera köpet, eller avfärda fotot om inget köptes",
    ]);
    expect(klarLeft({ documents: [d("klar")], sales_waiting: true })).toEqual([
      "svaret på försäljningsbegäran",
    ]);
    const sale = {
      document: 7,
      number: "G9002-2512",
      herd: "G9002",
      rabbits: [{ document: 7, number: "G9002-2512", herd: "G9002" }],
    };
    expect(
      klarLeft({
        documents: [{ ...d("ny", "intyg", "digitalt_v2"), id: 7 }],
        sale_missing: sale,
      }),
    ).toEqual(["registrera köpet av G9002-2512 under Köpt kanin"]);
  });
});
