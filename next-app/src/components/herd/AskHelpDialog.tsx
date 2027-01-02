"use client";

import React from "react";
import {
  DialogActions,
  DialogContent,
  DialogTitle,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import type { ActionResult } from "@/app/(app)/stamboken/(dashboard)/inkorg/actions";
import { serverReason } from "@/app/(app)/stamboken/(dashboard)/arsrapport/reportError";
import styles from "@/app/(app)/stamboken/(dashboard)/arsrapport/arsrapport.module.css";
import { BackDialog } from "@/components/BackDialog";

const MAX_TEXT = 2000; // the queue's note (inbox.MAX_NOTE)

interface Props {
  open: boolean;
  /** What the dialog asks for, above the field */
  intro: React.ReactNode;
  /** The text for a failure the server gave no words for */
  failed: (status?: number) => React.ReactNode;
  send: (text: string) => Promise<ActionResult<{ id: number }>>;
  onClose: () => void;
  /** The case says enough without a line (the registration names the litter) */
  optional?: boolean;
  /** Another matter than a question: its words, and what the field holds from the start */
  words?: {
    title: string;
    label: string;
    initial: string;
    sent: (id: number) => React.ReactNode;
  };
}

// "Få hjälp" (#473, texts Jonas 2026-12-16): the member's question becomes a case in the genebank's queue, and the
// genebank's manager answers by mail. Shared by the yearly report and the registration (#484).
function Body({
  intro,
  failed,
  send,
  onClose,
  optional = false,
  words,
}: Props) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down("sm"));
  const [text, setText] = React.useState(words?.initial ?? "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<React.ReactNode>(null);
  const [sent, setSent] = React.useState<number | null>(null);

  const submit = async () => {
    if (busy) return;
    const question = text.trim();
    if (!question && !optional) return setError("Skriv din fråga.");
    setBusy(true);
    setError(null);
    try {
      const res = await send(question);
      if (res.ok) setSent(res.data.id);
      else setError(serverReason(res.problem) ?? failed(res.problem.status));
    } catch {
      setError(failed());
    } finally {
      setBusy(false);
    }
  };

  return (
    <BackDialog
      open
      busy={busy}
      dirty={sent === null && text.trim() !== (words?.initial.trim() ?? "")}
      onClose={onClose}
      fullScreen={mobile}
      fullWidth
      maxWidth="sm"
      aria-labelledby="help-title"
    >
      <DialogTitle id="help-title">{words?.title ?? "Få hjälp"}</DialogTitle>
      <DialogContent dividers={mobile} className={styles.detail}>
        {sent !== null ? (
          <p role="status">
            {words ? (
              words.sent(sent)
            ) : (
              <>
                Tack! Vi har fått din fråga (ärende {sent}). Genbanksansvarig
                svarar dig via mejl.
              </>
            )}
          </p>
        ) : (
          <>
            {intro}
            <label className={styles.label}>
              {words?.label ?? "Din fråga"}
              <textarea
                className={styles.field}
                style={{ width: "100%", boxSizing: "border-box" }}
                rows={words ? 8 : 5}
                maxLength={MAX_TEXT}
                readOnly={busy} // what is typed while it is sent would be lost with the answer
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setError(null);
                }}
              />
            </label>
            {error && (
              <p className={styles.errorText} role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions
        sx={{
          gap: 1,
          flexDirection: mobile ? "column-reverse" : "row",
          "& > *": mobile ? { width: "100%", ml: "0 !important" } : {},
        }}
      >
        {sent !== null ? (
          <button
            type="button"
            className={`sb-btn sb-btn-ghost ${styles.btn}`}
            onClick={onClose}
          >
            Stäng
          </button>
        ) : (
          <>
            <button
              type="button"
              className={`sb-btn sb-btn-ghost ${styles.btn}`}
              disabled={busy}
              onClick={onClose}
            >
              Avbryt
            </button>
            <button
              type="button"
              className={`sb-btn ${styles.btn}`}
              disabled={busy}
              onClick={submit}
            >
              Skicka
            </button>
          </>
        )}
      </DialogActions>
    </BackDialog>
  );
}

export function AskHelpDialog(props: Props) {
  return props.open ? <Body {...props} /> : null;
}
