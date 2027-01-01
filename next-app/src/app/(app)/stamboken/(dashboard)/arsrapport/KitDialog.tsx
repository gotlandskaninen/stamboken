"use client";

import { useState } from "react";
import { DialogActions, DialogContent, DialogTitle } from "@mui/material";
import type { ActionResult } from "../inkorg/actions";
import {
  parseWeight,
  INDIVIDUAL_NUMBER_PATTERN,
  type KitCertificate,
  type PendingLitter,
} from "./lib";
import { PhotoField, type Photo, type Upload } from "./PurchaseDialog";
import { reportError } from "./reportError";
import {
  TranscriptionFields,
  withoutNumber,
  writtenReading,
  type CertificateCheck,
  type Reading,
} from "../inskick/ny/TranscriptionFields";
import { useLeaveWarning } from "./useLeaveWarning";
import type { ColorOption } from "../min-besattning/actions";
import styles from "./arsrapport.module.css";
import { BackDialog } from "@/components/BackDialog";

const WIDE = { width: "100%", boxSizing: "border-box" } as const;

export function KitDialog({
  herd,
  year,
  litter,
  colors,
  check,
  upload,
  send,
  onSent,
  onClose,
}: {
  herd: string;
  year: number;
  colors?: ColorOption[];
  check?: CertificateCheck;
  litter?: PendingLitter; // #756: what the transcription starts with
  upload: Upload;
  send: (
    body: KitCertificate,
  ) => Promise<ActionResult<{ vantande_kullar: PendingLitter[] }>>;
  onSent: (list: PendingLitter[]) => void;
  onClose: () => void;
}) {
  const [number, setNumber] = useState(herd + "-");
  const [photo, setPhoto] = useState<Photo>({ status: "tom" });
  const [answer, setAnswer] = useState<KitCertificate["answer"]>();
  const [weight, setWeight] = useState("");
  const [buyer, setBuyer] = useState("");
  const [soldOn, setSoldOn] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<React.ReactNode>(null);
  const [reading, setReading] = useState<Reading>();
  const [sent, setSent] = useState(false);
  // what is typed counts too, with or without a photo
  const unsent =
    !sent &&
    (photo.status !== "tom" ||
      number !== herd + "-" ||
      !!answer ||
      [weight, buyer, soldOn].some((v) => v.trim() !== ""));
  const [asking, setAsking] = useState(false);
  useLeaveWarning(unsent);
  // Never the parents: the member copies them off the paper, or a wrong one there is not seen (#786).
  const prefill: Reading = {
    genbanksnr: INDIVIDUAL_NUMBER_PATTERN.test(number.trim())
      ? number.trim().toUpperCase()
      : "",
    ...(litter && {
      fodelsedatum: litter.birth_date,
      fodda_i_kullen: String(litter.litter_size),
      levande_efter_6_veckor: String(litter.litter_size6w ?? ""),
    }),
  };
  const valid =
    INDIVIDUAL_NUMBER_PATTERN.test(number.trim()) &&
    answer &&
    photo.document_id;

  async function submit() {
    if (!valid || !answer || !photo.document_id || sending) return;
    setSending(true);
    setError(null);
    const written = writtenReading(reading, prefill);
    let result;
    try {
      result = await send({
        number: number.trim(),
        document_id: photo.document_id,
        ...(written ? { transcription: written } : {}),
        answer,
        // "2,8 kg" goes as "2.8"; anything unreadable goes as typed and the server says so
        weight:
          answer === "kvar"
            ? (parseWeight(weight).kg?.toString() ?? (weight.trim() || null))
            : null,
        buyer_herd: answer === "sald" ? buyer.trim() || null : null,
        ...(answer === "sald" && soldOn ? { sold_on: soldOn } : {}),
      });
    } catch {
      return setError("Det gick inte att nå servern. Försök igen.");
    } finally {
      setSending(false);
    }
    if (result.ok) {
      setSent(true);
      onSent(result.data.vantande_kullar);
    } else setError(reportError("Intyget", "skickas", result.problem));
  }

  return (
    <BackDialog
      open
      fullWidth
      maxWidth="xs"
      busy={sending}
      dirty={unsent}
      onAsk={() => setAsking(true)}
      onClose={onClose}
      aria-labelledby="kit-title"
    >
      <DialogTitle id="kit-title">Lämna en unges intyg</DialogTitle>
      <DialogContent className={styles.detail}>
        <label className={styles.label}>
          Ungens nummer
          <input
            className={styles.field}
            style={WIDE}
            value={number}
            onChange={(e) => {
              setNumber(e.target.value);
              setReading(withoutNumber);
            }}
            required
          />
        </label>
        <PhotoField
          label="Foto av intyget"
          purpose="inskick"
          upload={upload}
          disabled={sending}
          photo={photo}
          onChange={setPhoto}
        />
        {photo.status === "klar" && (
          <TranscriptionFields
            label="intyget"
            pdf={photo.file?.type === "application/pdf"}
            value={reading}
            prefill={prefill}
            colors={colors}
            check={check}
            disabled={sending}
            onChange={setReading}
          />
        )}
        <fieldset className={styles.choiceSet}>
          <legend>Den 31 december {year}</legend>
          <div className={styles.choices}>
            {(["kvar", "sald"] as const).map((val) => (
              <label key={val} className={styles.choice}>
                <input
                  type="radio"
                  name="kit-answer"
                  checked={answer === val}
                  onChange={() => setAnswer(val)}
                />
                <span>{val === "kvar" ? "Finns kvar" : "Såld"}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {answer === "kvar" && (
          <label className={styles.label}>
            Vikt i kilo (frivilligt)
            <input
              className={styles.field}
              style={WIDE}
              inputMode="decimal"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
            />
          </label>
        )}
        {answer === "sald" && (
          <>
            <label className={styles.label}>
              Köparens besättning (frivilligt)
              <input
                className={styles.field}
                style={WIDE}
                value={buyer}
                onChange={(e) => setBuyer(e.target.value)}
              />
            </label>
            <label className={styles.label}>
              Såld den (frivilligt)
              <input
                className={styles.field}
                style={WIDE}
                type="date"
                value={soldOn}
                onChange={(e) => setSoldOn(e.target.value)}
              />
            </label>
          </>
        )}
        {error && (
          <p role="alert" className={styles.errorText}>
            {error}
          </p>
        )}
      </DialogContent>
      <DialogActions>
        {asking ? (
          <>
            <p role="alertdialog" aria-label="Intyget är inte skickat">
              Intyget är inte skickat. Stäng ändå?
            </p>
            <button
              type="button"
              className="sb-btn sb-btn-secondary"
              onClick={() => setAsking(false)}
            >
              Fortsätt
            </button>
            <button type="button" className="sb-btn" onClick={onClose}>
              Stäng
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="sb-btn sb-btn-secondary"
              disabled={sending}
              onClick={onClose}
            >
              Avbryt
            </button>
            <button
              type="button"
              onClick={submit}
              className="sb-btn sb-btn-primary"
              disabled={!valid || sending}
            >
              Skicka intyget
            </button>
          </>
        )}
      </DialogActions>
    </BackDialog>
  );
}
