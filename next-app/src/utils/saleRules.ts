import {
  addDays,
  differenceInCalendarDays,
  format,
  isValid,
  parseISO,
  startOfDay,
} from "date-fns";

/** Herd codes meaning "sold outside the genebank" (one per genebank). */
export const OUTSIDE_GENEBANK_HERDS = ["GX1", "MX1"] as const;

export const MIN_SALE_AGE_DAYS = 43;

/** Herd as listed by GET /api/v2/genebank/<id>/herds. */
export interface GenebankHerd {
  herd: string;
  herd_name: string | null;
  is_active: boolean;
}

export function isOutsideGenebankHerd(code: string): boolean {
  return (OUTSIDE_GENEBANK_HERDS as readonly string[]).includes(code);
}

interface TrackingRow {
  date: string | null;
}

/**
 * Earliest allowed sale date (mirrors legacy and the API): birth + 43 days
 * when the latest herd-tracking row is the birth row (or there is none),
 * otherwise the day after the latest herd-tracking date.
 */
export function minSaleDate(
  birthDate: string | null | undefined,
  herdTracking: TrackingRow[] | null | undefined,
): Date | null {
  const latest = (herdTracking ?? [])
    .map((row) => row.date)
    .filter((d): d is string => !!d)
    .sort()
    .at(-1);
  if (latest && latest !== birthDate) return addDays(parseISO(latest), 1);
  if (birthDate) return addDays(parseISO(birthDate), MIN_SALE_AGE_DAYS);
  return null;
}

/**
 * Today's calendar date in Stockholm (the API validates against it), as a Date at
 * local midnight so it compares with date-picker values. The browser's own
 * timezone must not decide what "today" is.
 */
export function stockholmToday(now: Date = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Stockholm",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(now);
  const part = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value);
  return new Date(part("year"), part("month") - 1, part("day"));
}

export type SaleDateProblem = "invalid" | "future" | "tooEarly";

export function validateSaleDate(
  date: Date | null,
  min: Date | null,
  today: Date = stockholmToday(),
): SaleDateProblem | null {
  if (!date || !isValid(date)) return "invalid";
  if (startOfDay(date) > startOfDay(today)) return "future";
  if (min && startOfDay(date) < startOfDay(min)) return "tooEarly";
  return null;
}

export const toIsoDate = (date: Date): string => format(date, "yyyy-MM-dd");

/** The seller's answer on the doe's open mating, 26–38 days before the sale (#355). */
export type MatingAnswer = "draktig" | "har_fott" | "ingen_kull";
/** "Inget svar" sent as such: asked, the paper does not say, so the mating stays (an omitted answer keeps the earlier one). */
export const NO_ANSWER = "ingen_uppgift";
export type SaleAnswer = MatingAnswer | typeof NO_ANSWER;
const MIN_GESTATION_DAYS = 26; // a rabbit's gestation, as the API's MIN_GESTATION_DAYS and MAX_GESTATION_DAYS
const MAX_GESTATION_DAYS = 38;
const GESTATION_DAYS = 31;

/**
 * The open mating (its breed date) the seller is asked about for a sale from `first` to `last` (one day, or the
 * month when the day is unknown), as the API decides it (individual_commands.sale_mating): mated at most 38 days
 * before a day of the sale, the one nearest 31 days before `last`; asked when it is 26 days or more before the
 * sale, or always for a month. Null asks nothing: no such mating, or one that follows the doe by itself.
 */
export function matingQuestion(
  matings: readonly string[] | null | undefined,
  first: string,
  last: string,
): string | null {
  if (!isValid(parseISO(first)) || !isValid(parseISO(last))) return null; // a day the month does not have
  const days = (mated: string) =>
    differenceInCalendarDays(parseISO(last), parseISO(mated));
  const earliest = format(
    addDays(parseISO(first), -MAX_GESTATION_DAYS),
    "yyyy-MM-dd",
  );
  const candidates = (matings ?? []).filter(
    (mated) => mated >= earliest && mated <= last,
  );
  const nearest = candidates.sort(
    (a, b) =>
      Math.abs(days(a) - GESTATION_DAYS) - Math.abs(days(b) - GESTATION_DAYS),
  )[0];
  if (!nearest) return null;
  return first !== last || days(nearest) >= MIN_GESTATION_DAYS ? nearest : null;
}

/**
 * The greatest age, in days, of kits born after a mating on `breedDate` by a sale on `saleDay`: a birth comes 26
 * days after the mating at the earliest. Null under one day, as the API's mating_refusal says it.
 */
export function kitsAtMost(breedDate: string, saleDay: string): number | null {
  const days =
    differenceInCalendarDays(parseISO(saleDay), parseISO(breedDate)) -
    MIN_GESTATION_DAYS;
  return Number.isFinite(days) && days >= 1 ? days : null;
}
