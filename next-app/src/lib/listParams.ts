// Search params of the lists with search and filters (#467): the server page
// applies these values and hands the same ones to the filter fields.

export type ListOption = { value: string; label: string };

/** A search param's value; a repeated key gives its first, as in userListQuery. */
export function firstParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** The value if the filter offers it, else "" (Alla): the list never filters
 * on a choice its field cannot show. */
export function offered(value: string, options: readonly ListOption[]): string {
  return options.some((o) => o.value === value) ? value : "";
}
