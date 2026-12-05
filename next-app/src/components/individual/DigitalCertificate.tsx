"use client";

import { useTransition } from "react";
import NextLink from "next/link";
import { useTranslation } from "react-i18next";
import { PictureAsPdfOutlined } from "@mui/icons-material";
import type { Individual } from "@/redux/api/apiSlice";
import { useMode } from "@/lib/mode-context";
import { useSnackbar } from "@/components/SnackbarProvider";
import { problemText } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
import {
  issueCertificate,
  updateCertificate,
} from "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions";
import styles from "./DigitalCertificate.module.css";

/**
 * The digital certificate on the rabbit's page. Whether the viewer may open
 * the PDF is the API's `can_view_certificate` (ADR-0016: owner, breeder,
 * genebank manager, admin), the same check GET /api/v2/certificates/<number>
 * makes. Everyone else learns who may, and gets the public verification page;
 * a v1 certificate has none, so for it the note stands alone. The test
 * environment opens no PDF for now. The breeder (`can_issue_certificate`)
 * can update it: a new certificate with today's data, a corrected sex or a
 * new name too (#368, Jonas 2026-12-04); a v1 one keeps its original. A rabbit
 * with no certificate at all, dead or sold too, gets its first one here (#391).
 */
export function DigitalCertificate({
  individual,
  onUpdated,
  isEditing,
}: {
  individual: Individual;
  onUpdated?: () => void;
  /** The certificate prints the saved data: no first one while the page is edited. */
  isEditing?: boolean;
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const demo = mode === "demo";
  const { showSnackbar } = useSnackbar();
  const [isPending, startTransition] = useTransition();
  const current = individual.current_certificate;
  // A current PDF can outlive its number (ADR-0019, migrate_37_to_38): still show it.
  const certified = !!(individual.digital_certificate || current);
  // A blank paper number (legacy stores "") counts as none, as at the API.
  const canIssueFirst =
    !certified &&
    !individual.certificate &&
    individual.can_issue_certificate &&
    !demo;
  if (!individual.number || (!certified && !canIssueFirst)) return null;

  const run = (
    action: () => ReturnType<typeof updateCertificate>,
    done: string,
  ) =>
    startTransition(async () => {
      const result = await action();
      if (!result.success)
        return showSnackbar(
          result.error === "unexpected_error"
            ? t("individual.edit.unexpectedError")
            : // Litter rules arrive as bare keys; the rest is already text.
              problemText({ detail: result.error }),
          "error",
        );
      onUpdated?.();
      showSnackbar(t(done), "success");
    });

  if (canIssueFirst && individual.certificate_blocked === "sold")
    return (
      <div className={styles.root}>
        <p className={styles.note}>{t("individual.certificate.soldBefore")}</p>
      </div>
    );

  if (canIssueFirst)
    return (
      <div className={styles.root}>
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          onClick={() =>
            run(
              () => issueCertificate(individual.number!, individual.id!, mode),
              "individual.certificate.issuedNow",
            )
          }
          disabled={isPending || isEditing}
        >
          {t("individual.certificate.issue")}
        </button>
        <p className={styles.note}>
          {t(
            isEditing
              ? "individual.certificate.saveFirst"
              : "addRabbit.certificateAttester",
          )}
        </p>
      </div>
    );

  const verify = current && (
    <NextLink
      className={`sb-link sb-link-tap ${styles.link}`}
      href={`/stamboken/verifiera/${encodeURIComponent(current.verification_token)}`}
    >
      {t("individual.certificate.verify")}
    </NextLink>
  );

  return (
    <div className={styles.root}>
      {current && (
        <p className={`sb-meta ${styles.meta}`}>
          {/* The server's own date, so no time zone moves it a day. */}
          {t("individual.certificate.issued", {
            date: current.issued_at.slice(0, 10),
          })}
        </p>
      )}
      {individual.can_view_certificate && !demo ? (
        <div className={styles.actions}>
          <a
            className="sb-btn sb-btn-secondary sb-btn-sm"
            href={`/api/v2/certificates/${encodeURIComponent(individual.number)}`}
            target="_blank"
            rel="noopener"
          >
            <PictureAsPdfOutlined fontSize="small" aria-hidden />
            {t("individual.certificate.view")}
            <span className={styles.srOnly}>
              {" "}
              {t("individual.certificate.newTab")}
            </span>
          </a>
          {verify}
        </div>
      ) : (
        <>
          <p className={styles.note}>
            {t(
              demo && individual.can_view_certificate
                ? "individual.certificate.notInDemo"
                : "individual.certificate.onlyFor",
            )}
          </p>
          {verify}
        </>
      )}
      {/* The test environment writes no certificate files, as it opens none. */}
      {individual.can_issue_certificate &&
        individual.digital_certificate &&
        !demo && (
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            onClick={() =>
              run(
                () => updateCertificate(individual.number!, mode),
                "individual.edit.certificateUpdated",
              )
            }
            disabled={isPending}
          >
            {t("individual.edit.updateCertificate")}
          </button>
        )}
    </div>
  );
}
