"use client";

import { useTranslation } from "react-i18next";
import type { Individual, LimitedIndividual } from "@/redux/api/apiSlice";
import { certificateName } from "@/lib/rabbit";
import { Row } from "./RabbitFacts";
import styles from "./rabbit.module.css";

/**
 * Under the form (#676): what is not changed there, and what to do when it is wrong. A member writes to the genebank
 * manager; who corrects numbers (`onCorrect`) opens that dialog.
 */
export function LockedFacts({
  rabbit,
  onAsk,
  onCorrect,
}: {
  rabbit: Individual;
  onAsk?: () => void;
  onCorrect?: () => void;
}) {
  const { t } = useTranslation();
  const parent = (rabbit: LimitedIndividual | null) =>
    [rabbit?.name, rabbit?.number].filter(Boolean).join(" · ") ||
    t("individual.view.unknownParent");
  return (
    <section className={`sb-card ${styles.card}`}>
      <h2 className={styles.h2}>{t("individual.locked.title")}</h2>
      {(onCorrect || onAsk) && (
        <p>
          {t(onCorrect ? "individual.locked.correct" : "individual.locked.ask")}
        </p>
      )}
      <dl className={styles.rows}>
        <Row label={t("individual.locked.number")}>{rabbit.number}</Row>
        <Row label={t("individual.locked.born")}>
          {rabbit.birth_date ?? t("individual.view.unknownParent")}
        </Row>
        <Row label={t("individual.view.mother")}>{parent(rabbit.mother)}</Row>
        <Row label={t("individual.view.father")}>{parent(rabbit.father)}</Row>
        <Row label={t("individual.view.certificate")}>
          {certificateName(rabbit, t) ?? t("individual.locked.none")}
        </Row>
      </dl>
      {(onCorrect || onAsk) && (
        <button
          type="button"
          className={`sb-btn sb-btn-secondary ${styles.button}`}
          onClick={onCorrect ?? onAsk}
        >
          {t(
            onCorrect
              ? "individual.correction.menu"
              : "individual.locked.button",
          )}
        </button>
      )}
    </section>
  );
}
