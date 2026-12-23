"use client";

// Fel kull and Hela kullen (#484 step 5), the steps CorrectNumberDialog shows for them: mother, father and birth
// date, then (Fel kull) the place in the litter found, then the preview with the reason. The server finds the
// litter, and every answer is the save run and rolled back.

import React, { useState } from "react";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  FormControlLabel,
  Radio,
  RadioGroup,
  TextField,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { IndividualAutocomplete } from "@/components/herd/IndividualAutocomplete";
import {
  LitterNumberUnlockDialog,
  type LitterNumberUnlockHandle,
} from "@/components/herd/LitterNumberUnlockDialog";
import { RenumberExplanation } from "@/components/herd/RenumberExplanation";
import type {
  CorrectionAnswer,
  CorrectionBody,
  CorrectionLitter,
  CorrectionPlace,
  CorrectionProblem,
  CorrectionResult,
  FamilyPlan,
} from "@/app/(app)/stamboken/(dashboard)/individ/[number]/correction-types";

export type FamilyKind = "litter" | "parents";

export interface FamilyReceipt {
  title: string;
  lines: string[];
  todo: string[];
  newNumber: string | null;
}

interface Args {
  /** The litter number's dialog on top, for Back */
  unlock: React.Ref<LitterNumberUnlockHandle>;
  rabbit: { id: number; number: string; name: string | null };
  genebankId: number | null;
  call: (body: CorrectionBody) => Promise<CorrectionResult>;
  message: (p: CorrectionProblem) => string;
  tileText: (p: CorrectionPlace) => string;
  onBack: () => void;
  /** Avbryt: the dialog's close, which asks first when something is filled in */
  onCancel: () => void;
  onSaved: (receipt: FamilyReceipt) => void;
}

const K = "individual.correction.family.";
const C = "individual.correction.";
type Phase = "form" | "tiles" | "review";

export function useFamilyCorrection({
  unlock,
  rabbit,
  genebankId,
  call,
  message,
  tileText,
  onBack,
  onCancel,
  onSaved,
}: Args) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<FamilyKind>("litter");
  const [phase, setPhase] = useState<Phase>("form");
  const [herd, setHerd] = useState<string | undefined>();
  const [mother, setMother] = useState<string | null>(null);
  const [father, setFather] = useState<string | null>(null);
  const [born, setBorn] = useState("");
  const [start, setStart] = useState<string>("");
  const [litterId, setLitterId] = useState<number | null>(null);
  const [size, setSize] = useState("");
  const [size6w, setSize6w] = useState("");
  const [answer, setAnswer] = useState<CorrectionAnswer | null>(null);
  const [problem, setProblem] = useState<CorrectionProblem | null>(null);
  const [pos, setPos] = useState<number | null>(null);
  const [plan, setPlan] = useState<FamilyPlan | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [changed, setChanged] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [numbering, setNumbering] = useState<CorrectionLitter | null>(null);

  /** From the litter the rabbit is in (null: none): its mother, father and date are where the form starts */
  const begin = (k: FamilyKind, litter: CorrectionLitter | null) => {
    const from = JSON.stringify([
      litter?.mother?.number ?? null,
      litter?.father?.number ?? null,
      litter?.birth_date ?? "",
    ]);
    setKind(k);
    setPhase("form");
    setHerd(litter?.herd);
    setMother(litter?.mother?.number ?? null);
    setFather(litter?.father?.number ?? null);
    setBorn(litter?.birth_date ?? "");
    setStart(from);
    setLitterId(null);
    setSize("");
    setSize6w("");
    setAnswer(null);
    setProblem(null);
    setPos(null);
    setPlan(null);
    setReason("");
    setReasonError(null);
    setChanged(null);
  };

  /** Another search or another litter: the answer and the counts given for the old one no longer hold */
  const research = () => {
    setAnswer(null);
    setLitterId(null);
    setSize("");
    setSize6w("");
  };
  const count = (v: string) => (/^\d+$/.test(v) ? Number(v) : undefined);
  const body = (extra: Partial<CorrectionBody> = {}): CorrectionBody => ({
    kind,
    mother,
    father,
    birth_date: born,
    ...(litterId != null ? { litter_id: litterId } : {}),
    ...(count(size) != null ? { litter_size: count(size) } : {}),
    ...(count(size6w) != null ? { litter_size6w: count(size6w) } : {}),
    confirm: false,
    ...extra,
  });
  const dirty =
    JSON.stringify([mother, father, born]) !== start ||
    reason.trim() !== "" ||
    pos !== null;

  const ask = async (extra: Partial<CorrectionBody> = {}) => {
    setBusy(true);
    setProblem(null);
    setChanged(null);
    const r = await call(body(extra));
    setBusy(false);
    if (
      !r.success &&
      r.problem.title === "changed" &&
      r.problem.answer?.places
    ) {
      // another kit of the kullista at the chosen place: the places as they are now, chosen again
      setAnswer(r.problem.answer);
      setPos(r.problem.answer.suggested ?? null);
      setChanged(r.problem.detail);
      return null;
    }
    if (!r.success) {
      setProblem(r.problem);
      return null;
    }
    return r.data;
  };
  /** The kullista row the chosen place showed: another kit there since is a 409 */
  const rowAt = (p: number | null) =>
    answer?.places?.find((x) => x.position === p)?.row;

  // Hitta kullen (Fel kull) or Fortsätt (Hela kullen)
  const find = async () => {
    const a = await ask();
    if (!a) return;
    setAnswer(a);
    if (kind === "parents") {
      setPlan(a.plan ?? null);
      setPhase("review");
    } else if (a.places) {
      setPos(a.suggested ?? null);
      setPhase("tiles");
    }
  };

  const toReview = async () => {
    if (pos === null) return;
    const a = await ask({ position: pos, row: rowAt(pos) });
    if (!a?.plan) return;
    setAnswer(a);
    setPlan(a.plan as FamilyPlan);
    setPhase("review");
  };

  const save = async () => {
    if (!plan) return;
    if (plan.needs_reason && !reason.trim()) {
      setReasonError(t(`${C}reasonMissing`));
      return;
    }
    setReasonError(null);
    setBusy(true);
    setProblem(null);
    const r = await call(
      body({
        ...(kind === "litter" && pos != null
          ? { position: pos, row: rowAt(pos) }
          : {}),
        reason: reason.trim() || undefined,
        confirm: true,
        expected: plan.expected,
      }),
    );
    setBusy(false);
    if (r.success) {
      onSaved(receipt(r.data));
      return;
    }
    const p = r.problem;
    if (p.title === "changed" && p.answer?.plan) {
      // someone else changed it: nothing was saved, the plan as it is now
      setAnswer(p.answer);
      setPlan(p.answer.plan as FamilyPlan);
      setChanged(p.detail);
    } else if (p.title === "changed" && p.answer?.places) {
      // the place chosen cannot be had any more: the places as they are now
      setAnswer(p.answer);
      setPos(p.answer.suggested ?? null);
      setPlan(null);
      setChanged(p.detail);
      setPhase("tiles");
    } else if (p.title === "changed" && p.answer?.missing) {
      // the litter changed so that the 6-week count written no longer fits: a new one, then Hitta kullen again
      setAnswer(p.answer);
      setSize6w("");
      setPlan(null);
      setChanged(p.detail);
      setPhase("form");
    } else if (p.field === "reason") setReasonError(p.detail);
    else setProblem(p);
  };

  const receipt = (a: CorrectionAnswer): FamilyReceipt => {
    const done = (a.plan ?? plan) as FamilyPlan;
    if (kind === "litter" && done.rabbit) {
      return {
        title: t(`${K}movedTitle`, {
          name: done.rabbit.name || done.rabbit.new_number,
          litter: a.target?.litter_number,
        }),
        lines: [
          t(`${C}becomes`, {
            from: done.rabbit.number,
            to: done.rabbit.new_number,
          }),
        ],
        todo: done.todo,
        newNumber: done.rabbit.new_number,
      };
    }
    const kits = done.kits ?? [];
    const mine = kits.find((k) => k.id === rabbit.id);
    return {
      title: t(`${K}wholeTitle`, { litter: done.litter_number }),
      lines: [
        t(`${K}appliesTo`, { count: kits.length }),
        ...kits
          .filter((k) => k.number !== k.new_number)
          .map((k) => t(`${C}becomes`, { from: k.number, to: k.new_number })),
      ],
      todo: done.todo,
      newNumber:
        mine && mine.number !== mine.new_number ? mine.new_number : null,
    };
  };

  // --- what each phase shows
  const err = problem && (
    <ProblemView
      problem={problem}
      herd={herd}
      born={born}
      mother={mother}
      father={father}
      size={count(size) ?? null}
      rabbitId={rabbit.id}
      message={message}
      onUseDate={(d) => {
        setBorn(d);
        research();
        setProblem(null);
      }}
      onNumber={(l) => setNumbering(l)}
    />
  );
  const changedNote = changed && (
    <Alert severity="warning">
      {t(`${C}changedTitle`)} {changed}
    </Alert>
  );
  const text = (label: string, onClick: () => void) => (
    <Button variant="text" onClick={onClick} disabled={busy}>
      {label}
    </Button>
  );
  const green = (label: string, onClick: () => void, disabled = false) => (
    <Button variant="contained" onClick={onClick} disabled={disabled || busy}>
      {label}
    </Button>
  );
  const target = answer?.target;
  const person = (n: string | null) => n ?? t(`${K}unknown`);

  let title = t(`${C}kind.${kind}.title`);
  let content: React.ReactNode = null;
  let foot: React.ReactNode = null;

  if (phase === "form") {
    const choose = answer?.how === "choose" ? (answer.litters ?? []) : [];
    const missing = answer?.missing ?? [];
    const creating = answer?.how === "new" || answer?.how === "mating";
    content = (
      <Box sx={{ display: "grid", gap: 2 }}>
        <Typography variant="body2" color="text.secondary">
          {t(`${C}stepOf`, { n: 2 })}
        </Typography>
        <Typography>
          {t(kind === "litter" ? `${K}litterIntro` : `${K}parentsIntro`)}
        </Typography>
        <IndividualAutocomplete
          label={t(`${K}mother`)}
          sex="female"
          genebankId={genebankId}
          herdId={herd}
          includeHistorical={false}
          value={mother}
          onChange={(v) => {
            setMother(v?.number ?? null);
            research();
          }}
          helperText={t(`${K}parentHint`)}
        />
        <IndividualAutocomplete
          label={t(`${K}father`)}
          sex="male"
          genebankId={genebankId}
          herdId={herd}
          includeHistorical={false}
          value={father}
          onChange={(v) => {
            setFather(v?.number ?? null);
            research();
          }}
          helperText={t(`${K}parentHint`)}
        />
        <TextField
          label={t(`${K}born`)}
          type="date"
          value={born}
          onChange={(e) => {
            setBorn(e.target.value);
            research();
          }}
          slotProps={{ inputLabel: { shrink: true } }}
          sx={{ maxWidth: 220 }}
        />
        {choose.length > 0 && (
          <Box component="fieldset" sx={{ border: 0, p: 0, m: 0 }}>
            <Typography component="legend" variant="subtitle2">
              {t(`${K}chooseLegend`)}
            </Typography>
            <RadioGroup
              value={litterId == null ? "" : String(litterId)}
              onChange={(e) => {
                setLitterId(Number(e.target.value));
                setSize("");
                setSize6w("");
              }}
            >
              {choose.map((l) => (
                <FormControlLabel
                  key={l.id}
                  value={String(l.id)}
                  control={<Radio size="small" />}
                  label={t(`${K}chooseOption`, {
                    litter: l.litter_number ?? "–",
                    date: l.birth_date,
                    mother: person(l.mother?.number ?? null),
                    father: person(l.father?.number ?? null),
                    count: l.kits,
                  })}
                />
              ))}
            </RadioGroup>
          </Box>
        )}
        {missing.length > 0 && (
          <Alert severity="info">
            {creating && answer?.how === "mating"
              ? t(`${K}matingNote`, { date: target?.mating_date })
              : creating
                ? t(`${K}newNote`, { year: born.slice(0, 4) })
                : t(`${K}existingNote`, {
                    litter: target?.litter_number,
                    date: target?.birth_date,
                    born: target?.litter_size ?? "?",
                    count: target?.kits ?? 0,
                  })}
          </Alert>
        )}
        {changedNote}
        {missing.includes("litter_size") && (
          <TextField
            label={t(`${K}size`)}
            value={size}
            onChange={(e) => setSize(e.target.value.trim())}
            slotProps={{ htmlInput: { inputMode: "numeric" } }}
            sx={{ maxWidth: 220 }}
          />
        )}
        {(missing.includes("litter_size") ||
          missing.includes("litter_size6w")) && (
          <TextField
            label={t(
              missing.includes("litter_size6w")
                ? `${K}size6w`
                : `${K}size6wOptional`,
            )}
            value={size6w}
            onChange={(e) => setSize6w(e.target.value.trim())}
            slotProps={{ htmlInput: { inputMode: "numeric" } }}
            sx={{ maxWidth: 220 }}
          />
        )}
        {err}
        {numbering && (
          <LitterNumberUnlockDialog
            ref={unlock}
            breedingId={numbering.id}
            prefix={`${numbering.herd}-${String(numbering.year).slice(2)}`}
            position={null}
            tillbaka={`individ:${rabbit.id}`}
            then={t(`${K}thenCorrect`)}
            onClose={() => setNumbering(null)}
            onChanged={() => {
              setNumbering(null);
              find();
            }}
          />
        )}
      </Box>
    );
    foot = (
      <>
        {text(t(`${C}back`), onBack)}
        {green(
          t(kind === "litter" ? `${K}find` : `${C}next`),
          find,
          !born || (choose.length > 0 && litterId == null),
        )}
      </>
    );
  } else if (phase === "tiles") {
    title = t(`${K}placeTitle`, { litter: target?.litter_number });
    const places = answer?.places ?? [];
    const chosen = places.find((p) => p.position === pos);
    content = (
      <Box sx={{ display: "grid", gap: 2 }}>
        <Typography variant="body2" color="text.secondary">
          {t(`${C}stepOf`, { n: 2 })}
        </Typography>
        <Alert severity="info">
          {answer?.how === "existing"
            ? t(`${K}existingNote`, {
                litter: target?.litter_number,
                date: target?.birth_date,
                born: target?.litter_size ?? "?",
                count: target?.kits ?? 0,
              })
            : answer?.how === "mating"
              ? t(`${K}matingBecomes`, {
                  date: target?.mating_date,
                  litter: target?.litter_number,
                })
              : t(`${K}newBecomes`, {
                  litter: target?.litter_number,
                  year: born.slice(0, 4),
                })}
        </Alert>
        {changedNote}
        {err}
        {(answer?.notes ?? []).map((n) => (
          <Alert key={n} severity="info">
            {n}
          </Alert>
        ))}
        <Box component="fieldset" sx={{ border: 0, p: 0, m: 0 }}>
          <Typography component="legend" variant="subtitle2" sx={{ mb: 1 }}>
            {t(`${C}tilesLegend`)}
          </Typography>
          <RadioGroup
            value={pos === null ? "" : String(pos)}
            onChange={(e) => setPos(Number(e.target.value))}
            sx={{
              display: "grid",
              gridTemplateColumns: {
                xs: "repeat(2, 1fr)",
                sm: "repeat(3, 1fr)",
              },
              gap: 1,
            }}
          >
            {places.map((p) => (
              <FormControlLabel
                key={p.position}
                value={String(p.position)}
                disabled={!p.choosable}
                control={<Radio size="small" />}
                sx={{
                  m: 0,
                  pr: 1,
                  border: "1px solid",
                  borderColor:
                    pos === p.position ? "var(--sb-skog)" : "var(--sb-paper-3)",
                  borderRadius: 1,
                  overflowWrap: "anywhere",
                }}
                label={
                  <>
                    <b>{p.position}</b>{" "}
                    <Typography component="span" variant="body2">
                      {p.kind === "row" && p.choosable
                        ? t(`${K}openRow`)
                        : tileText(p)}
                    </Typography>
                  </>
                }
              />
            ))}
          </RadioGroup>
        </Box>
        {chosen && (
          <Typography>
            {t(`${C}newNumber`, { number: chosen.number })}
          </Typography>
        )}
      </Box>
    );
    foot = (
      <>
        {text(t(`${C}back`), () => {
          setPhase("form");
          setProblem(null);
        })}
        {green(t(`${C}next`), toReview, pos === null || !chosen?.choosable)}
      </>
    );
  } else if (phase === "review" && plan) {
    title = t(`${C}reviewTitle`);
    const family = answer?.family;
    const kits = plan.kits ?? [];
    const renamed = kits.filter((k) => k.number !== k.new_number);
    const litterNumber =
      kind === "litter" ? target?.litter_number : plan.litter_number;
    content = (
      <Box sx={{ display: "grid", gap: 2 }}>
        <Typography variant="body2" color="text.secondary">
          {t(`${C}stepOf`, { n: 3 })}
        </Typography>
        {changedNote}
        {err}
        <Box>
          <Typography variant="subtitle2" component="h3">
            {t(`${C}preview`)}
          </Typography>
          <Box
            component="dl"
            sx={{
              display: "grid",
              gridTemplateColumns: "auto 1fr",
              columnGap: 2,
              m: 0,
              "& dd": { m: 0 },
            }}
          >
            <dt>{t(`${K}rowLitter`)}</dt>
            <dd>{litterNumber ?? "–"}</dd>
            <dt>{t(`${K}born`)}</dt>
            <dd>{family?.birth_date}</dd>
            <dt>{t(`${K}mother`)}</dt>
            <dd>{person(family?.mother?.number ?? null)}</dd>
            <dt>{t(`${K}father`)}</dt>
            <dd>{person(family?.father?.number ?? null)}</dd>
            {plan.counts?.litter_size != null && (
              <>
                <dt>{t(`${K}size`)}</dt>
                <dd>{plan.counts.litter_size}</dd>
              </>
            )}
            {plan.counts?.litter_size6w != null && (
              <>
                <dt>{t(`${K}size6w`)}</dt>
                <dd>{plan.counts.litter_size6w}</dd>
              </>
            )}
          </Box>
          {plan.rabbit && (
            <Typography sx={{ mt: 1 }}>
              {t(`${C}becomes`, {
                from: plan.rabbit.number,
                to: plan.rabbit.new_number,
              })}
            </Typography>
          )}
          {kind === "parents" && (
            <Typography sx={{ mt: 1 }}>
              {t(`${K}appliesTo`, { count: kits.length })}{" "}
              {renamed.length === 0 && t(`${K}numbersKept`)}
            </Typography>
          )}
          {renamed.length > 0 && (
            <ul>
              {renamed.map((k) => (
                <li key={k.id}>
                  {t(`${C}becomes`, { from: k.number, to: k.new_number })}
                </li>
              ))}
            </ul>
          )}
        </Box>
        {(plan.warnings ?? []).length > 0 && (
          <Alert severity="warning">
            <AlertTitle>{t(`${K}warningsTitle`)}</AlertTitle>
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              {plan.warnings!.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </Alert>
        )}
        {plan.todo.length > 0 && (
          <Box>
            <Typography variant="subtitle2" component="h3">
              {t(`${C}todoHeading`)}
            </Typography>
            <ul>
              {plan.todo.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </Box>
        )}
        <TextField
          label={t(plan.needs_reason ? `${C}reason` : `${C}reasonOptional`)}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          multiline
          minRows={2}
          required={plan.needs_reason}
          error={!!reasonError}
          helperText={reasonError ?? t(`${C}reasonHint`)}
        />
      </Box>
    );
    foot = (
      <>
        {text(t(`${C}cancel`), onCancel)}
        {text(t(`${C}back`), () => {
          setPhase(kind === "litter" ? "tiles" : "form");
          setPlan(null);
          setChanged(null);
          setProblem(null);
        })}
        {green(
          kind === "litter"
            ? t(`${K}moveSave`, { litter: litterNumber })
            : t(`${K}wholeSave`),
          save,
        )}
      </>
    );
  }

  return { begin, title, content, foot, dirty, busy };
}

/** What the server refused, with the way on where there is one: another date, a number, or Numrera om. */
function ProblemView({
  problem,
  herd,
  born,
  mother,
  father,
  size,
  rabbitId,
  message,
  onUseDate,
  onNumber,
}: {
  problem: CorrectionProblem;
  herd: string | undefined;
  born: string;
  mother: string | null;
  father: string | null;
  size: number | null;
  rabbitId: number;
  message: (p: CorrectionProblem) => string;
  onUseDate: (d: string) => void;
  onNumber: (l: CorrectionLitter) => void;
}) {
  const { t } = useTranslation();
  if (problem.title === "renumber_needed" && problem.explanation) {
    const link = problem.explanation.link;
    return (
      <RenumberExplanation
        initial={problem.explanation}
        litter={{
          herd: herd ?? link.herd,
          birthDate: born,
          breedingId: "include" in link ? link.include : undefined,
          mother,
          father,
          litterSize: size,
        }}
        tillbaka={`individ:${rabbitId}`}
        then={t(`${K}thenCorrect`)}
      />
    );
  }
  if (problem.title === "near_litter" && problem.use_date) {
    const date = problem.use_date;
    return (
      <Alert
        severity="warning"
        action={
          <Button
            size="small"
            variant="outlined"
            onClick={() => onUseDate(date)}
          >
            {t(`${K}useDate`, { date })}
          </Button>
        }
      >
        {problem.detail}
      </Alert>
    );
  }
  if (problem.title === "no_litter_number" && problem.litter) {
    const litter = problem.litter;
    return (
      <Alert
        severity="info"
        action={
          <Button
            size="small"
            variant="outlined"
            onClick={() => onNumber(litter)}
          >
            {t(`${C}giveNumber`)}
          </Button>
        }
      >
        {problem.detail}
      </Alert>
    );
  }
  return (
    <Alert severity="error" role="alert">
      {problem.errors && problem.errors.length > 1 ? (
        <ul style={{ margin: 0, paddingLeft: 20 }}>
          {problem.errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : (
        message(problem)
      )}
    </Alert>
  );
}
