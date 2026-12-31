"use client";

import React from "react";
import {
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { IndividualAutocomplete } from "@/components/herd/IndividualAutocomplete";
import type { PaginatedIndividualItem } from "@/redux/api/apiSlice";
import type { ActionResult } from "../inkorg/actions";
import type {
  AddedLitter,
  Father,
  Litter,
  LitterBody,
  MissingParentBody,
  Mother,
  PendingLitter,
} from "./lib";
import {
  fmtDate,
  INDIVIDUAL_NUMBER_PATTERN,
  individualItem,
  parentLabel,
  wordForm,
} from "./lib";
import { reportError } from "./reportError";
import { MISSING_RABBIT } from "./AddRabbit";
import styles from "./arsrapport.module.css";
import herdStyles from "../min-besattning/min-besattning.module.css";
import { BackDialog } from "@/components/BackDialog";

type Saved = { id: number; litters: Litter[] };
type Counts = {
  litter_size?: number;
  litter_size6w: number | null;
  only_if_missing?: boolean; // filling in a missing count, never over one saved meanwhile
};

export const SAVED_NOTE =
  "Kullen är registrerad i Stamboken nu. Den finns kvar även om du drar tillbaka rapporten.";
const SAME_HINT =
  "En hona kan inte få två kullar så tätt. Stämmer inte datumet, ändra den befintliga kullen.";
const SIX_WEEKS_HINT =
  "Lämna tomt om kullen är yngre än 6 veckor, så räknar vi alla som levande tills du ändrar.";
const FETCH_FAILED = "Det gick inte att nå servern. Försök igen.";
const WAITING = "Väntar på köpet";
const MAX_GESTATION_DAYS = 38;

function parentOption<T extends Mother>(parent: T, sex: "female" | "male") {
  const purchase = "item_id" in parent;
  const waiting = !purchase && parent.vantande;
  return {
    parent,
    ...(purchase && { item_id: parent.item_id }),
    aterkop: waiting && parent.aterkop,
    ...individualItem({
      number: parent.number,
      name: parent.name ?? null,
      sex,
      birth_date: purchase ? null : (parent.birth_date ?? null),
      status: waiting ? WAITING : !purchase && parent.death_date ? "död" : "",
      herd: waiting ? parent.fran : "",
    }),
  };
}

function motherLabel(option: PaginatedIndividualItem) {
  return "item_id" in option
    ? `${option.number} – intyg inskickat, väntar på genbanksansvarig`
    : parentLabel(option);
}

// On a phone the error lands below the fold; stable, so it scrolls only when the error appears
const intoView = (el: HTMLElement | null) =>
  el?.scrollIntoView?.({ block: "nearest" });

// the same parent after the list is read again
const parentKey = (parent: Mother) =>
  "item_id" in parent ? `item-${parent.item_id}` : String(parent.id);

function useParentPicker<T extends Mother>(
  list: T[] | { error: React.ReactNode } | null,
  sex: "female" | "male",
  born: string,
  initial?: string,
) {
  const [selected, setSelected] = React.useState(initial);
  const options = React.useMemo(() => {
    if (!Array.isArray(list)) return [];
    const earliestDeath =
      Date.parse(born) - (sex === "male" ? MAX_GESTATION_DAYS : 0) * 86_400_000;
    return list
      .filter(
        (p) =>
          !born ||
          !("death_date" in p) ||
          !p.death_date ||
          Date.parse(p.death_date) >= earliestDeath,
      )
      .map((p) => parentOption(p, sex));
  }, [list, sex, born]);
  const search = React.useCallback(
    async (text: string) => {
      const query = text.toLowerCase();
      return options.filter(
        (p) =>
          p.number.toLowerCase().includes(query) ||
          p.name?.toLowerCase().includes(query),
      );
    },
    [options],
  );
  return {
    changed: selected !== initial,
    value: options.find((p) => parentKey(p.parent) === selected) ?? null,
    onChange: (item: PaginatedIndividualItem | null) => {
      const option = options.find((p) => p === item);
      setSelected(option && parentKey(option.parent));
    },
    search,
  };
}

function useList<T>(
  load: () => Promise<ActionResult<T[]>>,
  what: string,
  initial?: T[],
) {
  const [list, setList] = React.useState<
    T[] | { error: React.ReactNode } | null
  >(initial ?? null);
  const loader = React.useRef(load);
  React.useEffect(() => {
    loader.current = load;
  });
  React.useEffect(() => {
    if (list !== null) return;
    let cancelled = false;
    loader
      .current()
      .then((r) => {
        if (!cancelled)
          setList(
            r.ok ? r.data : { error: reportError(what, "hämtas", r.problem) },
          );
      })
      .catch(() => {
        if (!cancelled) setList({ error: FETCH_FAILED });
      });
    return () => {
      cancelled = true;
    };
  }, [list, what]);
  return [list, setList] as const;
}

const toInt = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v) : null);

export interface LitterDraft {
  motherKey?: string;
  fatherKey?: string;
  fatherNumber?: string;
  born: string;
  size: string;
  size6w: string;
}

interface Props {
  draft?: LitterDraft;
  open: boolean;
  pending?: PendingLitter;
  year: number;
  // the herd's does in the year, also those sold or dead since, and the genebank's males
  loadMothers: () => Promise<ActionResult<{ honor: Mother[] }>>;
  loadFathers: (number?: string) => Promise<ActionResult<{ hanar: Father[] }>>;
  reportParent?: (
    body: MissingParentBody,
  ) => Promise<ActionResult<{ id: number }>>;
  onAddMissing?: (draft: LitterDraft) => void; // opens "Lägg till en kanin som saknas"
  litters: Litter[]; // the year's litters: the one `samma_kull` names
  add: (body: LitterBody) => Promise<ActionResult<AddedLitter>>;
  change: (id: number, body: Counts) => Promise<ActionResult<Saved>>;
  onSaved: (litters: Litter[], pending?: PendingLitter[]) => void;
  onClose: () => void;
}

const parentReasons = [
  ["kop_syns_inte", "Jag har köpt föräldern, men den syns inte i listan"],
  ["finns_inte", "Föräldern finns inte i Stamboken och jag har inget intyg"],
  ["annat", "Annat"],
] as const;

function MissingParentForm({
  onAddMissing,
  send,
  busy,
}: {
  onAddMissing?: () => void;
  send: (body: MissingParentBody) => void;
  busy: boolean;
}) {
  const [reason, setReason] = React.useState<MissingParentBody["reason"] | "">(
    "",
  );
  const [error, setError] = React.useState("");
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const number = String(fields.get("number")).trim();
    const text = String(fields.get("text")).trim();
    if (!reason) return setError("Välj varför.");
    if (reason === "annat" && !text)
      return setError("Skriv ett meddelande när du väljer Annat.");
    if (!number) return setError("Skriv förälderns nummer.");
    send({ number, reason, text });
  };
  const action = (label: string, open?: () => void) =>
    open ? (
      <button
        type="button"
        className="sb-btn sb-btn-secondary sb-btn-sm"
        onClick={open}
        disabled={busy}
      >
        {label}
      </button>
    ) : (
      label
    );
  return (
    <>
      <div>
        <p>
          Saknas föräldern i listan? Lägg först till den i Stamboken: tryck{" "}
          {action(MISSING_RABBIT, onAddMissing)} och skriv numret från intyget.
        </p>
        <p>
          Saknas fadern i listan? Begär köpet om han är köpt, eller lägg in hans
          intyg med {MISSING_RABBIT} om han inte finns i Stamboken.
        </p>
        <p>
          Går inget av det, skriv till genbanksansvarig här. Rapporten kan
          skickas in utan kullen.
        </p>
      </div>
      <form
        className={styles.detail}
        noValidate
        onChange={() => setError("")}
        onSubmit={submit}
      >
        <label className={styles.label}>
          Förälderns nummer
          <input
            className={styles.field}
            style={{ width: "100%" }}
            name="number"
            required
            maxLength={32}
          />
        </label>
        <fieldset className={styles.choiceSet}>
          <legend>Varför hittar du inte föräldern?</legend>
          {parentReasons.map(([value, label]) => (
            <label key={value} className={styles.choice}>
              <input
                type="radio"
                name="reason"
                value={value}
                required
                checked={reason === value}
                onChange={() => setReason(value)}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <label className={styles.label}>
          Meddelande till genbanksansvarig
          {reason !== "annat" && " (frivilligt)"}
          <input
            className={styles.field}
            style={{ width: "100%" }}
            name="text"
            required={reason === "annat"}
            maxLength={300}
          />
        </label>
        {error && (
          <p className={styles.errorText} role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          disabled={busy}
        >
          Skicka till genbanksansvarig
        </button>
      </form>
    </>
  );
}

function Body({
  draft,
  pending,
  year,
  loadMothers,
  loadFathers,
  reportParent,
  onAddMissing,
  litters,
  add,
  change,
  onSaved,
  onClose,
}: Props) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down(640));
  const [fatherText, setFatherText] = React.useState(draft?.fatherNumber ?? "");
  const [unmatchedNumbers, setUnmatchedNumbers] = React.useState<string[]>([]);
  const [lookupFailed, setLookupFailed] = React.useState(false);
  const [showMissingParent, setShowMissingParent] = React.useState(false);
  const [born, setBorn] = React.useState(
    draft?.born ?? pending?.birth_date ?? "",
  );
  const [size, setSize] = React.useState(
    draft?.size ?? String(pending?.litter_size ?? ""),
  );
  const [size6w, setSize6w] = React.useState(
    draft?.size6w ?? String(pending?.litter_size6w ?? ""),
  );
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState<"litter" | "message" | null>(null);
  const [error, setError] = React.useState<React.ReactNode>(null);
  const [same, setSame] = React.useState<number | null>(null); // samma_kull: the existing litter
  const [receipt, setReceipt] = React.useState<string | null>(null);
  const [mothers, setMothers] = useList<Mother>(
    () => loadMothers().then((r) => (r.ok ? { ...r, data: r.data.honor } : r)),
    "Honorna",
    pending && [pending.mother],
  );
  const [fathers, setFathers] = useList<Father>(
    () => loadFathers().then((r) => (r.ok ? { ...r, data: r.data.hanar } : r)),
    "Hanarna",
    pending && [pending.father],
  );
  const number = fatherText.toUpperCase();
  const needsLookup =
    Array.isArray(fathers) &&
    INDIVIDUAL_NUMBER_PATTERN.test(fatherText) &&
    !fathers.some((f) => f.number === number) &&
    !unmatchedNumbers.includes(number);
  React.useEffect(() => {
    if (!needsLookup || lookupFailed) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await loadFathers(fatherText);
        if (!active) return;
        if (!result.ok) {
          setLookupFailed(true);
          return;
        }
        const [match] = result.data.hanar;
        if (match)
          setFathers((list) => (Array.isArray(list) ? [...list, match] : list));
        else setUnmatchedNumbers((previous) => [...previous, number]);
      } catch {
        if (active) setLookupFailed(true);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [fatherText, number, needsLookup, lookupFailed, loadFathers, setFathers]);

  const born6 = size6w.trim() === "" ? null : toInt(size6w);
  const total = toInt(size);
  const mother = useParentPicker(
    mothers,
    "female",
    born,
    draft?.motherKey ?? (pending && parentKey(pending.mother)),
  );
  const father = useParentPicker(
    fathers,
    "male",
    born,
    draft?.fatherKey ?? (pending && parentKey(pending.father)),
  );
  const problem =
    (!mother.value && "Välj modern.") ||
    (!father.value && "Välj fadern.") ||
    (!born && "Ange födelsedatum.") ||
    (born && (born < `${year}-01-01` || born > `${year}-12-31`)
      ? `Kullen måste vara född under ${year}.`
      : null) ||
    (total === null || total < 1 ? "Ange antal födda (minst 1)." : null) ||
    (size6w.trim() !== "" && born6 === null
      ? "Ange antal levande vid 6 veckor som ett heltal, eller lämna tomt."
      : null) ||
    (born6 !== null && total !== null && born6 > total
      ? "Antal levande vid 6 veckor kan inte vara fler än antal födda."
      : null) ||
    null;

  const done = (data: AddedLitter) => {
    setSame(null);
    if (data.vantande_kullar) onSaved(data.litters, data.vantande_kullar);
    else onSaved(data.litters);
    setReceipt(
      "pending_id" in data
        ? "Kullen är sparad och väntar på att köpet registreras."
        : SAVED_NOTE,
    );
  };

  const sendMissingParent = async (body: MissingParentBody) => {
    if (!reportParent || busy) return;
    setBusy("message");
    setTried(false);
    setError(null);
    try {
      const result = await reportParent(body);
      if (result.ok) {
        setReceipt(
          "Genbanksansvarig har fått ditt meddelande. Du kan skicka rapporten utan kullen.",
        );
      } else {
        setError(reportError("Meddelandet", "skickas", result.problem));
      }
    } catch {
      setError(FETCH_FAILED);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setTried(true);
    setError(null);
    if (problem || busy) return;
    setBusy("litter");
    let res;
    try {
      const doe = mother.value!.parent;
      res = await add({
        ...(pending && { pending_id: pending.id }),
        ...("item_id" in doe
          ? { mother_item_id: doe.item_id }
          : { mother_id: doe.id }),
        father_id: father.value!.parent.id,
        birth_date: born,
        litter_size: total!,
        litter_size6w: born6,
      });
    } catch {
      return setError(FETCH_FAILED); // what was typed stays
    } finally {
      setBusy(null);
    }
    if (res.ok) return done(res.data);
    const p = res.problem;
    if (!pending && p.status === 409 && p.extensions?.code === "samma_kull")
      return setSame(Number(p.extensions.breeding_id));
    setError(reportError("Kullen", "sparas", p));
  };

  const changeExisting = async () => {
    if (same === null || busy) return;
    setBusy("litter");
    setError(null);
    let res;
    try {
      res = await change(same, {
        litter_size: total!,
        litter_size6w: born6,
      });
    } catch {
      return setError(FETCH_FAILED); // the question stays, so "Ja, ändra den befintliga kullen" can be tried again
    } finally {
      setBusy(null);
    }
    if (res.ok) return done(res.data);
    setSame(null);
    setError(reportError("Kullen", "ändras", res.problem));
  };

  // a draft brought back after the purchase dialog is unsent too
  const dirty =
    !receipt &&
    (draft !== undefined ||
      mother.changed ||
      father.changed ||
      fatherText !== "" ||
      born !== (pending?.birth_date ?? "") ||
      size !== String(pending?.litter_size ?? "") ||
      size6w !== String(pending?.litter_size6w ?? "") ||
      showMissingParent);

  const existing = same !== null ? litters.find((l) => l.id === same) : null;

  return (
    <BackDialog
      open
      busy={!!busy}
      dirty={dirty}
      onClose={onClose}
      fullScreen={mobile}
      fullWidth
      maxWidth="sm"
      aria-labelledby="litter-title"
    >
      <DialogTitle id="litter-title" sx={{ pr: 6 }}>
        {pending ? "Slutför kullen" : "Lägg till kull"}
        <IconButton
          aria-label="Stäng"
          onClick={onClose}
          disabled={!!busy}
          sx={{ position: "absolute", right: 8, top: 8 }}
        >
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers={mobile} className={styles.detail}>
        {receipt ? (
          <p role="status">{receipt}</p>
        ) : same !== null ? (
          <>
            <p role="alert">
              Det finns redan en kull efter {mother.value?.number}
              {existing ? ` född ${fmtDate(existing.birth_date)}` : ""}. Är det
              samma kull?
            </p>
            <p className={styles.meta}>{SAME_HINT}</p>
          </>
        ) : (
          <>
            {/* labels above the fields, as Född and Antal födda: the theme's shrunk label is hard to read on the
                filled field */}
            <label htmlFor="kull-mor" className={styles.label}>
              Mor
            </label>
            <IndividualAutocomplete
              {...mother}
              emphasizedStatus={WAITING}
              id="kull-mor"
              label=""
              sex="female"
              minChars={0}
              readOnly={!!pending}
              optionKey={(p) =>
                "item_id" in p ? `item-${p.item_id}` : p.number
              }
              formatOptionLabel={motherLabel}
              noOptionsText={
                mothers === null ? "Hämtar honor …" : "Ingen hona matchar"
              }
              helperText={
                mother.value?.status === WAITING && (
                  <span className={styles.parentHelp}>
                    {mother.value.aterkop
                      ? "Hon står inte i din besättning nu. Föddes kullen medan hon stod hos dig registreras den direkt. Annars sparas den och väntar tills köpet är registrerat."
                      : "Modern står inte i din besättning än. Vi sparar kullen i listan. När köpet är registrerat klickar du på Slutför kullen."}
                  </span>
                )
              }
            />
            {mothers && !Array.isArray(mothers) && (
              <p className={styles.errorText} role="alert">
                {mothers.error}{" "}
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary sb-btn-sm"
                  onClick={() => setMothers(null)}
                >
                  Försök igen
                </button>
              </p>
            )}
            <label htmlFor="kull-far" className={styles.label}>
              Far
            </label>
            <IndividualAutocomplete
              {...father}
              id="kull-far"
              label=""
              sex="male"
              minChars={0}
              readOnly={!!pending}
              formatOptionLabel={parentLabel}
              onInputChange={(text) => {
                setFatherText(text.trim());
                setLookupFailed(false);
              }}
              noOptionsText={
                fathers === null
                  ? "Hämtar hanar …"
                  : !needsLookup
                    ? "Ingen hane matchar"
                    : lookupFailed
                      ? "Det gick inte att söka. Skriv numret igen."
                      : "Söker …"
              }
            />
            {fathers && !Array.isArray(fathers) && (
              <p className={styles.errorText} role="alert">
                {fathers.error}{" "}
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary sb-btn-sm"
                  onClick={() => setFathers(null)}
                >
                  Försök igen
                </button>
              </p>
            )}
            {!pending && reportParent && (
              <>
                <button
                  type="button"
                  className={`sb-link ${herdStyles["mb-todo-link"]}`}
                  aria-expanded={showMissingParent}
                  disabled={!!busy}
                  onClick={() => setShowMissingParent(!showMissingParent)}
                >
                  Hittar du inte modern eller fadern?
                </button>
                {showMissingParent && (
                  <MissingParentForm
                    onAddMissing={
                      onAddMissing &&
                      (() =>
                        onAddMissing({
                          motherKey: mother.value
                            ? parentKey(mother.value.parent)
                            : undefined,
                          fatherKey: father.value
                            ? parentKey(father.value.parent)
                            : undefined,
                          fatherNumber: father.value?.number,
                          born,
                          size,
                          size6w,
                        }))
                    }
                    send={sendMissingParent}
                    busy={!!busy}
                  />
                )}
              </>
            )}
            <div className={styles.grid2}>
              <label className={styles.label}>
                Född
                <input
                  type="date"
                  className={styles.field}
                  style={{ width: "100%", boxSizing: "border-box" }}
                  min={`${year}-01-01`}
                  max={`${year}-12-31`}
                  disabled={!!pending}
                  value={born}
                  onChange={(e) => setBorn(e.target.value)}
                />
              </label>
              <label className={styles.label}>
                Antal födda
                <input
                  className={styles.field}
                  style={{ width: "100%", boxSizing: "border-box" }}
                  inputMode="numeric"
                  value={size}
                  onChange={(e) => setSize(e.target.value.replace(/\D/g, ""))}
                />
              </label>
              <label className={styles.label}>
                Levande vid 6 veckor
                <input
                  className={styles.field}
                  style={{ width: "100%", boxSizing: "border-box" }}
                  inputMode="numeric"
                  aria-describedby="litter-6w-hint"
                  value={size6w}
                  onChange={(e) => setSize6w(e.target.value.replace(/\D/g, ""))}
                />
              </label>
            </div>
            <p id="litter-6w-hint" className={styles.meta}>
              {SIX_WEEKS_HINT}
            </p>
          </>
        )}
        {tried && problem && same === null && !receipt && (
          <p className={styles.errorText} role="alert" ref={intoView}>
            {problem}
          </p>
        )}
        {error && (
          <p className={styles.errorText} role="alert" ref={intoView}>
            {error}
          </p>
        )}
      </DialogContent>
      <DialogActions
        className={styles.litterActions}
        sx={{
          position: "sticky",
          bottom: 0,
          gap: 1,
          flexDirection: mobile ? "column-reverse" : "row",
          "& > *": mobile ? { width: "100%", ml: "0 !important" } : {},
        }}
      >
        {receipt ? (
          <button
            type="button"
            className={`sb-btn ${styles.btn}`}
            onClick={onClose}
            disabled={!!busy}
          >
            Klart
          </button>
        ) : same !== null ? (
          <>
            <button
              type="button"
              className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
              onClick={onClose}
              disabled={!!busy}
            >
              Avbryt
            </button>
            <button
              type="button"
              className={`sb-btn ${styles.btn}`}
              disabled={!!busy}
              onClick={changeExisting}
            >
              Ja, ändra den befintliga kullen
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
              onClick={onClose}
              disabled={!!busy}
            >
              Avbryt
            </button>
            <button
              type="button"
              className={`sb-btn ${styles.btn}`}
              disabled={!!busy}
              onClick={save}
            >
              {busy === "litter" ? "Sparar…" : "Spara kullen"}
            </button>
          </>
        )}
      </DialogActions>
    </BackDialog>
  );
}

export function LitterDialog(props: Props) {
  return props.open ? <Body {...props} /> : null;
}

interface ConfirmProps {
  litter: Litter | null; // a litter with a count missing or preliminary; null keeps the dialog closed
  change: (id: number, body: Counts) => Promise<ActionResult<Saved>>;
  onSaved: (litters: Litter[]) => void;
  onClose: (litterId?: number) => void;
}

// "Bekräfta antalet": the count alive at 6 weeks of a preliminary litter, as it is now or changed; a litter without
// its count born gives that too (#566).
function ConfirmBody({
  litter,
  change,
  onSaved,
  onClose,
}: ConfirmProps & { litter: Litter }) {
  const [count, setCount] = React.useState(String(litter.litter_size6w ?? ""));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<React.ReactNode>(null);
  const [born, setBorn] = React.useState("");
  const missing = litter.litter_size === null;
  const size = missing ? toInt(born) : litter.litter_size;
  const n = toInt(count);
  const tooMany = n !== null && size !== null && n > size;
  const unreadable = [born, count].some((v) => v.trim() && toInt(v) === null);
  // with the count born given here, the 6-week count may wait: the server then keeps it preliminary
  // a 6-week count already confirmed is never cleared by giving the count born
  const known = litter.litter_size6w !== null && !litter.preliminary;
  const bad =
    unreadable ||
    tooMany ||
    (missing && !size) ||
    (n === null && (!missing || known));

  const save = async () => {
    if (bad || busy) return;
    setBusy(true);
    setError(null);
    let res;
    try {
      res = await change(litter.id, {
        ...(missing ? { litter_size: size! } : {}),
        litter_size6w: n,
        only_if_missing: true, // the dialog confirms, it never corrects what another tab saved
      });
    } catch {
      setError(FETCH_FAILED);
      return;
    } finally {
      setBusy(false);
    }
    if (res.ok) {
      onSaved(res.data.litters);
      onClose(litter.id);
    } else setError(reportError("Antalet", "sparas", res.problem));
  };

  return (
    <BackDialog
      open
      busy={busy}
      dirty={born !== "" || count !== String(litter.litter_size6w ?? "")}
      onClose={() => onClose()}
      fullWidth
      maxWidth="xs"
      aria-labelledby="confirm-title"
    >
      <DialogTitle id="confirm-title">Bekräfta antalet</DialogTitle>
      <DialogContent className={styles.detail}>
        <p className={styles.meta}>
          Kullen född {fmtDate(litter.birth_date)}:{" "}
          {missing ? (
            "Antalet födda saknas."
          ) : (
            <>
              {litter.litter_size}{" "}
              {wordForm(litter.litter_size, "född", "födda")}.{" "}
              {litter.preliminary
                ? `Vi räknar just nu ${wordForm(litter.litter_size, "ungen", "alla")} som levande.`
                : litter.litter_size6w === null &&
                  "Antalet vid 6 veckor saknas."}
            </>
          )}
        </p>
        {missing && (
          <label className={styles.label}>
            Antal födda
            <input
              className={styles.field}
              style={{ width: "100%", boxSizing: "border-box" }}
              inputMode="numeric"
              value={born}
              disabled={busy}
              onChange={(e) => setBorn(e.target.value)}
            />
          </label>
        )}
        <label className={styles.label}>
          {missing && !known
            ? "Levande vid 6 veckor (om du vet)"
            : "Levande vid 6 veckor"}
          <input
            className={styles.field}
            style={{ width: "100%", boxSizing: "border-box" }}
            inputMode="numeric"
            value={count}
            disabled={busy}
            onChange={(e) => setCount(e.target.value)}
          />
        </label>
        {unreadable && (
          <p className={styles.errorText} role="alert">
            Ange antalet som ett heltal.
          </p>
        )}
        {tooMany && (
          <p className={styles.errorText} role="alert">
            Antal levande vid 6 veckor kan inte vara fler än antal födda.
          </p>
        )}
        {error && (
          <p className={styles.errorText} role="alert">
            {error}
          </p>
        )}
      </DialogContent>
      <DialogActions>
        <button
          type="button"
          className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
          onClick={() => onClose()}
          disabled={busy}
        >
          Avbryt
        </button>
        <button
          type="button"
          className={`sb-btn ${styles.btn}`}
          disabled={bad || busy}
          onClick={save}
        >
          Bekräfta antalet
        </button>
      </DialogActions>
    </BackDialog>
  );
}

export function ConfirmCountDialog(props: ConfirmProps) {
  return props.litter ? <ConfirmBody {...props} litter={props.litter} /> : null;
}
