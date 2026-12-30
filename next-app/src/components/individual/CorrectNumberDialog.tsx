"use client";

// "Rätta nummer, kull eller föräldrar" (#484 steps 4 and 5, variant A "Fråga först"): ask what is wrong, pick the
// place (or the litter, FamilyCorrection), check the preview the server computed by running the save and rolling it
// back, then save.

import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  List,
  ListItemButton,
  ListItemText,
  Radio,
  RadioGroup,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import { numberForm } from "@/components/herd/NumberConflictDialog";
import {
  LitterNumberUnlockDialog,
  type LitterNumberUnlockHandle,
} from "@/components/herd/LitterNumberUnlockDialog";
import { useFamilyCorrection } from "@/components/individual/FamilyCorrection";
import { correctIndividualNumber } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions";
import type {
  CorrectionAnswer,
  CorrectionBody,
  CorrectionLitter,
  CorrectionPlace,
  CorrectionPlan,
  CorrectionProblem,
  CorrectionResult,
} from "@/app/(app)/stamboken/(dashboard)/individ/[number]/correction-types";

type Step =
  | "kind"
  | "tiles"
  | "review"
  | "receipt"
  | "tattoo"
  | "order"
  | "family";
type Kind = "place" | "follow" | "tattoo" | "order" | "litter" | "parents";

interface Receipt {
  title: string;
  lines: string[];
  todo: string[];
  /** Where to go on Klar: the address of the new number; null = stay and refresh */
  newNumber: string | null;
}

export interface CorrectNumberHandle {
  /** The browser's Back: as Escape, and true when the dialog stays open */
  back: () => boolean;
}

interface Props {
  /** `newNumber`: the page is on its way to it */
  onClose: (newNumber?: string) => void;
  ref?: React.Ref<CorrectNumberHandle>;
  rabbit: { id: number; number: string; name: string | null };
  /** For the mother and father pickers of Fel kull and Hela kullen */
  genebankId?: number | null;
}

const K = "individual.correction.";

export function CorrectNumberDialog({
  onClose,
  rabbit,
  genebankId = null,
  ref,
}: Props) {
  const { t } = useTranslation();
  const router = useRouter();
  const env = useMode();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));

  const [step, setStep] = useState<Step>("kind");
  const [kind, setKind] = useState<Kind>("place");
  const [answer, setAnswer] = useState<CorrectionAnswer | null>(null);
  const [offLitter, setOffLitter] = useState(false);
  const [probing, setProbing] = useState(true);
  const [probeError, setProbeError] = useState<string | null>(null);
  // A litter without a number (§4 punkt 5): never numbered here, the renumber is explained
  const [unnumbered, setUnnumbered] = useState<CorrectionLitter | null>(null);
  const [numbering, setNumbering] = useState(false);
  // a new probe once the litter has its number
  const [probeRound, setProbeRound] = useState(0);
  const [pos, setPos] = useState<number | null>(null);
  const [plan, setPlan] = useState<CorrectionPlan | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [ear, setEar] = useState("");
  const [earNote, setEarNote] = useState<string | null>(null);
  const [earExpected, setEarExpected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [quit, setQuit] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);

  // a call that never arrives is an answer too: `busy` is cleared and the dialog can be closed (#689)
  const call = (body: CorrectionBody) =>
    correctIndividualNumber(rabbit.id, body, env).catch(
      (): CorrectionResult => ({
        success: false,
        problem: {
          status: 502,
          title: "unreachable",
          detail: "Det gick inte att nå servern. Försök igen.",
        },
      }),
    );
  const message = (p: CorrectionProblem) =>
    p.title === "unexpected_error" ? t(`${K}unexpected`) : p.detail;

  // The probe: what the rabbit's litter looks like, and which of the two number errors it has
  useEffect(() => {
    let live = true;
    (async () => {
      let r = await call({ kind: "place", confirm: false });
      let off = false;
      if (!r.success && r.problem.title === "number_off_litter") {
        off = true;
        r = await call({ kind: "follow", confirm: false });
      }
      if (!live) return;
      setOffLitter(off);
      if (r.success) setAnswer(r.data);
      else {
        setProbeError(message(r.problem));
        if (r.problem.title === "no_litter_number")
          setUnnumbered(r.problem.litter ?? null);
      }
      setProbing(false);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probeRound]);

  // The tattoo note, as the server will write it
  useEffect(() => {
    if (step !== "tattoo" || !ear.trim()) return;
    let live = true;
    const h = setTimeout(async () => {
      const r = await call({ kind: "tattoo", ear: ear.trim(), confirm: false });
      if (!live) return;
      setEarNote(r.success ? (r.data.note ?? null) : null);
      setEarExpected(r.success ? (r.data.expected ?? null) : null);
      setChanged(null);
      setError(r.success ? null : message(r.problem));
    }, 300);
    return () => {
      live = false;
      clearTimeout(h);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ear, step]);

  const litter = answer?.litter;
  const me = rabbit.name || rabbit.number;
  const places = answer?.places ?? [];
  const chosen = places.find((p) => p.position === pos);
  const numberLitter = rabbit.number.match(/^.+-\d\d(\d+)\d$/)?.[1] ?? "?";

  // Numrera om for the litter's year, and back to this rabbit by the number it has then
  const orderHref = (l: CorrectionLitter) =>
    `/stamboken/min-besattning?herd=${encodeURIComponent(l.herd)}&tab=breeding&numrera_om=${l.year}&tillbaka=individ:${rabbit.id}`;

  const toReview = async () => {
    if (pos === null || kind === "tattoo" || kind === "order") return;
    setBusy(true);
    setError(null);
    const r = await call({ kind, position: pos, confirm: false });
    setBusy(false);
    if (r.success && r.data.plan) {
      setPlan(r.data.plan);
      setStep("review");
    } else if (!r.success) setError(message(r.problem));
  };

  const save = async () => {
    if (!plan || kind === "tattoo" || kind === "order") return;
    if (plan.needs_reason && !reason.trim()) {
      setReasonError(t(`${K}reasonMissing`));
      return;
    }
    setBusy(true);
    setError(null);
    setReasonError(null);
    const r = await call({
      kind,
      position: plan.place.position,
      reason: reason.trim() || undefined,
      confirm: true,
      expected: plan.expected,
    });
    setBusy(false);
    if (r.success) {
      const lines = [
        t(`${K}becomes`, {
          from: plan.rabbit.number,
          to: plan.rabbit.new_number,
        }),
        ...(plan.sibling
          ? [
              `${plan.sibling.name || plan.sibling.number}: ${t(`${K}becomes`, {
                from: plan.sibling.number,
                to: plan.sibling.new_number,
              })}`,
            ]
          : []),
      ];
      setReceipt({
        title: t(`${K}receipt.title`, {
          name: plan.rabbit.name || plan.rabbit.new_number,
          number: plan.rabbit.new_number,
        }),
        lines,
        todo: plan.todo,
        newNumber: plan.rabbit.new_number,
      });
      setStep("receipt");
      return;
    }
    const p = r.problem;
    if (p.title === "changed" && p.answer) {
      // someone else changed it: nothing was saved, show the plan as it is now
      setAnswer(p.answer);
      setChanged(p.detail);
      if (p.answer.plan) setPlan(p.answer.plan);
      else {
        setPlan(null);
        setStep("tiles");
      }
    } else if (p.field === "reason") setReasonError(p.detail);
    else setError(message(p));
  };

  const saveTattoo = async () => {
    if (!ear.trim()) {
      setReasonError(t(`${K}tattoo.missing`));
      return;
    }
    setBusy(true);
    setError(null);
    const r = await call({
      kind: "tattoo",
      ear: ear.trim(),
      confirm: true,
      expected: earExpected ?? undefined,
    });
    setBusy(false);
    if (r.success) {
      setReceipt({
        title: t(`${K}tattoo.savedTitle`),
        lines: r.data.note ? [r.data.note] : [],
        todo: [],
        newNumber: null,
      });
      setStep("receipt");
    } else if (r.problem.title === "changed" && r.problem.answer) {
      // the number or the notes changed since the preview: nothing is saved, the line as it would be now
      setEarNote(r.problem.answer.note ?? null);
      setEarExpected(r.problem.answer.expected ?? null);
      setChanged(r.problem.detail);
    } else setError(message(r.problem));
  };

  const finish = () => {
    // replace: the dialog's own history entry becomes the page with the new number (BackStep)
    if (receipt?.newNumber)
      router.replace(
        `/stamboken/individ/${encodeURIComponent(receipt.newNumber)}`,
      );
    else router.refresh();
    onClose(receipt?.newNumber ?? undefined);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText((receipt?.todo ?? []).join("\n"));
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };

  const tileText = (p: CorrectionPlace) => {
    switch (p.kind) {
      case "own":
        return t(`${K}tile.own`);
      case "sibling": {
        const name = p.sibling?.name || p.sibling?.number || p.number;
        return t(`${K}tile.${kind === "place" ? "swap" : "sibling"}`, { name });
      }
      case "row":
        return t(`${K}tile.row`);
      case "former":
        return p.former?.own
          ? t(`${K}tile.formerOwn`)
          : t(`${K}tile.former`, {
              name: p.former?.name || p.former?.number || t(`${K}otherRabbit`),
            });
      default:
        return t(`${K}tile.${p.kind}`);
    }
  };

  const tileNote = () => {
    if (!chosen) return null;
    if (chosen.kind === "sibling" && kind === "place")
      return t(`${K}swapNote`, {
        a: me,
        b: chosen.sibling?.name || chosen.sibling?.number,
      });
    if (chosen.kind === "former" && chosen.former && !chosen.former.own)
      return t(
        `${K}${chosen.former.number ? "formerNote" : "formerNoteOther"}`,
        {
          name: chosen.former.name || chosen.former.number,
          number: chosen.number,
          until: chosen.former.until,
          me,
        },
      );
    return null;
  };

  const unlock = useRef<LitterNumberUnlockHandle>(null);
  const family = useFamilyCorrection({
    unlock,
    rabbit,
    genebankId,
    call,
    message,
    tileText,
    onBack: () => setStep("kind"),
    onCancel: () => requestClose(),
    onSaved: (r) => {
      setReceipt(r);
      setStep("receipt");
    },
  });

  const dirty = () =>
    pos !== null ||
    reason.trim() !== "" ||
    ear.trim() !== "" ||
    (step === "family" && family.dirty);
  function requestClose() {
    if (busy || family.busy) return;
    if (step === "receipt") finish();
    else if (dirty()) setQuit(true);
    else onClose();
  }

  useImperativeHandle(ref, () => ({
    back: () => {
      if (busy || family.busy) return true;
      if (unlock.current) {
        unlock.current.back();
        return true;
      }
      if (quit) {
        setQuit(false);
        return true;
      }
      requestClose();
      return step !== "receipt" && dirty();
    },
  }));

  const pick = (k: Kind) => {
    setKind(k);
    setError(null);
    setChanged(null);
    if (k === "litter" || k === "parents") {
      family.begin(k, litter ?? unnumbered);
      setStep("family");
    } else if (k === "place" || k === "follow") {
      setPos(k === "follow" ? (answer?.suggested ?? null) : null);
      setStep("tiles");
    } else setStep(k);
  };

  // --- what each step shows
  const sub = litter
    ? t(`${K}subtitle`, {
        name: rabbit.name || "",
        number: rabbit.number,
        litter: litter.litter_number,
        date: litter.birth_date,
      })
    : [rabbit.name, rabbit.number].filter(Boolean).join(", ");
  let title = t(`${K}title`);
  let body: React.ReactNode = null;
  let foot: React.ReactNode = null;
  const text = (label: string, onClick: () => void, disabled = false) => (
    <Button variant="text" onClick={onClick} disabled={disabled}>
      {label}
    </Button>
  );
  const green = (label: string, onClick: () => void, disabled = false) => (
    <Button variant="contained" onClick={onClick} disabled={disabled || busy}>
      {label}
    </Button>
  );
  const err = error && (
    <Alert severity="error" role="alert">
      {error}
    </Alert>
  );

  // the sketch's order: the number, the litter, the whole litter, the litter number, the ear
  const kinds: Kind[] = [
    offLitter ? "follow" : "place",
    "litter",
    ...(litter || unnumbered ? (["parents"] as const) : []),
    ...(litter ? (["order"] as const) : []),
    "tattoo",
  ];
  const hint = (k: Kind) =>
    t(`${K}kind.${k}.hint`, { litter: litter?.litter_number, numberLitter });

  if (quit) {
    body = (
      <Typography id="correction-quit">{t(`${K}quit.message`)}</Typography>
    );
    foot = (
      <>
        {text(t(`${K}quit.leave`), () => onClose())}
        <Button variant="contained" onClick={() => setQuit(false)}>
          {t(`${K}quit.stay`)}
        </Button>
      </>
    );
  } else if (step === "receipt" && receipt) {
    title = receipt.title;
    body = (
      <Box sx={{ display: "grid", gap: 2 }}>
        <Box>
          {receipt.lines.map((l) => (
            <Typography key={l}>{l}</Typography>
          ))}
        </Box>
        {receipt.todo.length > 0 && (
          <Box>
            <Typography variant="subtitle2" component="h3">
              {t(`${K}receipt.todoHeading`)}
            </Typography>
            <ul>
              {receipt.todo.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </Box>
        )}
        {receipt.newNumber && (
          // only a number can be chosen back: the tattoo note changes no number
          <Typography variant="body2" color="text.secondary">
            {t(`${K}receipt.redo`)}
          </Typography>
        )}
        <Typography variant="body2" role="status">
          {copied &&
            t(`${K}receipt.${copied === "yes" ? "copied" : "copyFailed"}`)}
        </Typography>
      </Box>
    );
    foot = (
      <>
        {receipt.todo.length > 0 && (
          <Button variant="outlined" onClick={copy}>
            {t(`${K}receipt.copy`)}
          </Button>
        )}
        {green(t(`${K}done`), finish)}
      </>
    );
  } else if (step === "kind") {
    body = (
      <Box sx={{ display: "grid", gap: 1 }}>
        <Typography variant="body2" color="text.secondary">
          {t(`${K}stepOf`, { n: 1 })}
        </Typography>
        <Typography variant="h6" component="h2">
          {t(`${K}whatIsWrong`)}
        </Typography>
        {probing && <Typography>…</Typography>}
        {unnumbered ? (
          // §4 punkt 5: the litter gets its own number first (#490's dialog); Numrera om skips a litter
          // without a number that has rabbits
          <Alert
            severity="info"
            action={
              <Button
                variant="contained"
                size="small"
                onClick={() => setNumbering(true)}
              >
                {t(`${K}giveNumber`)}
              </Button>
            }
          >
            {probeError}
          </Alert>
        ) : (
          probeError && <Alert severity="error">{probeError}</Alert>
        )}
        {numbering && unnumbered && (
          <LitterNumberUnlockDialog
            ref={unlock}
            breedingId={unnumbered.id}
            prefix={`${unnumbered.herd}-${String(unnumbered.year).slice(2)}`}
            position={null}
            tillbaka={`individ:${rabbit.id}`}
            then={t(`${K}family.thenCorrect`)}
            onClose={() => setNumbering(false)}
            onChanged={() => {
              setNumbering(false);
              setUnnumbered(null);
              setProbeError(null);
              setProbing(true);
              setProbeRound((n) => n + 1);
            }}
          />
        )}
        {!probing && (
          <List disablePadding>
            {kinds.map((k) => (
              <ListItemButton
                key={k}
                onClick={() => pick(k)}
                disabled={(k === "place" || k === "follow") && !answer}
                sx={{
                  border: "1px solid var(--sb-paper-3)",
                  borderRadius: 1,
                  mb: 1,
                }}
              >
                <ListItemText
                  primary={t(`${K}kind.${k}.title`)}
                  secondary={hint(k)}
                />
              </ListItemButton>
            ))}
          </List>
        )}
      </Box>
    );
    foot = text(t(`${K}cancel`), requestClose);
  } else if (step === "tiles") {
    title = t(kind === "place" ? `${K}placeTitle` : `${K}followTitle`, {
      litter: litter?.litter_number,
    });
    const rows = places.filter((p) => p.kind === "row").map((p) => p.position);
    body = (
      <Box sx={{ display: "grid", gap: 2 }}>
        <Typography variant="body2" color="text.secondary">
          {t(`${K}stepOf`, { n: 2 })}
        </Typography>
        {changed && (
          <Alert severity="warning">
            {t(`${K}changedTitle`)} {changed}
          </Alert>
        )}
        {err}
        <Box component="fieldset" sx={{ border: 0, p: 0, m: 0 }}>
          <Typography component="legend" variant="subtitle2" sx={{ mb: 1 }}>
            {t(`${K}tilesLegend`)}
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
                      {tileText(p)}
                    </Typography>
                  </>
                }
              />
            ))}
          </RadioGroup>
          {rows.length > 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {t(`${K}rowHint`)}
            </Typography>
          )}
        </Box>
        {chosen && (
          <Typography>
            {t(`${K}newNumber`, { number: chosen.number })}
          </Typography>
        )}
        {tileNote() && <Alert severity="info">{tileNote()}</Alert>}
      </Box>
    );
    foot = (
      <>
        {text(t(`${K}back`), () => {
          setStep("kind");
          setError(null);
        })}
        {green(
          t(`${K}next`),
          toReview,
          pos === null || chosen?.kind === "own" || !chosen?.choosable,
        )}
      </>
    );
  } else if (step === "review" && plan) {
    title = t(`${K}reviewTitle`);
    body = (
      <Box sx={{ display: "grid", gap: 2 }}>
        <Typography variant="body2" color="text.secondary">
          {t(`${K}stepOf`, { n: 3 })}
        </Typography>
        {changed && (
          <Alert severity="warning">
            {t(`${K}changedTitle`)} {changed}
          </Alert>
        )}
        {err}
        <Box>
          <Typography variant="subtitle2" component="h3">
            {t(`${K}preview`)}
          </Typography>
          <Typography>
            {t(`${K}becomes`, {
              from: plan.rabbit.number,
              to: plan.rabbit.new_number,
            })}
          </Typography>
        </Box>
        {plan.sibling && (
          <Box>
            <Typography variant="subtitle2" component="h3">
              {t(`${K}alsoNew`)}
            </Typography>
            <Typography>
              {plan.sibling.name || plan.sibling.number}:{" "}
              {t(`${K}becomes`, {
                from: plan.sibling.number,
                to: plan.sibling.new_number,
              })}
            </Typography>
          </Box>
        )}
        {plan.todo.length > 0 && (
          <Box>
            <Typography variant="subtitle2" component="h3">
              {t(`${K}todoHeading`)}
            </Typography>
            <ul>
              {plan.todo.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </Box>
        )}
        <Typography variant="body2" color="text.secondary">
          {t(`${K}oldKept`, { name: me })}
        </Typography>
        <TextField
          label={t(plan.needs_reason ? `${K}reason` : `${K}reasonOptional`)}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          multiline
          minRows={2}
          required={plan.needs_reason}
          error={!!reasonError}
          helperText={reasonError ?? t(`${K}reasonHint`)}
        />
      </Box>
    );
    foot = (
      <>
        {text(t(`${K}back`), () => {
          setStep("tiles");
          setPlan(null);
          setChanged(null);
          setError(null);
        })}
        {green(t(plan.sibling ? `${K}swapSave` : `${K}save`), save)}
      </>
    );
  } else if (step === "tattoo") {
    title = t(`${K}tattoo.title`);
    body = (
      <Box sx={{ display: "grid", gap: 2 }}>
        <Alert severity="info">{t(`${K}tattoo.intro`)}</Alert>
        {changed && (
          <Alert severity="warning">
            {t(`${K}changedTitle`)} {changed}
          </Alert>
        )}
        {err}
        <TextField
          label={t(`${K}tattoo.label`)}
          value={ear}
          onChange={(e) => {
            setEar(e.target.value);
            setReasonError(null);
          }}
          placeholder={t(`${K}tattoo.placeholder`, {
            number: numberForm(rabbit.number),
          })}
          slotProps={{ htmlInput: { maxLength: 40 } }}
          error={!!reasonError}
          helperText={reasonError}
        />
        <Box>
          <Typography variant="subtitle2" component="h3">
            {t(`${K}tattoo.preview`)}
          </Typography>
          <Typography>{ear.trim() ? earNote : null}</Typography>
        </Box>
      </Box>
    );
    foot = (
      <>
        {text(t(`${K}back`), () => setStep("kind"))}
        {green(t(`${K}tattoo.save`), saveTattoo)}
      </>
    );
  } else if (step === "family") {
    title = family.title;
    body = family.content;
    foot = family.foot;
  } else if (step === "order") {
    title = t(`${K}order.title`);
    const href = litter && orderHref(litter);
    body = <Alert severity="info">{t(`${K}order.intro`)}</Alert>;
    foot = (
      <>
        {text(t(`${K}back`), () => setStep("kind"))}
        {href && (
          <Button variant="contained" component={NextLink} href={href}>
            {t(`${K}order.open`, { herd: litter?.herd })}
          </Button>
        )}
      </>
    );
  }

  return (
    <Dialog
      open
      onClose={requestClose}
      fullScreen={fullScreen}
      fullWidth
      maxWidth="sm"
      aria-labelledby="correction-title"
    >
      <DialogTitle id="correction-title" sx={{ overflowWrap: "anywhere" }}>
        {title}
        {step !== "receipt" && sub && (
          <Typography variant="body2" color="text.secondary" component="div">
            {sub}
          </Typography>
        )}
      </DialogTitle>
      <DialogContent sx={{ overflowWrap: "anywhere" }}>{body}</DialogContent>
      <DialogActions>{foot}</DialogActions>
    </Dialog>
  );
}
