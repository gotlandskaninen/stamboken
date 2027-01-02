"use client";

import { useId, useState, useTransition } from "react";
import NextLink from "next/link";
import { useTranslation } from "react-i18next";
import { PictureAsPdfOutlined } from "@mui/icons-material";
import type { Individual } from "@/redux/api/apiSlice";
import { useMode } from "@/lib/mode-context";
import { useSnackbar } from "@/components/SnackbarProvider";
import { MarkDead, useMarkDead } from "@/components/herd/MarkDead";
import { problemText } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
import {
  correctCertificate,
  issueCertificate,
  undoCertificateCorrection,
  updateCertificate,
} from "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions";
import { confirmLitterCount } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";
import styles from "./DigitalCertificate.module.css";

/** require_reason's answer (app/utils/herd_tracking.py) when an undo needs a reason the page did not ask for. */
const REASON_MISSING = "Ange en anledning.";

/** Refusals the count field answers. */
const COUNT_RULES = ["litter_size6w_required", "litter_size6w_preliminary"];
/** Refusals only the litter's own page answers. */
const LITTER_RULES = ["roster_alive_exceeds_6w", "certificate_quota_exceeded"];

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
 * The genebank manager or admin (`can_correct_certificate`) corrects a v2
 * certificate when the breeder cannot or may not; the breeder stays the
 * attester (#375, Jonas 2026-12-07). Only when the register differs from it,
 * and she sees each change before she saves; a correction can be undone
 * (#593, Jonas 2026-12-17).
 */
export function DigitalCertificate({
  individual,
  onUpdated,
  onView,
}: {
  individual: Individual;
  onUpdated?: () => void;
  /** Shows the certificate's picture on the page; without it the button opens the PDF */
  onView?: () => void;
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const demo = mode === "demo";
  const { showSnackbar } = useSnackbar();
  const [isPending, startTransition] = useTransition();
  const current = individual.current_certificate;
  const fieldId = useId();
  const individualId = individual.id;
  // A first certificate the litter's rules refused: stays on the card, unlike a snackbar.
  const [problem, setProblem] = useState<string | null>(null);
  const [askCount, setAskCount] = useState(false);
  const [count, setCount] = useState("");
  const markDead = useMarkDead(count); // #931: told when the first issue is refused, and marked with the next
  // The open confirmation of a correction or of its undo, and the reason an undo may need.
  const [step, setStep] = useState<"correct" | "undo" | null>(null);
  const [reason, setReason] = useState("");
  // The page may be older than the 7 days: when the server asks for a reason, the form asks for one too.
  const [askReason, setAskReason] = useState(false);
  const [undoShown, setUndoShown] = useState<{
    token: string;
    version: number;
  } | null>(null);
  // A current PDF can outlive its number (ADR-0019, migrate_37_to_38): still show it.
  const certified = !!(individual.digital_certificate || current);
  // A blank paper number (legacy stores "") counts as none, as at the API.
  const canIssueFirst =
    !certified &&
    !individual.certificate &&
    individual.can_issue_certificate &&
    individual.certificate_blocked !== "paper" && // the page says elsewhere that it is wrong
    !demo;
  if (!individual.number || (!certified && !canIssueFirst)) return null;

  const run = (
    action: () => ReturnType<typeof updateCertificate>,
    done: string,
    onFail?: (error: string) => void,
  ) =>
    startTransition(async () => {
      const result = await action();
      if (!result.success) {
        onFail?.(result.error);
        return showSnackbar(
          result.error === "unexpected_error"
            ? t("individual.edit.unexpectedError")
            : // Litter rules arrive as bare keys; the rest is already text.
              problemText({ detail: result.error }),
          "error",
        );
      }
      setStep(null);
      setReason("");
      setAskReason(false);
      onUpdated?.();
      showSnackbar(t(done), "success");
    });

  if (canIssueFirst && individual.certificate_blocked === "sold")
    return (
      <div className={styles.root}>
        <p className={styles.note}>{t("individual.certificate.soldBefore")}</p>
      </div>
    );

  if (canIssueFirst) {
    const herd = individual.origin_herd?.herd;
    const litters = (
      <NextLink
        className={`sb-link sb-link-tap ${styles.link}`}
        href={`/stamboken/min-besattning?${herd ? `herd=${encodeURIComponent(herd)}&` : ""}tab=breeding${individual.breeding ? `&breeding=${individual.breeding}` : ""}`}
      >
        {t("individual.certificate.toLitters")}
      </NextLink>
    );
    const words = (error: string) =>
      error === "unexpected_error"
        ? t("individual.edit.unexpectedError")
        : problemText({ detail: error });
    const issue = (litterSize6w?: number) =>
      startTransition(async () => {
        setProblem(null);
        // The count first, as "Bekräfta antalet" in Min besättning: its own rights (the litter's herd,
        // also after a sale) and rules. A refusal there issues nothing.
        if (litterSize6w !== undefined) {
          const saved = await confirmLitterCount(
            individual.breeding!,
            litterSize6w,
            mode,
          );
          if (!saved.success) return setProblem(words(saved.error));
          // Saved: a retry only issues.
          setAskCount(false);
        }
        const result = await issueCertificate(
          individual.number!,
          individual.id!,
          mode,
          ...(markDead.body.mark_dead ? [markDead.body.mark_dead] : []),
        );
        if (result.success) {
          onUpdated?.();
          return showSnackbar(t("individual.certificate.issuedNow"), "success");
        }
        const { error } = result;
        if (result.markDead) {
          markDead.tell(result.markDead);
          if (error !== "roster_alive_exceeds_6w") setProblem(error); // changed since it was told
          return;
        }
        if (COUNT_RULES.includes(error)) return setAskCount(true);
        if (LITTER_RULES.includes(error)) setProblem(words(error));
        else showSnackbar(words(error), "error");
      });

    const refusal = problem && (
      <div className={styles.problem} role="alert">
        <p>{problem}</p>
        {litters}
      </div>
    );
    const kits = (button: string) =>
      markDead.offer && (
        <MarkDead
          offer={markDead.offer}
          chosen={markDead.chosen}
          onChange={markDead.setChosen}
          disabled={isPending}
          button={t(button)}
        />
      );
    const attester = (
      <p className={styles.note}>{t("addRabbit.certificateAttester")}</p>
    );

    if (askCount)
      return (
        <form
          className={styles.root}
          onSubmit={(event) => {
            event.preventDefault();
            issue(Number(count));
          }}
        >
          <div className={styles.field}>
            <label className="sb-label" htmlFor={fieldId}>
              {t("addRabbit.litterSize6w")}
            </label>
            <input
              id={fieldId}
              className={`sb-input ${styles.count}`}
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              required
              autoFocus
              value={count}
              onChange={(event) => setCount(event.target.value)}
              aria-describedby={`${fieldId}-help`}
            />
            <p id={`${fieldId}-help`} className={styles.help}>
              {t("individual.certificate.countHelp")}
            </p>
          </div>
          {refusal}
          {kits("individual.certificate.saveAndIssue")}
          {attester}
          <div className={styles.actions}>
            <button
              type="submit"
              className="sb-btn sb-btn-sm"
              disabled={isPending || !markDead.ready}
            >
              {t(
                isPending
                  ? "individual.certificate.issuing"
                  : "individual.certificate.saveAndIssue",
              )}
            </button>
            <button
              type="button"
              className="sb-btn sb-btn-ghost sb-btn-sm"
              onClick={() => {
                setAskCount(false);
                setProblem(null);
              }}
              disabled={isPending}
            >
              {t("individual.certificate.cancel")}
            </button>
          </div>
        </form>
      );

    return (
      <div className={styles.root}>
        {kits("individual.certificate.issue")}
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          onClick={() => issue()}
          disabled={isPending || !markDead.ready}
        >
          {t(
            isPending
              ? "individual.certificate.issuing"
              : "individual.certificate.issue",
          )}
        </button>
        {refusal}
        {attester}
      </div>
    );
  }

  // The genebank manager or admin, on a certificate in the new design outside the test environment (#375, #593).
  const corrector =
    individual.can_correct_certificate &&
    !!individual.digital_certificate &&
    !!current &&
    !demo;
  const compared = individual.certificate_changes;
  const correction = individual.certificate_correction;
  const needsReason = !!correction?.reason_required || askReason;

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
          {onView ? (
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              style={{ minHeight: 44 }}
              onClick={onView}
            >
              {t("individual.view.showCertificate")}
            </button>
          ) : (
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
          )}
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
        individualId != null &&
        individual.digital_certificate &&
        !demo && (
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            onClick={() =>
              run(
                () => updateCertificate(individual.number!, individualId, mode),
                "individual.edit.certificateUpdated",
              )
            }
            disabled={isPending}
          >
            {t("individual.edit.updateCertificate")}
          </button>
        )}
      {corrector && compared?.changes === null && (
        <p className={styles.note}>
          {t("individual.certificate.cannotCompare")}
        </p>
      )}
      {corrector &&
        compared?.correctable &&
        compared.changes &&
        (step === "correct" ? (
          <form
            className={styles.confirm}
            onSubmit={(event) => {
              event.preventDefault();
              run(
                () =>
                  correctCertificate(
                    individual.number!,
                    current.verification_token,
                    compared.changes!,
                    compared.version,
                    compared.register,
                    mode,
                  ),
                "individual.certificate.corrected",
              );
            }}
          >
            <h3 className={styles.heading}>
              {t("individual.certificate.changesHeading")}
            </h3>
            <ul className={styles.changes}>
              {compared.changes.map((change) => (
                <li key={change.label}>
                  <span className={styles.label}>{change.label}</span>{" "}
                  <span className={styles.from}>
                    {change.from ?? t("individual.certificate.notPrinted")}
                  </span>{" "}
                  <span aria-hidden>→</span>
                  <span className={styles.srOnly}>
                    {t("individual.certificate.becomes")}
                  </span>{" "}
                  <strong>
                    {change.to ?? t("individual.certificate.notPrinted")}
                  </strong>
                </li>
              ))}
            </ul>
            <p className={styles.note}>
              {t("individual.certificate.correctNote")}
            </p>
            <div className={styles.actions}>
              <button
                type="submit"
                className="sb-btn sb-btn-sm"
                disabled={isPending}
              >
                {t(
                  isPending
                    ? "individual.certificate.saving"
                    : "individual.certificate.saveCorrection",
                )}
              </button>
              <button
                type="button"
                className="sb-btn sb-btn-ghost sb-btn-sm"
                onClick={() => setStep(null)}
                disabled={isPending}
              >
                {t("individual.certificate.cancel")}
              </button>
            </div>
          </form>
        ) : (
          <>
            <p className={styles.note}>{t("individual.certificate.changed")}</p>
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              onClick={() => setStep("correct")}
              disabled={isPending}
            >
              {t("individual.certificate.correct")}
            </button>
          </>
        ))}
      {corrector &&
        correction &&
        (step === "undo" ? (
          <form
            className={styles.confirm}
            onSubmit={(event) => {
              event.preventDefault();
              run(
                () =>
                  undoCertificateCorrection(
                    individual.number!,
                    undoShown!.token,
                    undoShown!.version,
                    needsReason ? reason.trim() : null,
                    mode,
                  ),
                "individual.certificate.undone",
                (error) => setAskReason(error === REASON_MISSING),
              );
            }}
          >
            <p className={styles.note}>
              {t("individual.certificate.undoNote")}
            </p>
            {needsReason && (
              <div className={styles.field}>
                <label className="sb-label" htmlFor={`${fieldId}-reason`}>
                  {t("individual.certificate.reason")}
                </label>
                <textarea
                  id={`${fieldId}-reason`}
                  className={`sb-input ${styles.reason}`}
                  maxLength={1000}
                  required
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  aria-describedby={`${fieldId}-reason-help`}
                />
                <p id={`${fieldId}-reason-help`} className={styles.help}>
                  {t("individual.certificate.reasonHelp")}
                </p>
              </div>
            )}
            <div className={styles.actions}>
              <button
                type="submit"
                className="sb-btn sb-btn-sm"
                disabled={isPending}
              >
                {t("individual.certificate.undoCorrection")}
              </button>
              <button
                type="button"
                className="sb-btn sb-btn-ghost sb-btn-sm"
                onClick={() => setStep(null)}
                disabled={isPending}
              >
                {t("individual.certificate.cancel")}
              </button>
            </div>
          </form>
        ) : (
          <>
            <p className={styles.note}>
              {t("individual.certificate.correctionOpen")}
            </p>
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              onClick={() => {
                // The correction she confirms is the one shown now, also if the page refreshes meanwhile.
                setUndoShown({
                  token: current.verification_token,
                  version: compared?.version ?? 0,
                });
                setStep("undo");
              }}
              disabled={isPending}
            >
              {t("individual.certificate.undoCorrection")}
            </button>
          </>
        ))}
    </div>
  );
}
