"use client";

import { useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import { undoRegistration } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions";
import { useMode } from "@/lib/mode-context";
import { useUser } from "@/lib/user-context";
import type { Individual } from "@/redux/api/apiSlice";
import styles from "./rabbit.module.css";
import { UndoRegistrationDialog } from "./UndoRegistrationDialog";

export type CorrectionValues = {
  number: string;
  position: number;
  breeding_id: number;
  bunny_id: number | null;
  litter_size: number | null;
  litter_size6w: number | null;
  sex: string | null;
  color: string | null;
  name: string | null;
  color_note: string | null;
  eye_color: string | null;
  claw_color: string | null;
  belly_color: string | null;
  hair_notes: string | null;
  rex: boolean;
  certificate_type: "paper" | "digital";
  paper_certificate: string | null;
  paper_number: string | null;
};

export type RegistrationStatus = {
  can_undo: boolean;
  can_correct: boolean;
  needs_reason: boolean;
  until: string | null;
  blocked: { title: string; detail: string } | null;
  values: CorrectionValues | null;
  /** Kits marked as dead with the registration, alive again when it is undone (#931). */
  kits_back?: number;
};

interface Props {
  individual: Pick<
    Individual,
    | "id"
    | "number"
    | "genebank_id"
    | "current_certificate"
    | "digital_certificate"
  >;
  status: RegistrationStatus;
  undoOpen: boolean;
  onUndoOpenChange: (open: boolean) => void;
  onCorrect?: () => void;
}

export function RegistrationBox({
  individual,
  status,
  undoOpen,
  onUndoOpenChange,
  onCorrect,
}: Props) {
  const { t } = useTranslation();
  const mode = useMode();
  const user = useUser();
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const { id, number } = individual;
  const { blocked, until, needs_reason } = status;
  const undoOnly = status.can_correct ? "" : "Undo"; // #870: its certificate is being corrected
  if (id == null || !number || blocked?.title === "window_closed") return null;
  if (!blocked && !status.can_undo && !status.can_correct) return null;
  if (
    blocked?.title === "no_registration_post" &&
    !user.is_admin &&
    !user.is_manager?.includes(individual.genebank_id)
  ) {
    // Without a post, Flask derives until from the certificate date, if known.
    const today = new Date().toLocaleDateString("sv-SE", {
      timeZone: "Europe/Stockholm",
    });
    if (!until || until < today) return null;
  }

  const confirm = (reason?: string) => {
    startTransition(async () => {
      const result = await undoRegistration(id, { number, reason }, mode);
      if (!result.success) {
        setError(
          result.error === "unexpected_error"
            ? t("individual.registration.failed")
            : result.error,
        );
      }
    });
  };

  return (
    <section
      className="sb-card"
      style={{
        minWidth: 0,
        padding: "var(--sb-s-5)",
        overflowWrap: "anywhere",
      }}
    >
      <h2 className={styles.h2}>{t("individual.registration.title")}</h2>
      {blocked ? (
        <p>{blocked.detail}</p>
      ) : (
        <>
          <p>
            {until && !needs_reason
              ? t(`individual.registration.until${undoOnly}`, { datum: until })
              : t(`individual.registration.withReason${undoOnly}`)}
          </p>
          <div
            style={{ display: "flex", flexWrap: "wrap", gap: "var(--sb-s-2)" }}
          >
            {status.can_undo && (
              <button
                type="button"
                className="sb-btn sb-btn-secondary"
                onClick={() => onUndoOpenChange(true)}
              >
                {t("individual.registration.undo")}
              </button>
            )}
            {status.can_correct && (
              <button
                type="button"
                className="sb-btn sb-btn-secondary"
                onClick={onCorrect}
                disabled={!onCorrect}
              >
                {t("individual.registration.correct")}
              </button>
            )}
          </div>
          {undoOpen && (
            <UndoRegistrationDialog
              open={undoOpen}
              number={number}
              individualId={id!}
              status={{
                ...status,
                currentCertificateNumber: individual.current_certificate
                  ? individual.digital_certificate
                  : null,
              }}
              busy={busy}
              error={error}
              onClose={() => {
                setError(null);
                onUndoOpenChange(false);
              }}
              onConfirm={confirm}
            />
          )}
        </>
      )}
    </section>
  );
}
