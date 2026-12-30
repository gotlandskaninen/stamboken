import { ADS_CLOSED } from "./adSections";
import { MANUAL_PATH } from "./constants";
import { filmInHref, type Films } from "./films";
import { headingSlugger } from "./headingSlug";
import { searchBlocks, type SearchPage } from "./manualSearch";
import { manualHref, type ManualSection } from "./manualSections";

/**
 * The manual's first page (#817): what a member wants to do, in their own words, and the anchor in USER_MANUAL.md
 * that answers it. manualQuestions.test.ts fails when an anchor is gone.
 */
export const QUESTIONS: [
  heading: string,
  [question: string, anchor: string][],
][] = [
  [
    "Logga in",
    [
      ["Logga in med en kod", "logga-in-med-kod"],
      ["Jag får ingen kod", "logga-in-med-kod"],
      ["Jag har glömt lösenordet", "med-föreningskontot-eller-lösenord"],
      ["Skapa konto första gången", "skapa-ditt-konto-första-gången"],
      ["Hitta i menyn", "hitta-i-stamboken"],
      [
        "Öva utan att ändra något på riktigt",
        "testmiljön-och-riktiga-stamboken",
      ],
    ],
  ],
  [
    "Parning, kull och ungar",
    [
      ["Registrera en parning", "registrera-en-parning"],
      ["Registrera en kull", "registrera-en-kull"],
      ["Hitta en kull som redan är registrerad", "kullar-och-parningar"],
      ["Fylla i kullistan", "föra-kullistan"],
      [
        "Registrera en unge och få intyg",
        "registrera-en-unge-och-utfärda-intyg",
      ],
      [
        "Lägga till en kanin när kullen saknas",
        "lägga-till-en-kanin-utan-registrerad-kull",
      ],
      ["Kullnumret är fel", "när-kullnumren-inte-stämmer"],
    ],
  ],
  [
    "En av mina kaniner",
    [
      ["Kaninen har dött", "rapportera-en-kanin-som-död"],
      ["Byta namn eller ändra uppgifter", "ändra-en-kanins-uppgifter"],
      [
        "Jag skrev fel när jag registrerade",
        "ångra-eller-rätta-en-registrering",
      ],
      ["Lägga till bilder", "lägg-till-bilder-på-en-kanin"],
      ["Gamla kaniner står kvar i listan", "se-över-gamla-kaniner"],
    ],
  ],
  [
    "Köpa och sälja",
    [
      ["Jag har sålt eller gett bort en kanin", "sälja-eller-flytta-en-kanin"],
      ["Köparen är inte med i föreningen", "sälja-eller-flytta-en-kanin"],
      ["Jag har köpt en kanin med intyg på papper", "ladda-upp-intyg"],
      [
        "Jag har köpt en kanin som finns i Stamboken",
        "begära-en-kanin-du-har-köpt",
      ],
      ["Annonsera en kanin", "annonsera-en-kanin"],
      ["Annonsera en kull", "annonsera-en-kull"],
      ["Söka en kanin att köpa", "skriv-vad-du-söker"],
      ["Svara på en annons", "köpa-en-kanin-genom-en-annons"],
    ],
  ],
  [
    "Intyg",
    [
      ["Skicka in intyg för en kanin som saknas", "ladda-upp-intyg"],
      [
        "Skicka in intyget för en kanin som finns",
        "ladda-upp-pappersintyget-för-en-kanin-i-stamboken",
      ],
      [
        "Numret på pappret är ett annat",
        "när-pappret-och-stamboken-har-olika-individnummer",
      ],
      ["Kontrollera att ett intyg är äkta", "verifiera-intyg"],
      ["Se vad som har hänt med det jag skickat in", "mina-inskick"],
      ["Skriva ut en blankett", "blanketter"],
    ],
  ],
  [
    "Årsrapporten",
    [
      ["Göra årsrapporten", "årsrapport-för-en-besättning"],
      ["Se filmerna om årsrapporten", "film-forbered-arsrapporten"],
      ["Hitta årsrapporten", "årsrapport"],
    ],
  ],
  [
    "Mina uppgifter",
    [
      ["Byta adress, telefon eller e-post", "uppdatera-din-profil"],
      [
        "Låta någon annan sköta kaninerna",
        "lägg-till-en-familjemedlem-eller-skötare",
      ],
      ["Ändra besättningens namn eller ort", "uppdatera-besättningsuppgifter"],
      ["Slippa mejl med notiser", "uppdatera-din-profil"],
    ],
  ],
  [
    "Välja par och färg",
    [
      ["Se hur nära släkt två kaniner är", "provpara"],
      ["Få råd om avel", "avelsråd"],
      ["Ta reda på vilken färg kaninen har", "färgatlas"],
    ],
  ],
  [
    "Något fungerar inte",
    [
      ["Det står ett felmeddelande", "felmeddelanden-och-vad-de-betyder"],
      ["Felmeddelande när jag loggar in", "felmeddelanden-vid-inloggning"],
      ["Vad betyder ordet?", "ordlista"],
      ["Säga till om ett fel", "tyck-till"],
      ["Fråga föreningen", "kontakt"],
    ],
  ],
];

export type ManualLink = { text: string; href: string };
export type QuestionGroup = {
  id: string;
  title: string;
  /** With the id of the section that answers. */
  questions: (ManualLink & { section: string })[];
};

/**
 * The first page's contents. Left out: a section that says no more than that
 * the ads are closed, and a film that is not in the media library.
 */
export function manualStart(sections: ManualSection[], films: Films) {
  const open = sections.filter((s) => s.markdown.trim() !== ADS_CLOSED);
  const slug = headingSlugger();
  /** The first group that asks for each section: where its page leads back to. */
  const homes = new Map<string, string>();
  const groups: QuestionGroup[] = QUESTIONS.map(([title, questions]) => {
    // prefixed: "logga-in" is a section's anchor too
    const id = `fragor-${slug(title)}`;
    return {
      id,
      title,
      questions: questions.flatMap(([text, anchor]) => {
        const section = open.find((s) => s.anchors.includes(anchor));
        const film = /^film-(.+)$/.exec(anchor)?.[1];
        if (!section || (film && !films[film])) return [];
        if (!homes.has(section.id)) homes.set(section.id, id);
        const [page, hash] = manualHref(sections, anchor).split("#");
        // asked for in another group too: say which one the reader came from
        const from = homes.get(section.id) === id ? "" : `?fran=${id}`;
        return {
          text,
          section: section.id,
          href: page + from + (hash ? `#${hash}` : ""),
        };
      }),
    };
  });
  const rest: ManualLink[] = open
    .filter((s) => !homes.has(s.id))
    .map((s) => ({ text: s.title, href: manualHref(sections, s.id) }));
  return { groups, homes, rest };
}

/**
 * The first page of the handbook and the matrikel guide: the sections under
 * their own headings, which say what to do, and last the ones about a page.
 */
export function guideStart(sections: ManualSection[], path: string) {
  const open = sections.filter((s) => s.markdown.trim() !== ADS_CLOSED);
  const link = (s: ManualSection) => ({
    text: s.title,
    section: s.id,
    href: manualHref(sections, s.id, path),
  });
  const tasks = open.filter((s) => !s.screen);
  // prefixed: the part's own anchor leads to its page
  const groupId = (part: string) => `fragor-${headingSlugger()(part)}`;
  const groups: QuestionGroup[] = [...new Set(tasks.map((s) => s.part))].map(
    (part) => ({
      id: groupId(part),
      title: part,
      questions: tasks.filter((s) => s.part === part).map(link),
    }),
  );
  // a part's own page and its screens lead on to what there is to do in the part
  const homes = new Map(
    open
      .filter((s) => groups.some((g) => g.title === s.part))
      .map((s) => [s.id, groupId(s.part)]),
  );
  return { groups, homes, rest: open.filter((s) => s.screen).map(link) };
}

/** The page of each anchor, for the addresses from before every section had a page. */
export const anchorPages = (sections: ManualSection[], path?: string) =>
  Object.fromEntries(
    sections.flatMap((s) =>
      s.anchors.map((a) => [a, manualHref(sections, a, path)]),
    ),
  );

/**
 * What the search looks through: the sections with an answer, and the first
 * page's questions that lead to them.
 */
export function searchPages(
  sections: ManualSection[],
  groups: QuestionGroup[],
  path: string,
  films: Films = {},
): SearchPage[] {
  const texts = new Map<string, string>();
  for (const { questions } of groups)
    for (const { text, section } of questions)
      texts.set(section, `${texts.get(section) ?? ""} ${text}`);
  const withoutLostFilms = (markdown: string) =>
    markdown.replace(/^\[.*\]\((.*)\)$/gm, (link, href) => {
      const film = filmInHref(href);
      return film && !films[film] ? "" : link;
    });
  return sections
    .filter((s) => s.markdown.trim() !== ADS_CLOSED)
    .map((s) => ({
      title: s.title,
      href: manualHref(sections, s.id, path),
      questions: texts.get(s.id) ?? "",
      weight:
        s.id === "om-manualen" ? 0.4 : s.screen || /^felm/.test(s.id) ? 0.8 : 1,
      blocks: searchBlocks(withoutLostFilms(s.markdown)),
    }));
}

/** The manual's own; left out is what manualStart leaves out. */
export const manualSearchPages = (sections: ManualSection[], films: Films) =>
  searchPages(
    sections,
    manualStart(sections, films).groups,
    MANUAL_PATH,
    films,
  );
