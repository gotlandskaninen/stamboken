"use client";

import React from "react";
import { useTranslation } from "react-i18next";
import type { Individual } from "@/redux/api/apiSlice";
import { rabbitAge, rabbitState } from "@/lib/rabbit";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import { MoreActions, type RabbitAction } from "./MoreActions";
import { SexBadge } from "./SexBadge";
import styles from "./rabbit.module.css";

const herdOf = (herd: Individual["herd"] | null | undefined) =>
  typeof herd === "object" ? herd?.herd : herd;

function Badges({ rabbit }: { rabbit: Individual }) {
  const { t } = useTranslation();
  const { state } = rabbitState(rabbit);
  const { certificate, digital_certificate: digital } = rabbit;
  const origin = herdOf(rabbit.origin_herd);
  const herd = herdOf(rabbit.herd);
  return (
    <div className={styles.badges}>
      <SexBadge sex={rabbit.sex} />
      <span
        className={`sb-badge${state === "active" ? " sb-badge-mossa" : ""}`}
      >
        {t(`individual.offspring.status.${state}`)}
      </span>
      {(digital || certificate) && (
        <span className={`sb-badge${digital ? " sb-badge-skog" : ""}`}>
          {digital && <span aria-hidden="true">✓ </span>}
          {t("individual.view.certificateBadge", {
            number: digital || certificate,
          })}
        </span>
      )}
      {rabbit.paper_certificate_checked && (
        <span className="sb-badge sb-badge-mossa">
          {t("individual.view.checked")}
        </span>
      )}
      {rabbit.paper_certificate_warning && (
        <span className="sb-badge sb-badge-lera">
          {t(
            `individual.view.${rabbit.paper_certificate_warning === "kontrolleras" ? "paperChecking" : "paperWrong"}`,
          )}
        </span>
      )}
      {/* Sold out of the genebank it was not bought by the one who reads this */}
      {origin && origin !== herd && !isOutsideGenebankHerd(herd ?? "") && (
        <span className="sb-badge sb-badge-himmel">
          {t("individual.view.bought", { herd: origin })}
        </span>
      )}
      {rabbit.castration_date && (
        <span className="sb-badge">
          {t("individual.view.castrated", { date: rabbit.castration_date })}
        </span>
      )}
    </div>
  );
}

/** "Född 2023-05-15 (3 år 7 mån), blå (färg 14)." and, unless it is active, why not. */
function Sentence({ rabbit }: { rabbit: Individual }) {
  const { t } = useTranslation();
  const age = rabbitAge(rabbit, t);
  const { state, date, year } = rabbitState(rabbit);
  const color =
    rabbit.color &&
    `${rabbit.color.toLowerCase()}${rabbit.color_id ? ` (${t("individual.view.color", { id: rabbit.color_id })})` : ""}`;
  const facts = [
    rabbit.birth_date &&
      (age
        ? t(
            rabbit.alive === false
              ? "individual.view.diedAged"
              : "individual.view.born",
            { date: rabbit.birth_date, age },
          )
        : `${t("individual.locked.born")} ${rabbit.birth_date}`),
    color,
    rabbit.rex && t("coat.rex").toLowerCase(),
  ].filter((fact): fact is string => !!fact);
  const status = t(`individual.offspring.status.${state}`);
  const reason =
    state === "active"
      ? null
      : state === "inactive"
        ? rabbit.inactive_reason &&
          `${status}: ${t(`individual.view.inactive.${rabbit.inactive_reason}`)}.`
        : `${[status, date ?? (year && t("individual.view.about", { what: year }))].filter(Boolean).join(" ")}.`;
  if (!facts.length && !reason) return null;
  const first = facts.join(", ");
  return (
    <p className={styles.sentence}>
      {first && `${first[0].toUpperCase()}${first.slice(1)}.`}
      {reason && (
        <>
          {" "}
          <strong>{reason}</strong>
        </>
      )}
    </p>
  );
}

/** A button only when pressing it does something. */
function Opener({
  onPhoto,
  label,
  children,
}: {
  onPhoto?: () => void;
  label: string;
  children: React.ReactNode;
}) {
  if (!onPhoto) return children;
  return (
    <button
      type="button"
      className={styles.photoOpen}
      aria-label={label}
      onClick={onPhoto}
    >
      {children}
    </button>
  );
}

/**
 * The top of the rabbit's page (#676): who it is, and what one can do with it. Whoever may edit presses the name
 * itself or Ändra uppgifter; Sälj and Rapportera död are in sight too, since a menu is not looked into.
 */
export function RabbitHeader({
  rabbit,
  back,
  onEdit,
  onSell,
  onReportDeath,
  more,
  onPhoto,
  listing,
}: {
  rabbit: Individual;
  back: React.ReactNode;
  /** Undefined for someone who may not edit the rabbit */
  onEdit?: () => void;
  onSell?: () => void;
  onReportDeath?: () => void;
  more: RabbitAction[];
  /** Opens the photo in full size; undefined until there is a photo to open */
  onPhoto?: () => void;
  /** The way to the rabbit's public ad, first among the buttons (#60) */
  listing?: React.ReactNode;
}) {
  const { t } = useTranslation();
  // The server's own text: a time parsed here differs between the server's zone and the browser's
  const photo = `/uppladdningar/kaniner/${rabbit.number}.jpg?v=${encodeURIComponent(rabbit.updated_at ?? "")}`;
  const [broken, setBroken] = React.useState<string | null>(null);
  const name = rabbit.name || t("individual.unnamed");
  const button = `sb-btn sb-btn-secondary ${styles.button}`;
  return (
    <header className={styles.head} data-tour="rabbit-card">
      {back}
      <div className={styles.headRow}>
        <div className={styles.thumb}>
          {rabbit.has_photo && broken !== photo ? (
            <Opener onPhoto={onPhoto} label={t("photos.enlarge")}>
              {/* eslint-disable-next-line @next/next/no-img-element -- served by nginx, not for next/image */}
              <img
                className={styles.photo}
                src={photo}
                alt={rabbit.name || rabbit.number || ""}
                onError={() => setBroken(photo)}
              />
            </Opener>
          ) : (
            <div className={`sb-placeholder ${styles.noPhoto}`}>
              {t("individual.view.noPhoto")}
            </div>
          )}
        </div>
        <div className={styles.titles}>
          <div className="sb-eyebrow">{rabbit.number}</div>
          <h1 className={styles.name}>
            {onEdit ? (
              <button
                type="button"
                className={styles.nameButton}
                title={t("individual.view.editName")}
                onClick={onEdit}
              >
                {name}
              </button>
            ) : (
              name
            )}
          </h1>
          <Sentence rabbit={rabbit} />
          <Badges rabbit={rabbit} />
        </div>
      </div>
      {(onEdit || more.length > 0 || listing) && (
        <div className={styles.actions}>
          {listing}
          {onEdit && (
            <button
              type="button"
              className={`${button} ${styles.edit}`}
              data-edit-toggle
              data-tour="edit-rabbit"
              onClick={onEdit}
            >
              {t("individual.edit.editButton")}
            </button>
          )}
          {onSell && (
            <button type="button" className={button} onClick={onSell}>
              {t("individual.edit.sellIndividual")}
            </button>
          )}
          {onReportDeath && (
            <button
              type="button"
              className={`${button} ${styles.danger}`}
              onClick={onReportDeath}
            >
              {t("individual.death.reportAction")}
            </button>
          )}
          <MoreActions actions={more} />
        </div>
      )}
    </header>
  );
}
