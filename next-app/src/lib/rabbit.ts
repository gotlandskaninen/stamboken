import type { TFunction } from "i18next";
import type { Individual } from "@/redux/api/apiSlice";

/** The keys of individual.offspring.status, as the server's list of offspring has them. */
export type RabbitState =
  | "active"
  | "inactive"
  | "död"
  | "slaktad"
  | "avlivad"
  | "försvunnen";

/**
 * What the rabbit's page says about its state. A death without a date is known by its note only, which may begin with
 * the year ("2019, slaktad").
 */
export function rabbitState(rabbit: Individual): {
  state: RabbitState;
  date: string | null;
  year: string | null;
} {
  const note = rabbit.death_note?.toLowerCase() ?? "";
  const has = (...words: string[]) => words.some((word) => note.includes(word));
  const date = rabbit.death_date;
  const year = date
    ? null
    : (note.match(/^(19\d{2}|20\d{2})[\s,]/)?.[1] ?? null);
  if (!date && rabbit.alive !== false)
    return {
      state: rabbit.is_active ? "active" : "inactive",
      date: null,
      year: null,
    };
  if (!date && has("rymt", "rymde", "försvann", "stulen"))
    return { state: "försvunnen", date, year };
  if (rabbit.butchered || has("slakt", "kött"))
    return { state: "slaktad", date, year };
  if (has("avliv")) return { state: "avlivad", date, year };
  return { state: "död", date, year };
}

/** "3 år 7 mån"; for a rabbit that died on an unknown day "cirka …", from the note's year or its last row. */
export function rabbitAge(rabbit: Individual, t: TFunction): string | null {
  if (!rabbit.birth_date) return null;
  let end = new Date();
  let about = false;
  if (rabbit.death_date) end = new Date(rabbit.death_date);
  else if (rabbit.alive === false) {
    const { year } = rabbitState(rabbit);
    const last = (rabbit.herd_tracking ?? [])
      .map((row) => row.date)
      .filter((date): date is string => !!date)
      .sort()
      .pop();
    if (year) end = new Date(`${year}-07-01`);
    else if (last) {
      end = new Date(last);
      end.setFullYear(end.getFullYear() + 1); // it died some time after its last report
      if (end.getTime() > Date.now()) end = new Date();
    } else return null;
    about = true;
  }
  const days = Math.floor(
    Math.abs(end.getTime() - new Date(rabbit.birth_date).getTime()) / 86400000,
  );
  const part = (key: "years" | "months" | "days", n: number) =>
    t(`individual.view.${key}`, { n });
  const months = Math.floor((days % 365) / 30);
  const age =
    days < 30
      ? part("days", days)
      : days < 365
        ? part("months", Math.floor(days / 30))
        : [
            part("years", Math.floor(days / 365)),
            months > 0 && part("months", months),
          ]
            .filter(Boolean)
            .join(" ");
  return about ? t("individual.view.about", { what: age }) : age;
}

/** "Digitalt intyg 100061", "Pappersintyg 12" or null. */
export const certificateName = (rabbit: Individual, t: TFunction) =>
  rabbit.digital_certificate
    ? t("individual.view.digital", { number: rabbit.digital_certificate })
    : rabbit.certificate
      ? t("individual.view.paper", { number: rabbit.certificate })
      : rabbit.current_certificate // an old one whose number was lost
        ? t("individual.view.digitalNoNumber")
        : null;
