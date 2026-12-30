import { ADS_CLOSED } from "./adSections";
import { headingSlugger } from "./headingSlug";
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
      ["Hitta en kull som redan är registrerad", "min-besättning"],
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
  questions: ManualLink[];
};

/** The first page's contents. A section that says no more than that the ads are closed has no link there. */
export function manualStart(sections: ManualSection[]) {
  const open = sections.filter((s) => s.markdown.trim() !== ADS_CLOSED);
  const slug = headingSlugger();
  const asked = new Set<string>();
  const groups: QuestionGroup[] = QUESTIONS.map(([title, questions]) => ({
    // prefixed: "logga-in" is a section's anchor too
    id: `fragor-${slug(title)}`,
    title,
    questions: questions.flatMap(([text, anchor]) => {
      const section = open.find((s) => s.anchors.includes(anchor));
      if (!section) return [];
      asked.add(section.id);
      return { text, href: manualHref(sections, anchor) };
    }),
  }));
  const rest: ManualLink[] = open
    .filter((s) => !asked.has(s.id))
    .map((s) => ({ text: s.title, href: manualHref(sections, s.id) }));
  return { groups, rest };
}

/** The first group of questions that leads to a section. */
export const groupOf = (groups: QuestionGroup[], section: ManualSection) =>
  groups.find((g) =>
    g.questions.some(
      (q) => q.href.split("#")[0] === manualHref([section], section.id),
    ),
  );
