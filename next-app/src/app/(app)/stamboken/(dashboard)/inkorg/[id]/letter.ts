// The letter that asks the breeder to correct a certificate (#832, #869, #870).

/** A row the paper has wrong, as the letter says it. */
export interface WrongRow {
  key: string;
  label: string;
  /** What the paper says, as shown. */
  paper: string;
  registry: string;
  /** #869: the paper may have another father or mother, so the breeder is asked who it is, never told who fits. */
  mayBeAnother: boolean;
}

/** "far" and "mor": whose parents the rows are. */
export const parentsOf = (rows: { key: string }[]) =>
  (["far", "mor"] as const).filter((p) =>
    rows.some((r) => r.key.startsWith(p)),
  );

export function whoIs(rows: { key: string }[]): string {
  const [parent, other] = parentsOf(rows);
  const who = other
    ? "Vem är far och vem är mor till kaninen? Svara på det här mejlet med deras nummer."
    : `Vem är ${parent} till kaninen? Svara på det här mejlet med ${parent === "far" ? "hans" : "hennes"} nummer.`;
  // the parents may be right all the same
  return `${who} Är något fel på intyget: rätta det och skicka med ett nytt foto.`;
}

export const SEND_CORRECTED =
  "Rätta intyget och svara på det här mejlet med ett nytt foto av det rättade intyget.";

export function wrongPaperLetter(
  subject: string,
  rows: WrongRow[],
  /** The rabbit is not in Stamboken until then. */
  first = false,
): string {
  const plain = rows.filter((r) => !r.mayBeAnother);
  const who = rows.filter((r) => r.mayBeAnother);
  const lines = (some: WrongRow[]) =>
    some.map(
      (r) =>
        `- ${r.label}: på intyget ${r.paper}, i Stamboken ${r.registry || "inget"}`,
    );
  return [
    ...(plain.length
      ? [
          `Hej! Pappersintyget för ${subject} har fel uppgifter och behöver rättas${first ? " innan vi kan lägga in kaninen i Stamboken" : ""}:`,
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
          whoIs(who),
        ]
      : []),
  ].join("\n");
}
