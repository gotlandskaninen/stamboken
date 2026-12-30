// A buyer's address is typed in three fields (#840) and stored as before: the postort in `town`, the whole line
// ("Storgatan 1, 623 55 Visby", as on the försäljningsbevis) in `postal_address`.
import { formatPostalCode, isValidPostalCode } from "@/lib/postal";

export interface AddressDraft {
  street: string;
  postal_code: string;
  town: string;
  /** The postort filled in from the postcode; follows the draft, so a dialog that remounts still knows it. */
  suggested_town?: string;
}

export type AddressErrors = Partial<
  Record<"street" | "postal_code" | "town", string>
>;

export function joinAddress({ street, postal_code, town }: AddressDraft) {
  const place = [formatPostalCode(postal_code), town.trim()]
    .filter(Boolean)
    .join(" ");
  return [street.trim(), place].filter(Boolean).join(", ");
}

/**
 * A stored or read line back into the fields. A line that cannot be taken apart stays whole in Gatuadress: nothing
 * is ever dropped, and the town is never guessed from it.
 */
export function splitAddress(
  line: string | null | undefined,
  town: string | null | undefined,
): AddressDraft {
  const place = (town ?? "").trim();
  let rest = (line ?? "").trim();
  const ends = (end: string) => rest.toLowerCase().endsWith(end.toLowerCase());
  // the line's own postort, after a comma or the postcode, goes to its field only
  if (place && ends(place)) {
    const before = rest.slice(0, -place.length);
    if (!before || /(,|\d{3} ?\d{2})\s*$/.test(before))
      rest = before.replace(/[\s,]+$/, "");
  }
  const code = /^(?:(.*?)[\s,]+)??(\d{3}) ?(\d{2})$/.exec(rest);
  if (code && !/box$/i.test(code[1] ?? ""))
    return {
      street: (code[1] ?? "").replace(/,+$/, ""),
      postal_code: `${code[2]} ${code[3]}`,
      town: place,
    };
  return { street: rest, postal_code: "", town: place };
}

/**
 * What each field lacks. `strict`: an ordinary seller gives all three; admin and genebank managers the postort only
 * (old paper certificates, buyers abroad). `needsLine`: the notice without a bevis is kept with an address.
 */
export function addressErrors(
  { street, postal_code, town }: AddressDraft,
  { strict = false, needsLine = false } = {},
): AddressErrors {
  const errors: AddressErrors = {};
  if (strict && !street.trim()) errors.street = "Skriv köparens gatuadress.";
  else if (needsLine && !street.trim() && !postal_code.trim())
    errors.street = "Skriv köparens gatuadress eller postnummer.";
  if (!isValidPostalCode(postal_code))
    errors.postal_code =
      "Postnummer ska vara fem siffror, till exempel 623 55.";
  else if (strict && !postal_code.trim())
    errors.postal_code = "Skriv köparens postnummer, till exempel 623 55.";
  if (!town.trim()) errors.town = "Skriv köparens postort.";
  return errors;
}
