"use client";

import { useTransition } from "react";
import { useTranslation } from "react-i18next";
import { updateCertificate } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions";
import { problemText } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useMode } from "@/lib/mode-context";
import type { PrintedChange } from "@/lib/printedChanges";
import type { Individual } from "@/redux/api/apiSlice";
import styles from "./rabbit.module.css";

/** Whose move it is after a save: the owner's on paper, the breeder's or the manager's on a digital certificate. */
export type CertificateDuty =
  | "paper"
  | "update"
  | "manager"
  | "breeder"
  | "demo"
  | "kept";

/** Read from the rabbit as saved, so a certificate issued while the form was open counts; null without one. */
export function certificateDuty(
  saved: Individual,
  viewer: Individual,
  demo: boolean,
): CertificateDuty | null {
  if (saved.digital_certificate) {
    if (demo) return "demo"; // the test environment writes no certificate files
    if (viewer.can_issue_certificate) return "update";
    return viewer.can_correct_certificate && saved.current_certificate
      ? "manager"
      : "breeder";
  }
  if (saved.current_certificate) return "kept"; // its number was lost: no update for it
  return saved.certificate ? "paper" : null;
}

const shorten = (text: string) =>
  text.length > 60 ? `${text.slice(0, 60)}…` : text;

/** After a save that changed something the certificate shows (#676): what, and what to do about it. */
export function CertificateNotice({
  rabbit,
  duty,
  changes,
  onDone,
}: {
  rabbit: Individual;
  duty: CertificateDuty;
  changes: PrintedChange[];
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const { showSnackbar } = useSnackbar();
  const [busy, startTransition] = useTransition();
  const value = ({ field }: PrintedChange, raw: PrintedChange["to"]) =>
    field === "rex"
      ? t(raw ? "coat.rex" : "coat.normal")
      : raw === "female" || raw === "male"
        ? t(`individual.edit.${raw}`)
        : raw
          ? shorten(String(raw))
          : t("individual.notice.empty");
  const names = changes.map(({ field }) =>
    t(`individual.notice.field.${field}`),
  );
  const what =
    names.length > 1
      ? t("individual.notice.andLast", {
          list: names.slice(0, -1).join(", "),
          last: names[names.length - 1],
        })
      : names[0];
  const title =
    duty === "paper"
      ? "paperTitle"
      : duty === "update"
        ? "askTitle"
        : "oldTitle";

  const update = () =>
    startTransition(async () => {
      const result = await updateCertificate(rabbit.number!, rabbit.id!, mode);
      if (!result.success)
        return showSnackbar(
          result.error === "unexpected_error"
            ? t("individual.edit.unexpectedError")
            : problemText({ detail: result.error }),
          "error",
        );
      onDone();
      showSnackbar(t("individual.edit.certificateUpdated"), "success");
    });

  return (
    <section
      role="status"
      className={`sb-card ${styles.card} ${styles.notice}`}
    >
      <h2 className={styles.h2}>{t(`individual.notice.${title}`)}</h2>
      <p>
        {t(`individual.notice.${duty}`, { what, number: rabbit.certificate })}
        {duty === "paper" &&
          changes.some((change) => !change.onEveryPaper) &&
          ` ${t("individual.notice.paperSome")}`}
      </p>
      <ul className={styles.changes}>
        {changes.map((change) => {
          const label = t(`individual.notice.field.${change.field}`);
          return (
            <li key={change.field}>
              {label[0].toUpperCase() + label.slice(1)}:{" "}
              <s>{value(change, change.from)}</s>{" "}
              <span aria-hidden="true">→</span>{" "}
              <strong>{value(change, change.to)}</strong>
            </li>
          );
        })}
      </ul>
      <div className={styles.actions}>
        {duty === "update" && (
          <button
            type="button"
            className={`sb-btn ${styles.button}`}
            disabled={busy}
            onClick={update}
          >
            {t(
              busy
                ? "individual.notice.updating"
                : "individual.edit.updateCertificate",
            )}
          </button>
        )}
        <button
          type="button"
          className={`sb-btn ${duty === "update" ? "sb-btn-ghost" : "sb-btn-secondary"} ${styles.button}`}
          disabled={busy}
          onClick={onDone}
        >
          {t(
            duty === "update"
              ? "individual.notice.later"
              : "individual.notice.ok",
          )}
        </button>
      </div>
    </section>
  );
}
