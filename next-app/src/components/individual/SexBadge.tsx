"use client";

import { useTranslation } from "react-i18next";
import styles from "./rabbit.module.css";

/** ♀ Hona in clay, ♂ Hane in sky: the same mark on the rabbit's page and on its card in the herd (#676). */
export function SexBadge({ sex }: { sex?: string | null }) {
  const { t } = useTranslation();
  if (sex !== "female" && sex !== "male")
    return <span className="sb-badge">{t("individual.view.unknownSex")}</span>;
  return (
    <span
      className={`sb-badge ${sex === "female" ? "sb-badge-lera" : "sb-badge-himmel"}`}
    >
      <span aria-hidden="true" className={styles.sexSign}>
        {sex === "female" ? "♀" : "♂"}
      </span>
      {t(`individual.edit.${sex}`)}
    </span>
  );
}
