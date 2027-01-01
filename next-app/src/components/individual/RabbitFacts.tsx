"use client";

import React from "react";
import NextLink from "next/link";
import { useTranslation } from "react-i18next";
import type { FormerNumber, Individual } from "@/redux/api/apiSlice";
import { bodyfatLabels } from "@/lib/bodyfatLabels";
import { certificateName } from "@/lib/rabbit";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import { HealthSection, latest } from "./HealthSection";
import styles from "./rabbit.module.css";

export function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.row}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** "Tidigare nummer" (#484): an old certificate may show one of them. A number another rabbit has or had says so,
 * with a link only when the reader may see that rabbit. */
function FormerNumbers({ numbers }: { numbers: FormerNumber[] }) {
  return numbers.map((former, i) => (
    <span key={former.number}>
      {i > 0 && ", "}
      {former.number}
      {former.other_rabbit && (
        <>
          {" "}
          (numret har också använts för en annan kanin
          {former.other_number && (
            <>
              , som i dag har nummer{" "}
              <NextLink
                className="sb-link sb-link-tap"
                href={`/stamboken/individ/${encodeURIComponent(former.other_number)}`}
              >
                {former.other_number}
              </NextLink>
            </>
          )}
          )
        </>
      )}
    </span>
  ));
}

/** The form's fields that every rabbit has something to write in; hårlag and färganteckning are for the unusual. */
const EXPECTED = ["eye_color", "claw_color", "belly_color"] as const;
export type FormField = "name" | "notes" | (typeof EXPECTED)[number];

/** What Stamboken knows about the rabbit, one row each (#676). What is not filled in has no row. */
export function RabbitFacts({
  rabbit,
  certificate,
  onFillIn,
  myHerds = [],
}: {
  rabbit: Individual;
  /** The certificate's picture and actions */
  certificate: React.ReactNode;
  /** Opens the form at the first field that is missing; undefined for someone who may not edit */
  onFillIn?: (field: FormField) => void;
  /** The reader's herds: the breeder knows what is right, the one who has the rabbit corrects it (#870, #879) */
  myHerds?: string[];
}) {
  const { t } = useTranslation();
  const missing = EXPECTED.filter((field) => !rabbit[field]);
  const weight = latest(rabbit.weights);
  const bodyfat = latest(rabbit.bodyfat);
  const holder = typeof rabbit.herd === "object" ? rabbit.herd.herd : null;
  const sold =
    !!holder && !!rabbit.origin_herd && holder !== rabbit.origin_herd.herd;
  // sold within the genebank although it has no certificate yet (#870); outside it needs none
  const soldWithout =
    !rabbit.certificate && sold && !isOutsideGenebankHerd(holder);
  const bred = myHerds.find((herd) => herd === rabbit.origin_herd?.herd);
  const has = myHerds.find((herd) => herd === holder);
  // what the reader is to do; nothing once the corrected one is in, or its photo waits for the queue
  const warning = rabbit.paper_certificate_warning;
  const nothingLeft =
    warning === "kontrolleras" ||
    (warning === "fel" && rabbit.paper_certificate_photo === "vantar");
  const mine = nothingLeft
    ? null
    : !sold
      ? bred && "breeder"
      : has
        ? rabbit.paper_certificate_told
          ? "correct"
          : warning === "vantar" && "wait"
        : // told: the breeder has answered
          bred &&
          warning === "vantar" &&
          !rabbit.paper_certificate_told &&
          "breederSold";
  const uploads = mine === "breeder" ? bred : mine === "correct" ? has : null;
  const measured = (value: string, date: string) =>
    t("individual.view.measurement", { value, date });
  const text = (label: string, value: string | null | undefined) =>
    value && (
      <Row label={label}>
        <span className={styles.text}>{value}</span>
      </Row>
    );
  return (
    <section aria-label={t("individual.view.facts")}>
      <dl className={styles.rows}>
        <Row label={t("individual.view.certificate")}>
          {certificateName(rabbit, t) ?? (
            <span className={styles.muted}>
              {t("individual.view.noCertificate")}
            </span>
          )}
          {rabbit.paper_certificate_checked && (
            <div className="sb-meta">
              {t("individual.view.paperChecked", {
                date: new Date(
                  rabbit.paper_certificate_checked,
                ).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" }),
              })}
            </div>
          )}
          {rabbit.paper_certificate_warning && (
            <div>
              {t(
                `individual.view.paperWarning.${mine || rabbit.paper_certificate_warning}`,
              )}
              {soldWithout && ` ${t("individual.view.paperWarning.sold")}`}
              {uploads && (
                <>
                  <br />
                  <NextLink
                    className={`${styles.textButton} ${styles.paperLink}`}
                    href={`/stamboken/inskick/ny?herd=${encodeURIComponent(uploads)}`}
                  >
                    {t("individual.view.paperWarning.upload")}
                  </NextLink>
                </>
              )}
            </div>
          )}
          {certificate}
        </Row>
        {/* What the member writes about the rabbit herself, so near the top and never out of sight (drift #234) */}
        {rabbit.notes || !onFillIn ? (
          text(t("individual.edit.notes"), rabbit.notes)
        ) : (
          <Row label={t("individual.edit.notes")}>
            <button
              type="button"
              className={styles.textButton}
              onClick={() => onFillIn("notes")}
            >
              {t("individual.view.writeNote")}
            </button>
          </Row>
        )}
        {text(t("individual.edit.deathNote"), rabbit.death_note)}
        {text(t("individual.edit.eyeColor"), rabbit.eye_color)}
        {text(t("individual.edit.clawColor"), rabbit.claw_color)}
        {text(t("individual.edit.bellyColor"), rabbit.belly_color)}
        {text(t("individual.edit.hairNotes"), rabbit.hair_notes)}
        {text(t("individual.edit.colorNote"), rabbit.color_note)}
        {!!rabbit.former_numbers?.length && (
          <Row label={t("individual.view.formerNumbers")}>
            <FormerNumbers numbers={rabbit.former_numbers} />
          </Row>
        )}
        {weight && (
          <Row label={t("individual.view.weight")}>
            {measured(`${weight.weight} kg`, weight.date)}
          </Row>
        )}
        {bodyfat && (
          <Row label={t("individual.view.bodyfat")}>
            {measured(
              bodyfatLabels[bodyfat.bodyfat] || bodyfat.bodyfat,
              bodyfat.date,
            )}
          </Row>
        )}
      </dl>
      <HealthSection individual={rabbit} />
      {onFillIn && rabbit.alive && missing.length > 0 && (
        <button
          type="button"
          className={styles.textButton}
          onClick={() => onFillIn(missing[0])}
        >
          {t("individual.view.fillIn", { count: missing.length })}
        </button>
      )}
    </section>
  );
}
