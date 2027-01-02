"use client";

import { Fragment, useEffect, useId, useState, useTransition } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import {
  Autocomplete,
  MenuItem,
  TextField,
  type TextFieldProps,
} from "@mui/material";
import {
  NumberConflictDialog,
  PAPER_NUMBER,
  needsLogin,
  numberForm,
} from "@/components/herd/NumberConflictDialog";
import { RenumberExplanation } from "@/components/herd/RenumberExplanation";
import {
  NumberVerdict,
  PaperNumberBoxes,
} from "@/components/register/PaperNumberBoxes";
import { CoatChoice } from "@/components/herd/CoatChoice";
import {
  IndividualAutocomplete,
  type IndividualSearch,
} from "@/components/herd/IndividualAutocomplete";
import type {
  NumberCheck,
  RegistrationClosed,
  RenumberLitterRef,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";
import type { RegistryRabbit } from "@/app/(app)/stamboken/(dashboard)/inkorg/actions";
import {
  buildSavePayload,
  numberCheckOf,
  problemField,
  problemText,
  type CertForm,
  type NumberResolution,
  type Problem,
  type Proposal,
  type ProposedField,
  type RowKey,
  type SaveMode,
  type Source,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
import styles from "@/app/(app)/stamboken/(dashboard)/inkorg/inkorg.module.css";
import report from "@/app/(app)/stamboken/(dashboard)/arsrapport/arsrapport.module.css";

/** One of the mother's litters, as the report's lookup gives them: picking it fills in the kit's litter. */
export type ParentLitter = {
  id: number;
  birth_date: string;
  father: string | null;
  litter_size: number | null;
  litter_size6w: number | null;
  /** The count alive at 6 weeks is only the count born, until someone confirms it. */
  preliminary?: boolean;
  registration_closed?: RegistrationClosed;
};
export type Found = RegistryRabbit & { litters?: ParentLitter[] };
/** The registry's record of a number: null when there is no such rabbit, undefined when the lookup could not tell. */
export type Lookup = (number: string) => Promise<Found | null | undefined>;
/** A refusal; `problem` null when the caller has shown it itself (the report's photo field). */
export type SaveResult = { ok: true } | { ok: false; problem: Problem | null };
/** "Var är kaninen nu" (spec 5.8). */
export type Where = "hos_mig" | "sald" | "dod";
export type Parent = "mother" | "father";
/** The yearly report's member, not the queue's handler: the report's rules, and its larger fields (labels above). */
export type Variant = "member";
export const COUNT_LEFT_EMPTY =
  "Står det inte på intyget, lämna tomt. Då räknas alla som levande tills du bekräftar antalet.";

/** What the reading saw and what the registry says, beside a field that is not simply läst; null otherwise. */
export function proposalHint(field?: ProposedField) {
  if (!field || field.source === "läst") return null;
  const parts = [
    field.read && `Inläst: ${field.read}`,
    field.registry != null && `Registret: ${field.registry}`,
  ].filter(Boolean);
  return parts.length ? (
    <span className={styles.registry}>{parts.join(" · ")}</span>
  ) : null;
}

/** The image reading's checks in words, under what they are about. */
export function ProposalChecks({
  checks,
  onFill,
}: {
  checks: Proposal["checks"];
  /** Fills a row from a check's button; without it no button is shown. */
  onFill?: (key: RowKey, value: string) => void;
}) {
  return checks.length > 0 ? (
    <ul className={styles.checks} aria-label="Kontroller">
      {checks.map(({ ok, text, fill, rabbit }, i) => (
        // Two litters of one pair born the same day give the same line.
        <li key={`${i}-${text}`} data-ok={String(ok)}>
          <span aria-hidden="true">
            {ok === true ? "✓" : ok === false ? "✗" : "·"}
          </span>{" "}
          {text}
          {fill && onFill && (
            <>
              {" "}
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                onClick={() => onFill(fill.key, fill.value)}
              >
                Skriv {fill.value}
              </button>
            </>
          )}
          {rabbit && (
            <>
              {" "}
              {/* A new tab: the typed form lives only in this page's state. */}
              <Link
                href={`/stamboken/individ/${encodeURIComponent(rabbit)}`}
                target="_blank"
                rel="noopener"
              >
                Öppna {rabbit} i ny flik
              </Link>
            </>
          )}
        </li>
      ))}
    </ul>
  ) : null;
}

/** A field coloured by where its value came from (the queue's image reading). */
export function Field({
  source,
  wide,
  children,
}: {
  source?: Source;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`${styles.field} ${wide ? styles.wide : ""}`}
      data-source={source}
    >
      {children}
      {source && <span className={styles.sourceTag}>{source}</span>}
    </div>
  );
}

/** The registry's record of `number` once it looks like one ("" looks up nothing). */
function useRegistry(number: string, lookup: Lookup) {
  const wanted = number.trim().toUpperCase();
  const valid = PAPER_NUMBER.test(wanted);
  const [result, setResult] = useState<{
    number: string;
    rabbit: Found | null | undefined;
  } | null>(null);
  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const rabbit = await lookup(wanted);
      if (!cancelled) setResult({ number: wanted, rabbit });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [wanted, valid, lookup]);
  return valid && result?.number === wanted ? result.rabbit : undefined;
}

/** The registry's record of a number, to compare with the photo. */
function RegistryHint({ rabbit }: { rabbit: Found | null | undefined }) {
  if (rabbit === undefined) return null;
  // A span: it sits in the field's helper text, which is a <p>.
  if (!rabbit)
    return <span className={styles.registry}>Finns inte i Stamboken.</span>;
  const parent = (label: string, p: RegistryRabbit["mother"]) =>
    p ? `${label} ${p.number}${p.name ? ` ${p.name}` : ""}` : null;
  const parts = [
    rabbit.name,
    rabbit.color,
    parent("mor", rabbit.mother),
    parent("far", rabbit.father),
  ];
  return (
    <span className={styles.registry}>
      Registret: {parts.filter(Boolean).join(" · ")}
    </span>
  );
}

// The rabbit row's words and order (RabbitRow's CHOICES)
const WHERE: [Where, string][] = [
  ["hos_mig", "Finns kvar"],
  ["dod", "Död"],
  ["sald", "Såld"],
];
const SEXES: [string, string][] = [
  ["female", "Hona"],
  ["male", "Hane"],
];
const ADD_PARENT: Record<Parent, string> = {
  mother: "Lägg till modern från hennes intyg nu",
  father: "Lägg till fadern från hans intyg nu",
};

const litterLabel = (l: ParentLitter) =>
  [
    `Född ${l.birth_date}`,
    l.father && `far ${l.father}`,
    l.litter_size != null && `${l.litter_size} födda`,
  ]
    .filter(Boolean)
    .join(", ");

/**
 * What a certificate shows, as one registration form for the queue and the
 * yearly report: the fields, the paper number's check (a conflict opens
 * NumberConflictDialog) and the registry's record of each number, looked up
 * with `lookup`. The caller owns the values (`form`) and saves with `onSave`.
 * The report adds its photo, the mother's litters (from its lookup) with
 * Stamboken's answer to the paper's number (`checkNumber`), "var är kaninen
 * nu" and a missing parent's own registration.
 */
export function RegisterFromCertificate({
  mode,
  variant,
  linked,
  herd,
  form,
  onChange,
  rex = false,
  onRexChange,
  colors,
  lookup,
  onSave,
  canSave,
  beforeSubmit,
  submitLabel,
  conflictHint,
  proposed = {},
  photo,
  where,
  onWhere,
  onAddParent,
  searchParents,
  checkNumber,
  header,
  table,
  afterFields,
  buttons,
  footer,
}: {
  mode: SaveMode;
  variant?: Variant;
  /** The report's personal link: no login, so nothing may lead to a page that asks for one. */
  linked?: boolean;
  /** The herd registered for, when known: its genebank shows in the empty number fields. */
  herd?: string;
  form: CertForm;
  onChange: (key: keyof CertForm, value: string) => void;
  rex?: boolean;
  onRexChange?: (rex: boolean) => void;
  colors: string[];
  lookup: Lookup;
  onSave: (payload: Record<string, unknown>) => Promise<SaveResult>;
  canSave: boolean;
  /** On Spara, before the browser's own checks: false stops the save, and the caller shows why. */
  beforeSubmit?: () => boolean;
  submitLabel: string;
  /** Under the form when the paper's number is refused: what to do if the paper is right. */
  conflictHint: string;
  proposed?: Partial<Record<keyof CertForm, ProposedField>>;
  photo?: React.ReactNode;
  where?: Where | null;
  onWhere?: (where: Where) => void;
  onAddParent?: (parent: Parent, number: string) => void;
  searchParents?: Record<Parent, IndividualSearch>;
  /** Stamboken's answer to the number copied from the paper, or why it refuses it (member only). */
  checkNumber?: (
    body: Record<string, unknown>,
  ) => Promise<NumberCheck | string | null>;
  header?: React.ReactNode;
  /** In place of the fields (the queue's reconciliation table), with the refusals placed at their field. */
  table?: (errors: Partial<Record<keyof CertForm, string>>) => React.ReactNode;
  afterFields?: React.ReactNode;
  /** Beside Spara; a function gets whether a save is in progress. */
  buttons?: React.ReactNode | ((pending: boolean) => React.ReactNode);
  footer?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const sources = Object.fromEntries(
    Object.entries(proposed).map(([key, field]) => [key, field?.source]),
  ) as Partial<Record<keyof CertForm, Source>>;
  const [errors, setErrors] = useState<Partial<Record<keyof CertForm, string>>>(
    {},
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{
    check: NumberCheck;
    /** The form it is about: another needs a save of its own. */
    about: string;
  } | null>(null);
  // The save was refused because the litter needs a number that is taken: the renumber explanation (#484) shows why
  const [orderRefused, setOrderRefused] = useState(false);
  const [pending, start] = useTransition();
  const member = variant === "member";
  const sexName = useId();
  const registry = {
    individual: useRegistry(
      mode === "pappersintyg" ? form.individual : "",
      lookup,
    ),
    mother: useRegistry(mode === "ny_kanin" ? form.mother : "", lookup),
    father: useRegistry(mode === "ny_kanin" ? form.father : "", lookup),
  };
  const litters = registry.mother?.litters ?? [];
  const picked = litters.find(
    (l) =>
      !l.registration_closed &&
      l.birth_date === form.birth_date &&
      (l.father ?? "") === form.father.trim().toUpperCase(),
  );

  const explainLitter: RenumberLitterRef | undefined = form.birth_date
    ? {
        herd: form.paper_number.split("-")[0].trim().toUpperCase(),
        birthDate: form.birth_date,
        breedingId: picked?.id,
        mother: form.mother.trim() || null,
        father: form.father.trim() || null,
        litterSize: Number(form.litter_size) || null,
      }
    : undefined;

  const submit = (resolution?: NumberResolution) => {
    if (!canSave) return; // every way to save, not only the button
    start(async () => {
      setErrors({});
      setFormError(null);
      setOrderRefused(false);
      const res = await onSave(buildSavePayload(mode, form, resolution, rex));
      if (res.ok) {
        setConflict(null);
        return;
      }
      const problem = res.problem;
      if (!problem) return;
      setOrderRefused(problem.title === "litter_order_conflict");
      // pappersintyg takes no resolution: there the conflict is only shown.
      const check = mode === "ny_kanin" ? numberCheckOf(problem) : null;
      setConflict(check && { check, about: JSON.stringify(form) });
      const field = problemField(problem);
      // Next to the field when this mode shows it, else above the buttons.
      const shown =
        mode === "pappersintyg"
          ? ["individual", "paper_number", "paper_certificate"]
          : Object.keys(form).filter((k) => k !== "individual");
      if (field && shown.includes(field))
        setErrors({ [field]: problemText(problem) });
      else if (linked && needsLogin(problemText(problem)))
        setFormError(
          "Kullarnas nummer behöver rättas först. Kontakta genbanksansvarig.",
        );
      else setFormError(problemText(problem));
    });
  };

  const pickLitter = (id: string) => {
    const l = litters.find((x) => String(x.id) === id);
    if (!l) {
      // "Annan kull": the chosen litter's values go, so another litter can be typed
      for (const key of [
        "birth_date",
        "father",
        "litter_size",
        "litter_size6w",
      ] as const)
        onChange(key, "");
      return;
    }
    onChange("birth_date", l.birth_date);
    onChange("father", l.father ?? "");
    onChange("litter_size", l.litter_size == null ? "" : String(l.litter_size));
    // A preliminary count is the count born: the certificate's own count is asked for, not copied from it
    onChange(
      "litter_size6w",
      l.litter_size6w == null || l.preliminary ? "" : String(l.litter_size6w),
    );
  };

  // Stamboken's answer once the number and the litter are whole, asked again when either changes
  const typed = form.paper_number.trim().toUpperCase();
  const asks =
    member && checkNumber && PAPER_NUMBER.test(typed)
      ? picked
        ? JSON.stringify({ breeding_id: picked.id })
        : form.mother.trim() && form.father.trim() && form.birth_date
          ? JSON.stringify({
              mother: form.mother.trim().toUpperCase(),
              father: form.father.trim().toUpperCase(),
              birth_date: form.birth_date,
            })
          : null
      : null;
  const about =
    asks && JSON.stringify([asks, typed, form.paper_certificate.trim()]);
  const [verdict, setVerdict] = useState<{
    about: string;
    check: NumberCheck | string | null;
  } | null>(null);
  useEffect(() => {
    if (!about) return;
    let active = true;
    const timer = setTimeout(async () => {
      const [litter, number, certificate] = JSON.parse(about);
      const check = await checkNumber!({
        ...JSON.parse(litter),
        paper_number: number,
        ...(certificate ? { paper_certificate: certificate } : {}),
      }).catch(() => null);
      if (active) setVerdict({ about, check });
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [about, checkNumber]);
  const answer = verdict?.about === about ? (verdict?.check ?? null) : null;
  const boxes = member && mode === "ny_kanin";
  const paperNumberBoxes = boxes && (
    <div className={`${styles.field} ${styles.wide}`}>
      <PaperNumberBoxes
        prefix={
          // a date half typed has the year 0002: no herd and year yet
          herd && form.birth_date >= "2000"
            ? `${herd}-${form.birth_date.slice(2, 4)}`
            : null
        }
        value={form.paper_number}
        onChange={(number) => {
          onChange("paper_number", number);
          setErrors((e) => ({ ...e, paper_number: undefined }));
        }}
        error={
          errors.paper_number ?? (typeof answer === "string" ? answer : null)
        }
        note={
          <NumberVerdict
            typed={form.paper_number}
            check={typeof answer === "string" ? null : answer}
          />
        }
      />
    </div>
  );

  const text = (
    key: keyof CertForm,
    label: string,
    props: TextFieldProps = {},
    wide = false,
  ) => {
    const hint = proposalHint(proposed[key]);
    return (
      <Field source={sources[key]} wide={wide}>
        <TextField
          label={label}
          value={form[key]}
          onChange={(e) => onChange(key, e.target.value)}
          error={!!errors[key]}
          size="small"
          fullWidth
          {...props}
          helperText={
            errors[key] ??
            (hint ? (
              <>
                {hint}
                {props.helperText}
              </>
            ) : (
              props.helperText
            ))
          }
        />
      </Field>
    );
  };
  const number = (
    key: "individual" | "mother" | "father",
    label: string,
    required = true,
  ) => (
    <div className={styles.field}>
      {key !== "individual" && searchParents ? (
        <IndividualAutocomplete
          label={label}
          sex={key === "mother" ? "female" : "male"}
          search={searchParents[key]}
          freeSolo
          required={required}
          error={!!errors[key]}
          helperText={errors[key] ?? <RegistryHint rabbit={registry[key]} />}
          value={form[key]}
          onInputChange={(value) => onChange(key, value)}
          onChange={(item) => onChange(key, item?.number ?? "")}
        />
      ) : (
        text(key, label, {
          required,
          placeholder: numberForm(herd),
          helperText: <RegistryHint rabbit={registry[key]} />,
        })
      )}
      {key !== "individual" && registry[key] === null && onAddParent && (
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          style={{ marginTop: 8 }}
          onClick={() => onAddParent(key, form[key].trim().toUpperCase())}
        >
          {ADD_PARENT[key]}
        </button>
      )}
    </div>
  );

  return (
    <form
      className={`${styles.card} ${member ? report.memberFields : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (member && mode === "ny_kanin" && !form.sex) {
          setErrors({ sex: "Välj hona eller hane." });
          return;
        }
        submit();
      }}
    >
      {header}
      {photo}

      {table ? (
        table(errors)
      ) : (
        <div className={styles.fields}>
          {mode === "pappersintyg" &&
            number("individual", "Individnummer i Stamboken")}
          {!boxes &&
            text("paper_number", "Individnummer på pappret", {
              required: true,
              placeholder: numberForm(herd),
              // Under what the reading saw, "as on the certificate" reads as a caption of it.
              helperText: !proposalHint(proposed.paper_number)
                ? "Börjar med besättningen, till exempel G1274-2611. Intygsnumret skriver du i fältet Intygsnummer."
                : undefined,
            })}
          {text("paper_certificate", "Intygsnummer", {
            required: true,
            slotProps: { htmlInput: { maxLength: 20 } },
          })}
          {mode === "ny_kanin" && (
            <>
              {text("name", "Namn", {
                slotProps: { htmlInput: { maxLength: 50 } },
              })}
              {member ? (
                // the report's choices, not a menu: Hona and Hane at a tap
                <Field source={sources.sex}>
                  <fieldset className={report.choiceSet}>
                    <legend className={report.label}>Kön</legend>
                    <div className={report.choices}>
                      {SEXES.map(([value, label]) => (
                        <label key={value} className={report.choice}>
                          <input
                            type="radio"
                            name={sexName}
                            checked={form.sex === value}
                            onChange={() => {
                              onChange("sex", value);
                              setErrors((e) => ({ ...e, sex: undefined }));
                            }}
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                    {errors.sex && (
                      <p className={report.errorText} role="alert">
                        {errors.sex}
                      </p>
                    )}
                  </fieldset>
                </Field>
              ) : (
                text("sex", "Kön", {
                  select: true,
                  children: [
                    <MenuItem key="" value="" disabled>
                      Välj hona eller hane
                    </MenuItem>,
                    <MenuItem key="female" value="female">
                      Hona
                    </MenuItem>,
                    <MenuItem key="male" value="male">
                      Hane
                    </MenuItem>,
                  ],
                })
              )}
              {onRexChange && <CoatChoice rex={rex} onChange={onRexChange} />}
              {/* one cell, so that the colour note stands right under the colour at every width (#802) */}
              <div className={styles.parent}>
                <Field source={sources.color}>
                  <Autocomplete
                    options={colors}
                    freeSolo={colors.length === 0}
                    value={form.color || null}
                    onChange={(_, v) => onChange("color", v ?? "")}
                    onInputChange={
                      colors.length === 0
                        ? (_, v) => onChange("color", v)
                        : undefined
                    }
                    renderInput={(params) => (
                      <TextField
                        {...params}
                        label="Färg"
                        size="small"
                        error={!!errors.color}
                        helperText={
                          errors.color ?? proposalHint(proposed.color)
                        }
                      />
                    )}
                  />
                </Field>
                {text("color_note", "Färganteckning", {
                  slotProps: { htmlInput: { maxLength: 60 } },
                })}
              </div>
              {/* #756: the paper's other colours, in its order; the queue has them in its table */}
              {(
                [
                  ["eye_color", "Ögonfärg"],
                  ["claw_color", "Klofärg"],
                  ["belly_color", "Färg på buken"],
                ] as const
              ).map(([key, label]) => (
                <Fragment key={key}>
                  {text(key, label, {
                    slotProps: { htmlInput: { maxLength: 60 } },
                  })}
                </Fragment>
              ))}
              {/* Side by side whatever is shown around them. The mother's litters stand under her, before Far, the
                  date and the counts, which the chosen one fills in. */}
              <div className={`${styles.fields} ${styles.wide}`}>
                <div className={styles.parent}>
                  {number("mother", "Mor")}
                  {litters.length > 0 && (
                    <Field>
                      <TextField
                        select
                        label="Kull"
                        size="small"
                        fullWidth
                        value={picked ? String(picked.id) : ""}
                        onChange={(e) => pickLitter(e.target.value)}
                        helperText="En vald kull fyller i födelsedatum, far och antal."
                      >
                        <MenuItem value="">Annan kull</MenuItem>
                        {litters.map((l) => (
                          <MenuItem
                            key={l.id}
                            value={String(l.id)}
                            disabled={!!l.registration_closed}
                          >
                            {litterLabel(l)}
                            {l.registration_closed &&
                              ` (${t(l.registration_closed === "no_litter_number" ? "individual.registration.noLitterNumber" : "individual.registration.litterFull")})`}
                          </MenuItem>
                        ))}
                      </TextField>
                    </Field>
                  )}
                </div>
                {number("father", "Far")}
              </div>
              {text("birth_date", "Födelsedatum", {
                required: true,
                type: "date",
                slotProps: { inputLabel: { shrink: true } },
              })}
              {paperNumberBoxes}
              {text("litter_size", "Antal födda", {
                type: "number",
                slotProps: { htmlInput: { min: 1 } },
              })}
              {text("litter_size6w", "Levande i kullen efter 6 veckor", {
                type: "number",
                slotProps: { htmlInput: { min: 1 } },
                required: !!picked?.preliminary,
                helperText: picked?.preliminary
                  ? "Kullens antal är preliminärt. Skriv antalet som står på intyget."
                  : variant === "member" && !picked
                    ? COUNT_LEFT_EMPTY // a new litter's empty count is the count born, preliminary (as Lägg till kull)
                    : "Står inte alltid på intyget.",
              })}
              {onWhere && (
                <Field wide>
                  <fieldset className={report.choiceSet}>
                    <legend className={report.label}>Var är kaninen nu?</legend>
                    <div className={report.choices}>
                      {WHERE.map(([value, label]) => (
                        <label key={value} className={report.choice}>
                          <input
                            type="radio"
                            name="where"
                            checked={where === value}
                            onChange={() => onWhere(value)}
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </Field>
              )}
            </>
          )}
        </div>
      )}

      {afterFields}

      {formError && (
        <p role="alert" className={styles.error}>
          {formError}
        </p>
      )}
      {orderRefused && explainLitter && !linked && (
        <RenumberExplanation litter={explainLitter} inbox={!member} />
      )}
      {errors.paper_number && <p className={styles.muted}>{conflictHint}</p>}
      <div className={styles.submitRow}>
        <button
          type="submit"
          className="sb-btn"
          disabled={!canSave || pending}
          onClick={(e) => {
            if (beforeSubmit && !beforeSubmit()) e.preventDefault();
          }}
        >
          {pending ? "Sparar…" : submitLabel}
        </button>
        {typeof buttons === "function" ? buttons(pending) : buttons}
      </div>
      {footer}

      {conflict && canSave && conflict.about === JSON.stringify(form) && (
        <NumberConflictDialog
          check={conflict.check}
          litter={explainLitter}
          inbox={!member}
          linked={linked}
          isSaving={pending}
          onUseStambokenNumber={() =>
            submit({
              expected_number: conflict.check.stamboken_number,
              choice: "use_stamboken_number",
            })
          }
          onClose={() => setConflict(null)}
        />
      )}
    </form>
  );
}
