// The letter that asks the breeder to correct a certificate (#832, #869, #870).

import type { MarkDeadOffer } from "@/lib/markDead";

/** A row the paper has wrong, as the letter says it. */
export interface WrongRow {
  key: string;
  label: string;
  /** What the paper says, as shown. */
  paper: string;
  registry: string;
  /** #869: the paper may have another father or mother, so the breeder is asked who it is, never told who fits. */
  mayBeAnother: boolean;
  /** #880: the box with the same rabbit, "morfar", which this one was likely copied from. */
  sameAs?: string;
}

/** "far" and "mor": whose parents the rows are. */
export const parentsOf = (rows: { key: string }[]) =>
  (["far", "mor"] as const).filter((p) =>
    rows.some((r) => r.key.startsWith(p)),
  );

/** `more`: the letter says elsewhere to check and correct the paper. */
export function whoIs(rows: { key: string }[], more = false): string {
  const [parent, other] = parentsOf(rows);
  const who = other
    ? "Vem är far och vem är mor till kaninen? Svara på det här mejlet med deras nummer."
    : `Vem är ${parent} till kaninen? Svara på det här mejlet med ${parent === "far" ? "hans" : "hennes"} nummer.`;
  // the parents may be right all the same
  return more
    ? who
    : `${who} Kontrollera hela intyget. Är något fel: rätta samma papper och skicka med ett nytt foto.`;
}

/** #880: a number likely copied from the box `sameAs`. `says`: where the number was read. */
export const copiedLine = (
  r: { label: string; paper: string; registry: string; sameAs: string },
  says = "på intyget står",
) =>
  `- ${r.label}: ${says} ${r.paper}, samma kanin som ${r.sameAs}. I Stamboken är ${r.label.toLowerCase()} ${r.registry}. Numret är troligen avskrivet från fel ruta.`;

/** #931: which kit of the kullista is dead, when they can be told apart. */
export const whichIsDead = (
  subject: string,
  { count, alive, rows }: MarkDeadOffer,
) =>
  [
    `Hej! Vi lägger in pappersintyget för ${subject} i Stamboken. Kullen hade ${alive} levande efter 6 veckor, men kullistan har ${alive + count} levande ungar.`,
    count === 1
      ? "Vilken av de här ungarna är död?"
      : `Vilka ${count} av de här ungarna är döda?`,
    ...(rows ?? []).map((row) => `- ${row.text}`),
    `Svara på det här mejlet med ${count === 1 ? "ungens" : "ungarnas"} nummer. Lever alla: skriv det, så rättar vi antalet efter 6 veckor.`,
  ].join("\n");

export const SEND_CORRECTED =
  "Kontrollera hela intyget. Rätta sedan samma papper: stryk eller måla över det som är fel och skriv det rätta. Svara på det här mejlet med ett nytt foto.";

export function wrongPaperLetter(subject: string, rows: WrongRow[]): string {
  const plain = rows.filter((r) => !r.mayBeAnother);
  const who = rows.filter((r) => r.mayBeAnother);
  const lines = (some: WrongRow[]) =>
    some.map((r) =>
      r.sameAs
        ? copiedLine({ ...r, sameAs: r.sameAs })
        : `- ${r.label}: på intyget ${r.paper}, i Stamboken ${r.registry || "inget"}`,
    );
  return [
    ...(plain.length
      ? [
          `Hej! Pappersintyget för ${subject} har fel uppgifter och behöver rättas:`,
          ...lines(plain),
          SEND_CORRECTED,
        ]
      : []),
    ...(who.length
      ? [
          plain.length
            ? "Intyget och Stamboken skiljer sig också åt här:"
            : `Hej! Pappersintyget för ${subject} och Stamboken skiljer sig åt:`,
          ...lines(who),
          whoIs(who, plain.length > 0),
        ]
      : []),
  ].join("\n");
}

// #879: the rabbit is sold, so the breeder knows what is right and another has the paper.

/** The letter to the one who has the rabbit: wait with it, what to correct, or that it was right. None: the breeder's. */
export type PaperLetter = "vanta" | "ratta" | "klart";

const PARENTS = ["farfar", "farmor", "morfar", "mormor", "father", "mother"];

const saysAndIs = (r: WrongRow) =>
  `- ${r.label}: på intyget står ${r.paper}. ${
    !r.registry
      ? "I Stamboken står inget."
      : PARENTS.includes(r.key)
        ? `I Stamboken är ${r.label.toLowerCase()} ${r.registry}.`
        : `I Stamboken står ${r.registry}.`
  }`;

/** `buyer`: who asks the buyer to correct the paper; outside the association only the one who sold it can. */
export function whatIsRight(
  subject: string,
  rows: WrongRow[],
  buyer: "we" | "breeder" | "seller",
): string {
  const who = rows.filter((r) => r.mayBeAnother);
  const plain = rows.length > who.length;
  return [
    `Hej! Pappersintyget för ${subject} och Stamboken säger olika:`,
    ...rows.map((r) =>
      r.sameAs ? copiedLine({ ...r, sameAs: r.sameAs }) : saysAndIs(r),
    ),
    "",
    ...(who.length ? [whoIs(who, true)] : []),
    ...(plain
      ? [
          `Vad är rätt${who.length ? " på de andra raderna" : ""}? Titta gärna på ditt eget blad av intyget och svara på det här mejlet.`,
        ]
      : []),
    {
      we: "Kaninen är såld, så köparen har originalet. Du behöver inte rätta något själv. Vi ber köparen rätta originalet när vi vet vad som är rätt.",
      breeder:
        "Kaninen är såld, så köparen har originalet. Är intyget fel: be köparen rätta originalet och skicka ett foto till oss.",
      seller:
        "Kaninen är såld, så köparen har originalet. Du behöver inte rätta något själv.",
    }[buyer],
  ].join("\n");
}

export const waitWithIt = (subject: string, rows: WrongRow[]) =>
  [
    `Hej! Du har kaninen ${subject}. Något på pappersintyget stämmer inte med Stamboken:`,
    ...rows.map(saysAndIs),
    "",
    "Vi frågar uppfödaren vad som är rätt. Vänta med att rätta intyget. Vi mejlar dig när vi vet.",
    "Spara originalet så länge. Du behöver bara svara om du inte har det.",
  ].join("\n");

export const correctIt = (subject: string, rows: WrongRow[]) =>
  [
    `Hej! Nu vet vi vad som ska stå på pappersintyget för ${subject}:`,
    ...rows.map((r) =>
      r.registry
        ? `- ${r.label}: ändra ${r.paper} till ${r.registry}.`
        : `- ${r.label}: stryk ${r.paper}.`,
    ),
    "",
    "Rätta originalet: stryk eller måla över det som är fel och skriv det rätta på samma papper. Svara på det här mejlet med ett foto av hela intyget.",
  ].join("\n");

/** `corrected`: they were told what to correct, and may have done so. */
export const itWasRight = (subject: string, corrected = false) =>
  corrected
    ? `Hej! Pappersintyget för ${subject} var rätt från början. Det var Stamboken som var fel, och den har vi rättat.
Har du inte ändrat något på intyget behöver du inte göra något.
Har du redan ändrat det: skriv tillbaka det som stod där först. Svara på det här mejlet med ett foto av hela intyget.`
    : `Hej! Uppfödaren har svarat: pappersintyget för ${subject} är rätt. Vi har rättat Stamboken i stället. Du behöver inte göra något.`;

/** #850: the same letter on paper, signed, for one without an address: nobody answers a mail they did not get. */
export const onPaper = (letter: string, name: string) =>
  `${letter
    .replace(
      /Svara på det här mejlet med (ett .*?foto.*?)\./g,
      "Skicka sedan $1 till mig.",
    )
    .replace(/Svara på det här mejlet/g, "Ring eller skriv till mig")
    .replace(/svara på det här mejlet/g, "ring eller skriv till mig")
    .replace("Vi mejlar dig när vi vet.", "Vi hör av oss när vi vet.")}

Med vänlig hälsning
${name}`;
