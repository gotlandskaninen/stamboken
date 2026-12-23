"use client";

import React from "react";
import NextLink from "next/link";
import { ListItemText, Menu, MenuItem } from "@mui/material";
import { ExpandMore as ExpandMoreIcon } from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import type { Individual } from "@/redux/api/apiSlice";
import { rabbitAge, rabbitState } from "@/lib/rabbit";
import styles from "./rabbit.module.css";

/** A choice under Mer: a link, or something the page does. */
export type RabbitAction = { label: string } & (
  | { href: string }
  | { onClick: () => void }
);

const herdOf = (herd: Individual["herd"] | null | undefined) =>
  typeof herd === "object" ? herd?.herd : herd;

function Badges({ rabbit }: { rabbit: Individual }) {
  const { t } = useTranslation();
  const { state } = rabbitState(rabbit);
  const { sex, certificate, digital_certificate: digital } = rabbit;
  const origin = herdOf(rabbit.origin_herd);
  return (
    <div className={styles.badges}>
      {sex === "female" || sex === "male" ? (
        <span
          className={`sb-badge ${sex === "female" ? "sb-badge-lera" : "sb-badge-himmel"}`}
        >
          <span aria-hidden="true" className={styles.sexSign}>
            {sex === "female" ? "♀" : "♂"}
          </span>
          {t(`individual.edit.${sex}`)}
        </span>
      ) : (
        <span className="sb-badge">{t("individual.view.unknownSex")}</span>
      )}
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
      {origin && origin !== herdOf(rabbit.herd) && (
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

function More({ actions }: { actions: RabbitAction[] }) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const button = `sb-btn sb-btn-secondary ${styles.button}`;
  if (!actions.length) return null;
  // One choice needs no menu to look in
  if (actions.length === 1) {
    const [only] = actions;
    return "href" in only ? (
      <NextLink className={button} href={only.href}>
        {only.label}
      </NextLink>
    ) : (
      <button type="button" className={button} onClick={only.onClick}>
        {only.label}
      </button>
    );
  }
  const close = () => setAnchor(null);
  return (
    <>
      <button
        type="button"
        className={button}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        {t("individual.edit.moreActions")}
        <ExpandMoreIcon fontSize="small" aria-hidden />
      </button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={close}>
        {actions.map((action) => {
          const text = <ListItemText>{action.label}</ListItemText>;
          return "href" in action ? (
            <MenuItem
              key={action.label}
              component={NextLink}
              href={action.href}
              onClick={close}
              sx={{ minHeight: 48 }}
            >
              {text}
            </MenuItem>
          ) : (
            <MenuItem
              key={action.label}
              onClick={() => {
                close();
                action.onClick();
              }}
              sx={{ minHeight: 48 }}
            >
              {text}
            </MenuItem>
          );
        })}
      </Menu>
    </>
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
  photoUpload,
}: {
  rabbit: Individual;
  back: React.ReactNode;
  /** Undefined for someone who may not edit the rabbit */
  onEdit?: () => void;
  onSell?: () => void;
  onReportDeath?: () => void;
  more: RabbitAction[];
  photoUpload?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [broken, setBroken] = React.useState(false);
  const name = rabbit.name || t("individual.unnamed");
  const button = `sb-btn sb-btn-secondary ${styles.button}`;
  return (
    <header className={styles.head} data-tour="rabbit-card">
      {back}
      <div className={styles.headRow}>
        <div className={styles.thumb}>
          {rabbit.has_photo && !broken ? (
            // eslint-disable-next-line @next/next/no-img-element -- served by nginx, not for next/image
            <img
              className={styles.photo}
              // The server's own text: a time parsed here differs between the server's zone and the browser's
              src={`/uppladdningar/kaniner/${rabbit.number}.jpg?v=${encodeURIComponent(rabbit.updated_at ?? "")}`}
              alt={rabbit.name || rabbit.number || ""}
              onError={() => setBroken(true)}
            />
          ) : (
            <div className={`sb-placeholder ${styles.noPhoto}`}>
              {t("individual.view.noPhoto")}
            </div>
          )}
          {photoUpload}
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
      {(onEdit || more.length > 0) && (
        <div className={styles.actions}>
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
          <More actions={more} />
        </div>
      )}
    </header>
  );
}
