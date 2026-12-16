"use client";

import React from "react";
import {
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { TyckTillLink } from "@/components/tyck-till/TyckTillDialog.client";
import type { ActionResult } from "../inkorg/actions";
import { serverReason } from "./reportError";
import styles from "./arsrapport.module.css";

const MAX_TEXT = 2000; // the queue's note (inbox.MAX_NOTE)

interface Props {
  open: boolean;
  link: boolean;
  send: (text: string) => Promise<ActionResult<{ id: number }>>;
  onClose: () => void;
}

// "Få hjälp" (#473, texts Jonas 2026-12-16): the member's question becomes a case in the genebank's queue, and the
// genebank's manager answers by mail.
function Body({ link, send, onClose }: Props) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down("sm"));
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<React.ReactNode>(null);
  const [sent, setSent] = React.useState<number | null>(null);

  const failed = (status?: number) => (
    <>
      Frågan kunde inte skickas på grund av ett fel hos oss. Det du skrev finns
      kvar. Försök igen om en stund, eller{" "}
      {link ? (
        "svara på mejlet med länken"
      ) : (
        <>
          rapportera felet via <TyckTillLink />
        </>
      )}{" "}
      (felkod {status ?? "ÅR-01"}).
    </>
  );

  const submit = async () => {
    if (busy) return;
    const question = text.trim();
    if (!question) return setError("Skriv din fråga.");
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
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      fullScreen={mobile}
      fullWidth
      maxWidth="sm"
      aria-labelledby="help-title"
    >
      <DialogTitle id="help-title">Få hjälp</DialogTitle>
      <DialogContent dividers={mobile} className={styles.detail}>
        {sent !== null ? (
          <p role="status">
            Tack! Vi har fått din fråga (ärende {sent}). Genbanksansvarig svarar
            dig via mejl.
          </p>
        ) : (
          <>
            <p>
              Har du en fråga om din rapport eller dina kaniner? Skriv den här.
              Genbanksansvarig läser den och svarar dig via mejl.
            </p>
            <label className={styles.label}>
              Din fråga
              <textarea
                className={styles.field}
                style={{ width: "100%", boxSizing: "border-box" }}
                rows={5}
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
    </Dialog>
  );
}

export function HelpDialog(props: Props) {
  return props.open ? <Body {...props} /> : null;
}
