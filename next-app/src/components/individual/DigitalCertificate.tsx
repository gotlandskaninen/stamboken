"use client";

import { useTransition } from "react";
import NextLink from "next/link";
import { useTranslation } from "react-i18next";
import { PictureAsPdfOutlined } from "@mui/icons-material";
import type { Individual } from "@/redux/api/apiSlice";
import { useMode } from "@/lib/mode-context";
import { useSnackbar } from "@/components/SnackbarProvider";
import { updateCertificate } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions";
import styles from "./DigitalCertificate.module.css";

/**
 * The digital certificate on the rabbit's page. Whether the viewer may open
 * the PDF is the API's `can_view_certificate` (ADR-0016: owner, breeder,
 * genebank manager, admin), the same check GET /api/v2/certificates/<number>
 * makes. Everyone else learns who may, and gets the public verification page;
 * a v1 certificate has none, so for it the note stands alone. The test
 * environment opens no PDF for now. The breeder (`can_issue_certificate`)
 * can update it: a new certificate with today's data, a corrected sex or a
 * new name too (#368, Jonas 2026-12-04); a v1 one keeps its original.
 */
export function DigitalCertificate({
  individual,
  onUpdated,
}: {
  individual: Individual;
  onUpdated?: () => void;
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const demo = mode === "demo";
  const { showSnackbar } = useSnackbar();
  const [isPending, startTransition] = useTransition();
  const current = individual.current_certificate;
  // A current PDF can outlive its number (ADR-0019, migrate_37_to_38): still show it.
  if (!individual.number || (!individual.digital_certificate && !current))
    return null;

  const update = () =>
    startTransition(async () => {
      const result = await updateCertificate(individual.number!, mode);
      if (!result.success)
        return showSnackbar(
          result.error === "unexpected_error"
            ? t("individual.edit.unexpectedError")
            : result.error,
          "error",
        );
      onUpdated?.();
      showSnackbar(t("individual.edit.certificateUpdated"), "success");
    });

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
            onClick={update}
            disabled={isPending}
          >
            {t("individual.edit.updateCertificate")}
          </button>
        )}
    </div>
  );
}
