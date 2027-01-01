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
