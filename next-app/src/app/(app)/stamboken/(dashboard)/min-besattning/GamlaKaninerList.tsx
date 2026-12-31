"use client";

import { netFailed } from "@/lib/net-failed";
import React, { useState, useTransition } from "react";
import Link from "next/link";
import {
  Button,
  Checkbox,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  TextField,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import {
  NO_PROOF_REASONS,
  NO_PROOF_REASON_FROM_YEAR,
  type NoProofReason,
} from "@/lib/noProofReason";
import { yearOf } from "@/components/individual/ReportDeathDialog";
import { MONTHS } from "../arsrapport/lib";
import { MbSex } from "./min-besattning-ui";
import {
  settleOldRabbits,
  type OldChoice,
  type OldRabbit,
} from "./gamlaKaninerActions";
import styles from "./min-besattning.module.css";
import { BackDialog } from "@/components/BackDialog";

const thisYear = () => new Date().getFullYear();

const parseYear = (s: string) => yearOf(s, thisYear());

const plural = (n: number, one: string, many: string) =>
  n === 1 ? `1 kanin ${one}` : `${n} kaniner ${many}`;

/** The receipt for `n` rabbits saved by `choice`; for Lever, `onReport` of them are on the report's list. */
function receipt(
  choice: OldChoice["val"],
  n: number,
  onReport: number,
  year: number,
): string {
  if (choice === "lever") {
    const report =
      onReport === n
        ? ` ${n === 1 ? "Den" : "De"} kommer med i årsrapporten för ${year}.`
        : onReport === 0
          ? ` ${n === 1 ? "Den" : "De"} kommer inte med i årsrapporten för ${year}, som bara tar kaniner med intyg.`
          : ` ${onReport} av dem kommer med i årsrapporten för ${year}, som bara tar kaniner med intyg.`;
    return `${plural(n, "är sparad som levande", "är sparade som levande")}.${report}`;
  }
  if (choice === "dod")
    return `${plural(n, "är markerad som död", "är markerade som döda")}.`;
  return `${plural(n, "är såld utanför genbanken", "är sålda utanför genbanken")}.`;
}

function DeathDialog({
  n,
  onClose,
  onSave,
}: {
  n: number;
  onClose: () => void;
  onSave: (choice: OldChoice) => void;
}) {
  const { t } = useTranslation();
  const [year, setYear] = useState("");
  const [butchered, setButchered] = useState(false);
  const badYear = year.trim() !== "" && parseYear(year) === null;
  return (
    <BackDialog
      open
      dirty={year !== "" || butchered}
      onClose={onClose}
      fullWidth
      maxWidth="xs"
      aria-labelledby="gamla-dod-title"
    >
      <DialogTitle id="gamla-dod-title">Död, datum okänt</DialogTitle>
      <DialogContent>
        <p style={{ marginTop: 0 }}>
          {n === 1 ? "Kaninen" : `De ${n} kaninerna`} markeras som{" "}
          {n === 1 ? "död" : "döda"} utan datum. Det går att ångra på kaninens
          sida med {t("individual.death.undoAction")}.
        </p>
        <FormControlLabel
          control={
            <Checkbox
              checked={butchered}
              onChange={(e) => setButchered(e.target.checked)}
            />
          }
          label="Slaktad"
        />
        <TextField
          label="År, om du vet det"
          value={year}
          onChange={(e) => setYear(e.target.value)}
          inputMode="numeric"
          error={badYear}
          helperText={
            badYear ? `Skriv ett år, till exempel ${thisYear() - 5}.` : " "
          }
          size="small"
          fullWidth
          sx={{ mt: 2 }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="contained"
          disabled={badYear}
          onClick={() =>
            onSave({
              val: "dod",
              dod: { ar: parseYear(year), slaktad: butchered },
            })
          }
        >
          Spara
        </Button>
      </DialogActions>
    </BackDialog>
  );
}

function SaleDialog({
  n,
  onClose,
  onSave,
}: {
  n: number;
  onClose: () => void;
  onSave: (choice: OldChoice) => void;
}) {
  const { t } = useTranslation();
  const [year, setYear] = useState("");
  const [month, setMonth] = useState("");
  const [day, setDay] = useState("");
  const [reason, setReason] = useState<NoProofReason | "">("");
  const y = parseYear(year);
  const badYear = year.trim() !== "" && y === null;
  const d = day.trim() === "" ? null : Number(day);
  const badDay = d !== null && !(Number.isInteger(d) && d >= 1 && d <= 31);
  const needsReason = y !== null && y >= NO_PROOF_REASON_FROM_YEAR;
  const ready =
    y !== null && month !== "" && !badDay && (!needsReason || reason !== "");
  return (
    <BackDialog
      open
      dirty={[year, month, day, reason].some((v) => v !== "")}
      onClose={onClose}
      fullWidth
      maxWidth="xs"
      aria-labelledby="gamla-sald-title"
    >
      <DialogTitle id="gamla-sald-title">Såld utanför genbanken</DialogTitle>
      <DialogContent>
        <p style={{ marginTop: 0 }}>
          {n === 1 ? "Kaninen" : `De ${n} kaninerna`} flyttas ur din besättning.
          Ingenting sparas om köparen. Ange när försäljningen gjordes.
        </p>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <TextField
            label="År"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            inputMode="numeric"
            required
            error={badYear}
            helperText={badYear ? "Skriv ett år." : " "}
            size="small"
            sx={{ flex: "1 1 90px" }}
          />
          <TextField
            select
            label="Månad"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            required
            size="small"
            helperText=" "
            sx={{ flex: "2 1 140px" }}
            slotProps={{
              select: { native: true },
              inputLabel: { shrink: true },
            }}
          >
            <option value="">Välj</option>
            {MONTHS.map((name, i) => (
              <option key={name} value={i + 1}>
                {name}
              </option>
            ))}
          </TextField>
          <TextField
            label="Dag"
            value={day}
            onChange={(e) => setDay(e.target.value)}
            inputMode="numeric"
            error={badDay}
            helperText={badDay ? "Skriv en dag, 1–31." : "Om du vet den"}
            size="small"
            sx={{ flex: "1 1 120px" }}
          />
        </div>
        {needsReason && (
          <TextField
            select
            label={t("individual.sell.buyerNoProofReason")}
            value={reason}
            onChange={(e) => setReason(e.target.value as NoProofReason | "")}
            required
            fullWidth
            size="small"
            sx={{ mt: 1 }}
            slotProps={{
              select: { native: true },
              inputLabel: { shrink: true },
            }}
          >
            <option value="">
              {t("individual.sell.buyerNoProofReasonChoose")}
            </option>
            {NO_PROOF_REASONS.filter((r) => r !== "framgar_inte").map((r) => (
              <option key={r} value={r}>
                {t(`individual.sell.buyerReason_${r}`)}
              </option>
            ))}
          </TextField>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="contained"
          disabled={!ready}
          onClick={() =>
            onSave({
              val: "sald",
              sald: {
                ar: y!,
                manad: Number(month),
                dag: d,
                orsak: needsReason ? (reason as NoProofReason) : null,
              },
            })
          }
        >
          Spara
        </Button>
      </DialogActions>
    </BackDialog>
  );
}

/**
 * #420: the herd's rabbits that nobody has seen since the year before the report year and that the year's report
 * does not show. The member says what became of them, one or many at a time; a choice is saved at once.
 */
export function GamlaKaninerList({
  herdNumber,
  year,
  rabbits,
  onSaved,
}: {
  herdNumber: string;
  year: number;
  rabbits: OldRabbit[];
  onSaved: () => void;
}) {
  const env = useMode();
  // by id: a renumbering may give a chosen rabbit's number to another one on the next load
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [dialog, setDialog] = useState<"dod" | "sald" | null>(null);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [done, setDone] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const chosen = rabbits.filter((r) => selected.has(r.id));
  const all = rabbits.length > 0 && chosen.length === rabbits.length;
  const toggle = (id: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const save = (choice: OldChoice) =>
    start(async () => {
      setDialog(null);
      setDone(null);
      setFailure(null);
      const res = await settleOldRabbits(
        herdNumber,
        chosen.map((r) => ({ id: r.id, number: r.number })),
        choice,
        env,
      ).catch(netFailed);
      if (!res.success) {
        setFailure(res.error);
        return;
      }
      // the results come in the order sent
      const answered = chosen.map((r, i) => ({ id: r.id, ...res.results[i] }));
      const refused = answered.filter((r) => r.error);
      const saved = answered.filter((r) => !r.error);
      setErrors(Object.fromEntries(refused.map((r) => [r.id, r.error!])));
      setSelected(new Set(refused.map((r) => r.id)));
      if (saved.length > 0) {
        const onReport = saved.filter((r) => r.rapport).length;
        setDone(receipt(choice.val, saved.length, onReport, year));
      }
      if (refused.length > 0)
        setFailure(
          `${plural(refused.length, "kunde inte sparas", "kunde inte sparas")}. Skälet står vid kaninen.`,
        );
      if (saved.length > 0) onSaved();
    });

  return (
    <div>
      <p style={{ marginTop: 0, maxWidth: "65ch" }}>
        De här kaninerna står kvar i din besättning, men Stamboken har inte hört
        något om dem efter {year - 2}, och de finns inte med i årsrapporten för{" "}
        {year}. Vet du vad som hände med dem? Markera kaninerna och välj vad som
        gäller. Vet du inte, låt kaninen vara.
      </p>
      <p className="sb-meta" style={{ maxWidth: "65ch" }}>
        Är kaninen såld till en besättning i genbanken? Sälj den på kaninens
        sida.
      </p>

      {done && (
        <p role="status" className={styles["mb-old-done"]}>
          {done}
        </p>
      )}
      {failure && (
        <p role="alert" style={{ color: "var(--sb-danger)" }}>
          {failure}
        </p>
      )}

      {rabbits.length === 0 && (
        <p className={styles["mb-empty"]}>Inga kaniner att se över just nu.</p>
      )}
      {rabbits.length > 0 && (
        <label className={styles["mb-old-all"]}>
          <input
            type="checkbox"
            checked={all}
            onChange={() =>
              setSelected(all ? new Set() : new Set(rabbits.map((r) => r.id)))
            }
          />
          Markera alla ({rabbits.length})
        </label>
      )}

      {rabbits.length > 0 && (
        <ul
          className={`sb-card ${styles["mb-old-list"]}`}
          aria-label="Gamla kaniner att se över"
        >
          {rabbits.map((r) => (
            <li key={r.id} className={styles["mb-old-row"]}>
              <input
                type="checkbox"
                checked={selected.has(r.id)}
                onChange={() => toggle(r.id)}
                aria-label={`Välj ${r.number}`}
              />
              <div>
                <div className={styles["mb-row-id"]}>
                  <span className="sb-meta">{r.number}</span>
                  {r.name && (
                    <span className={styles["mb-row-name"]}>{r.name}</span>
                  )}
                </div>
                <div className={styles["mb-old-meta"]}>
                  <MbSex sex={r.sex} />
                  <span>född {r.birth_date ?? "okänt"}</span>
                  <span>senast i Stamboken {r.seen ?? "okänt"}</span>
                  {!r.certificate && <span>utan intyg</span>}
                </div>
                {errors[r.id] && (
                  <p role="alert" className={styles["mb-old-error"]}>
                    {errors[r.id]}
                  </p>
                )}
              </div>
              <Link
                className="sb-link sb-link-tap"
                href={`/stamboken/individ/${encodeURIComponent(r.number)}`}
              >
                Kaninens sida
              </Link>
            </li>
          ))}
        </ul>
      )}

      {chosen.length > 0 && (
        <div
          className={styles["mb-old-bar"]}
          role="group"
          aria-label="Vad hände med kaninerna?"
        >
          <span className="sb-meta">{chosen.length} valda</span>
          <button
            type="button"
            className="sb-btn sb-btn-sm"
            disabled={pending}
            onClick={() => setDialog("dod")}
          >
            Död, datum okänt
          </button>
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            disabled={pending}
            onClick={() => save({ val: "lever" })}
          >
            Lever
          </button>
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            disabled={pending}
            onClick={() => setDialog("sald")}
          >
            Såld utanför genbanken
          </button>
        </div>
      )}

      {dialog === "dod" && (
        <DeathDialog
          n={chosen.length}
          onClose={() => setDialog(null)}
          onSave={save}
        />
      )}
      {dialog === "sald" && (
        <SaleDialog
          n={chosen.length}
          onClose={() => setDialog(null)}
          onSave={save}
        />
      )}
    </div>
  );
}
