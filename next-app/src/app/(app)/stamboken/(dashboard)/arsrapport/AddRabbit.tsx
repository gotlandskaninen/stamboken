"use client";

import React from "react";
import { useBackStep } from "@/hooks/useBackStep";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { MarkDead, useMarkDead } from "@/components/herd/MarkDead";
import { markDeadOf } from "@/lib/markDead";
import type { Mode } from "@/lib/mode";
import type { IndividualSearch } from "@/components/herd/IndividualAutocomplete";
import {
  RegisterFromCertificate,
  type Lookup,
  type Parent,
  type SaveResult,
  type Where,
} from "@/components/register/RegisterFromCertificate";
import { initialCertForm, type CertForm } from "../inkorg/lib";
import { PhotoThumb } from "@/components/register/PhotoThumb";
import { prepare } from "../inskick/ny/prepare";
import { MAX_BYTES } from "@/lib/inkorg";
import {
  findRabbit,
  getFormSetup,
  registerRabbit,
  checkNumber,
  uploadPhoto,
  type Registered,
} from "./rabbitActions";
import { useLeaveWarning } from "./useLeaveWarning";
import { ReportWatch, reportError } from "./reportError";
import type { ParentSex } from "./lib";
import styles from "./arsrapport.module.css";

export const MISSING_RABBIT = "Lägg till en kanin som saknas";
export const ADD_FROM_CERTIFICATE = `Saknas en kanin? Välj ${MISSING_RABBIT}.`;
export const RABBIT_SAVED =
  "Kaninen är registrerad i Stamboken nu. Den finns kvar även om du drar tillbaka rapporten.";
export { MAX_BYTES }; // PurchaseDialog reads it from here
export const PHOTO_FIRST = "Ladda upp fotot av intyget först.";
const PHOTO_SENDING = "Fotot laddas upp. Spara när det är klart.";
const INTRO: Record<Parent, string> = {
  mother:
    "Du lägger nu till modern från hennes intyg. När du har sparat henne kommer du tillbaka till ungen.",
  father:
    "Du lägger nu till fadern från hans intyg. När du har sparat honom kommer du tillbaka till ungen.",
};

type Photo = {
  status: "tom" | "skickar" | "klar" | "fel";
  item_id?: number;
  error?: React.ReactNode;
};
// One rabbit's form, by its own id. The kit is first; a parent added from its form (`of`: the kit's id) lies above
// it until saved or cancelled.
type Draft = {
  id: number;
  form: CertForm;
  rex?: boolean;
  where: Where | null;
  photo: Photo;
  saveError?: React.ReactNode;
  parent?: Parent;
  of?: number;
  file?: File; // the downscaled photo, for "Försök igen"; in memory only
};
// "Spara som utkast": what is kept in the browser. Never a photo or anything that names one.
type Stored = {
  saved_at: number;
  drafts: Pick<Draft, "id" | "form" | "rex" | "where" | "parent" | "of">[];
};

const blank = (
  id: number,
  parent?: Parent,
  number = "",
  of?: number,
): Draft => ({
  id,
  form: {
    ...initialCertForm(null),
    paper_number: number,
    sex: parent === "mother" ? "female" : parent === "father" ? "male" : "",
  },
  where: null,
  photo: { status: "tom" },
  ...(parent ? { parent, of } : {}),
});

export const DRAFT_DAYS = 7;
// The demo is a copy of production with the same accounts and codes, in the same browser: the environment is in it
export const draftKey = (
  env: Mode,
  actor: string,
  herd: string,
  year: number,
) => `arsrapport:kanin:${env}:${actor}:${herd}:${year}`;

// The round has closed (#303): the drafts saved through the personal link are of no more use. An account's stay.
export function dropLinkDrafts(herd: string, year: number) {
  try {
    for (const key of Object.keys(localStorage))
      if (
        key.startsWith("arsrapport:kanin:prod:code-") &&
        key.split("#")[0].endsWith(`:${herd}:${year}`)
      )
        localStorage.removeItem(key);
  } catch {
    // a blocked storage holds no draft
  }
}

// A draft saved more than DRAFT_DAYS ago is gone, as is one that cannot be read.
function readDrafts(
  key: string,
  migrate?: { number: string; to: string },
): Draft[] | null {
  try {
    const stored: Stored | null = JSON.parse(
      localStorage.getItem(key) ?? "null",
    );
    if (!stored || !Array.isArray(stored.drafts) || !stored.drafts.length)
      return null;
    if (Date.now() - stored.saved_at > DRAFT_DAYS * 24 * 3600 * 1000) {
      localStorage.removeItem(key);
      return null;
    }
    if (migrate) {
      const form = stored.drafts[0].form;
      if (form.paper_number?.trim().toUpperCase() !== migrate.number)
        return null;
      form.paper_number = migrate.number;
      localStorage.setItem(migrate.to, JSON.stringify(stored));
      localStorage.removeItem(key);
    }
    return stored.drafts.map((d) => ({
      ...d,
      // an older draft may hold "unknown": no sex chosen now
      form: {
        ...initialCertForm(null), // a draft from before a field existed lacks it
        ...d.form,
        sex: d.form.sex === "male" || d.form.sex === "female" ? d.form.sex : "",
      },
      photo: { status: "tom" },
    }));
  } catch {
    return null;
  }
}
function writeDrafts(key: string, drafts: Draft[] | null) {
  try {
    if (drafts === null) return localStorage.removeItem(key);
    const stored: Stored = {
      saved_at: Date.now(),
      drafts: drafts.map(({ id, form, rex, where, parent, of }) => ({
        id,
        form,
        rex,
        where,
        ...(parent ? { parent, of } : {}),
      })),
    };
    localStorage.setItem(key, JSON.stringify(stored));
  } catch {
    // a full or blocked storage: the form still works, only the copy is lost
  }
}

/**
 * Registering a rabbit born in this herd: the certificate's photo first,
 * sent while the form is filled in, then the shared registration form. A
 * missing mother or father is added from her or his own certificate, and the
 * kit's form comes back afterwards. Back closes the dialog (it is one entry in
 * the browser's history) and first asks "Spara som utkast eller släng?" once
 * something is typed. Only that choice keeps anything in the browser, for this
 * actor in this environment and for DRAFT_DAYS, and never the photo.
 */
export function AddRabbitDialog({
  herd,
  year,
  env,
  initialNumber,
  search,
  onClose,
}: {
  herd: string;
  year: number;
  env?: Mode; // undefined: the personal link
  initialNumber?: string;
  search: (text: string, sex: ParentSex) => ReturnType<IndividualSearch>;
  /** On closing: the rabbits registered meanwhile, each with "var är kaninen nu". */
  onClose: (registered: [Registered, Where | null][]) => void;
}) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down("sm"));
  const ids = React.useRef(1); // draft ids and upload attempts, never reused while the dialog is open
  const nextId = () => ++ids.current;
  const [stack, setStack] = React.useState<Draft[]>(() => [
    blank(1, undefined, initialNumber),
  ]);
  const [touched, setTouched] = React.useState(false);
  const [restored, setRestored] = React.useState(false);
  const [ask, setAsk] = React.useState(false);
  // A registration in progress: set outside React's transition, so a close or a cancel sees it at once
  const committing = React.useRef(false);
  const watch = React.useContext(ReportWatch);
  const [colors, setColors] = React.useState<string[]>([]);
  const [key, setKey] = React.useState<string | null>(null); // known once the server has said who the actor is
  const top = stack[stack.length - 1];
  // an uploaded photo is held, not sent, until Spara registers the rabbit
  const unsentPhoto = stack.some((d) => d.photo.status === "klar");
  useLeaveWarning(unsentPhoto);

  // The colours, and a draft this actor saved, put back if nothing is typed yet.
  const touchedRef = React.useRef(touched);
  React.useEffect(() => {
    touchedRef.current = touched;
  });
  React.useEffect(() => {
    let cancelled = false;
    getFormSetup(herd, year, env)
      .then((r) => {
        if (cancelled || !r.ok) return;
        setColors(r.data.farger);
        const actorKey = draftKey(env ?? "prod", r.data.aktor, herd, year); // the link is production's
        const key = initialNumber ? `${actorKey}#${initialNumber}` : actorKey;
        setKey(key);
        const drafts =
          readDrafts(key) ??
          (initialNumber
            ? readDrafts(actorKey, { number: initialNumber, to: key })
            : null);
        if (drafts && !touchedRef.current) {
          ids.current = Math.max(ids.current, ...drafts.map((d) => d.id));
          setStack(drafts);
          setTouched(true);
          setRestored(true);
        }
      })
      .catch(() => undefined); // free text then, and no draft
    return () => {
      cancelled = true;
    };
  }, [herd, year, env, initialNumber]);

  // Back closes the dialog, and asks as Stäng does
  const registered = React.useRef<[Registered, Where | null][]>([]);
  const done = () => onClose(registered.current);
  const leaveStep = useBackStep(() => {
    if (committing.current) return true; // Back waits for the registration, as Stäng does
    if (touchedRef.current) {
      setAsk(true);
      return true;
    }
    done();
    return false;
  });
  const leave = () => {
    leaveStep();
    done();
  };
  // Not while a registration commits: its answer decides what the dialog shows next.
  const requestClose = () => {
    if (committing.current) return;
    if (touched) setAsk(true);
    else leave();
  };

  // Spara without an uploaded photo: said at the photo field, which takes the focus (the draft it was said for).
  const photoInput = React.useRef<HTMLInputElement>(null);
  const [askedPhoto, setAskedPhoto] = React.useState<number | null>(null);
  const [photoFocus, setPhotoFocus] = React.useState(0); // after the render that shows the photo's button
  React.useEffect(() => {
    if (!photoFocus) return;
    photoInput.current?.scrollIntoView?.({ block: "center" });
    photoInput.current?.focus();
  }, [photoFocus]);
  const photoReady = () => {
    if (top.photo.status === "klar") return true;
    setAskedPhoto(top.id);
    setPhotoFocus((n) => n + 1);
    return false;
  };
  const photoAsk =
    askedPhoto !== top.id
      ? null
      : top.photo.status === "tom"
        ? PHOTO_FIRST
        : top.photo.status === "skickar"
          ? PHOTO_SENDING
          : null; // "fel" says its own error there

  const updateDraft = (id: number, change: (d: Draft) => Draft) =>
    setStack((s) => s.map((d) => (d.id === id ? change(d) : d)));
  const touch = () => setTouched(true);

  // Only the photo is sent again: what was typed stays (Review Focus 4). A draft's latest attempt starts when its
  // photo is chosen, before it is prepared: an earlier photo still being prepared is not sent, and an earlier
  // upload's answer is dropped. A cancelled form has no draft to answer.
  const latest = React.useRef(new Map<number, number>());
  const begin = (draftId: number) => {
    const attempt = nextId();
    latest.current.set(draftId, attempt);
    updateDraft(draftId, (d) => ({
      ...d,
      photo: { status: "skickar" },
    }));
    return attempt;
  };
  const send = async (draftId: number, file: File, attempt: number) => {
    updateDraft(draftId, (d) => ({ ...d, file }));
    let photo: Photo;
    if (file.size > MAX_BYTES) {
      photo = { status: "fel", error: "Filen är för stor. Max 25 MB." };
    } else {
      const data = new FormData();
      data.set("file", file);
      try {
        const res = watch(await uploadPhoto(herd, year, data, env));
        photo = res.ok
          ? { status: "klar", item_id: res.data.item_id }
          : {
              status: "fel",
              error: reportError("Fotot", "laddas upp", res.problem),
            };
      } catch {
        photo = { status: "fel", error: "Uppladdningen avbröts. Försök igen." };
      }
    }
    if (latest.current.get(draftId) === attempt)
      updateDraft(draftId, (d) => ({ ...d, photo }));
  };
  const pick = async (file: File | undefined) => {
    if (!file) return;
    touch();
    const draftId = top.id;
    const attempt = begin(draftId);
    const prepared = await prepare(file);
    if (latest.current.get(draftId) === attempt)
      send(draftId, prepared, attempt);
  };

  const lookup: Lookup = React.useCallback(
    (number) => findRabbit(herd, year, number, env),
    [herd, year, env],
  );
  const searchParents = React.useMemo<Record<Parent, IndividualSearch>>(
    () => ({
      mother: (text) => search(text, "female"),
      father: (text) => search(text, "male"),
    }),
    [search],
  );
  const check = React.useCallback(
    (body: Record<string, unknown>) => checkNumber(herd, year, body, env),
    [herd, year, env],
  );

  // #931: told for this draft's litter, count and number
  const { paper_number, mother, father, birth_date, litter_size6w } = top.form;
  const markDead = useMarkDead(
    JSON.stringify([
      top.id,
      [paper_number, mother, father, birth_date, litter_size6w],
    ]),
  );
  const save = async (
    payload: Record<string, unknown>,
  ): Promise<SaveResult> => {
    const draft = top;
    updateDraft(draft.id, (d) => ({ ...d, saveError: null }));
    committing.current = true;
    let res;
    try {
      res = watch(
        await registerRabbit(
          herd,
          year,
          {
            ...payload,
            item_id: draft.photo.item_id ?? null,
            ...markDead.body,
          },
          env,
        ),
      );
    } catch {
      return {
        ok: false,
        problem: {
          status: 502,
          title: "Bad Gateway",
          detail: "Det gick inte att nå servern. Försök igen.",
        },
      };
    } finally {
      committing.current = false;
    }
    if (!res.ok && res.problem.extensions?.field === "photo") {
      // gone (purged a day after it came in) or not this session's: chosen again, at the photo field
      const photo: Photo = {
        status: "fel",
        error: reportError("Fotot", "laddas upp", res.problem),
      };
      updateDraft(draft.id, (d) => ({ ...d, photo }));
      setPhotoFocus((n) => n + 1);
      return { ok: false, problem: null };
    }
    const told = res.ok ? null : markDeadOf(res.problem);
    if (told && !res.ok) {
      markDead.tell(told);
      const changed = res.problem.status === 409; // since it was told
      return { ok: false, problem: changed ? res.problem : null };
    }
    if (!res.ok) {
      const error = reportError("Kaninen", "sparas", res.problem);
      if (typeof error === "string" || res.problem.title === "number_conflict")
        return res;
      updateDraft(draft.id, (d) => ({ ...d, saveError: error }));
      return { ok: false, problem: null };
    }
    registered.current.push([res.data, draft.where]);
    if (draft.parent) {
      // the parent is in: back to the kit's form, with the parent's number as Stamboken gave it
      const parent = draft.parent;
      setStack((s) =>
        s
          .filter((d) => d.id !== draft.id)
          .map((d) =>
            d.id === draft.of
              ? { ...d, form: { ...d.form, [parent]: res.data.number } }
              : d,
          ),
      );
      return { ok: true };
    }
    if (key) writeDrafts(key, null);
    setTouched(false);
    touchedRef.current = false;
    leave();
    return { ok: true };
  };

  const fileInput = (
    props: React.InputHTMLAttributes<HTMLInputElement> & {
      ref?: React.Ref<HTMLInputElement>;
    },
  ) => (
    <input
      type="file"
      accept="image/*,.heic,.pdf"
      className={styles.srOnly}
      onChange={(e) => {
        pick(e.target.files?.[0]);
        e.target.value = "";
      }}
      {...props}
    />
  );
  const photo = (
    <div className={styles.detail}>
      {top.photo.status === "klar" && top.file ? (
        <div className={styles.photoDone}>
          <PhotoThumb file={top.file} />
          <label
            className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.photoPick}`}
          >
            Byt foto
            {fileInput({})}
          </label>
        </div>
      ) : (
        <div className={styles.line}>
          <label className={`sb-btn ${styles.btn} ${styles.photoPick}`}>
            Ta foto av intyget
            {/* the camera at once on a phone; a computer gets its file chooser */}
            {fileInput({
              ref: photoInput,
              accept: "image/*",
              capture: "environment",
              "aria-invalid": !!photoAsk,
              "aria-describedby": photoAsk ? "kanin-photo-ask" : undefined,
            })}
          </label>
          <label
            className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.photoPick}`}
          >
            Välj en fil
            {fileInput({})}
          </label>
        </div>
      )}
      {photoAsk && (
        <p id="kanin-photo-ask" className={styles.errorText} role="alert">
          {photoAsk}
        </p>
      )}
      <p className={styles.meta}>Fotot laddas upp medan du fyller i resten.</p>
      {restored && top.photo.status === "tom" && (
        <p className={styles.meta} role="status">
          Utkastet är tillbaka. Ladda upp fotot av intyget igen.
        </p>
      )}
      {top.photo.status === "skickar" && (
        <LinearProgress aria-label="Fotot laddas upp" />
      )}
      {top.photo.status === "klar" && (
        <p className={styles.meta} role="status">
          Fotot är uppladdat.
        </p>
      )}
      {top.photo.status === "fel" && (
        <p className={styles.errorText} role="alert">
          {top.photo.error}{" "}
          {top.file && (
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              onClick={() => send(top.id, top.file!, begin(top.id))}
            >
              Ladda upp fotot igen
            </button>
          )}
        </p>
      )}
    </div>
  );

  return (
    <Dialog
      open
      onClose={requestClose}
      fullScreen={mobile}
      fullWidth
      maxWidth="md"
      aria-labelledby="kanin-title"
    >
      <DialogTitle id="kanin-title" sx={{ pr: 6 }}>
        Registrera kanin från intyget
        <IconButton
          aria-label="Stäng"
          onClick={requestClose}
          sx={{ position: "absolute", right: 8, top: 8 }}
        >
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers={mobile}>
        {ask ? (
          <div role="alertdialog" aria-label="Spara som utkast eller släng?">
            <p>Spara som utkast eller släng?</p>
            {unsentPhoto && (
              <p className={styles.meta}>
                Fotot är inte inskickat. Utkastet sparar inte fotot, så du
                väljer det igen.
              </p>
            )}
            <div className={styles.detail}>
              <button
                type="button"
                className={`sb-btn ${styles.btn}`}
                onClick={() => {
                  if (committing.current) return;
                  if (key) writeDrafts(key, stack);
                  leave();
                }}
              >
                Spara som utkast
              </button>{" "}
              <button
                type="button"
                className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                onClick={() => {
                  if (committing.current) return;
                  if (key) writeDrafts(key, null);
                  leave();
                }}
              >
                Släng
              </button>{" "}
              <button
                type="button"
                className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                onClick={() => setAsk(false)}
              >
                Fortsätt fylla i
              </button>
            </div>
          </div>
        ) : (
          <>
            {top.parent && <p className={styles.meta}>{INTRO[top.parent]}</p>}
            {top.saveError && (
              <p className={styles.errorText} role="alert">
                {top.saveError}
              </p>
            )}
            <RegisterFromCertificate
              key={top.id}
              mode="ny_kanin"
              variant="member"
              herd={herd}
              form={top.form}
              rex={top.rex}
              onRexChange={(rex) => {
                touch();
                updateDraft(top.id, (d) => ({ ...d, rex }));
              }}
              onChange={(field, value) => {
                touch();
                updateDraft(top.id, (d) => ({
                  ...d,
                  form: { ...d.form, [field]: value },
                }));
              }}
              colors={colors}
              lookup={lookup}
              searchParents={searchParents}
              checkNumber={check}
              onSave={save}
              // Spara is not greyed out here: the browser asks for one kit, as for the other required fields
              canSave={markDead.ready || markDead.offer?.count === 1}
              afterFields={
                markDead.offer && (
                  <MarkDead
                    offer={markDead.offer}
                    chosen={markDead.chosen}
                    onChange={markDead.setChosen}
                    button="Spara"
                  />
                )
              }
              beforeSubmit={photoReady}
              submitLabel="Spara"
              conflictHint="Kontrollera att du har skrivit av numret rätt. Stämmer det med intyget, kontakta genbanksansvarig, så reder vi ut det."
              photo={photo}
              where={top.where}
              onWhere={(where) => {
                touch();
                updateDraft(top.id, (d) => ({ ...d, where }));
              }}
              onAddParent={(parent, number) => {
                touch();
                setStack((s) => [
                  ...s,
                  blank(nextId(), parent, number, top.id),
                ]);
              }}
              buttons={(saving) => (
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  disabled={saving}
                  onClick={() => {
                    if (committing.current) return;
                    if (top.parent)
                      setStack((s) => s.filter((d) => d.id !== top.id));
                    else requestClose();
                  }}
                >
                  Avbryt
                </button>
              )}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AddRabbitPrompt({
  lead,
  saved,
  onOpen,
}: {
  lead: boolean;
  saved: boolean;
  onOpen: () => void;
}) {
  return (
    <>
      <p className={styles.line} style={{ margin: 0 }}>
        {lead && <span>Saknas en kanin?</span>}
        <button
          type="button"
          className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
          onClick={onOpen}
        >
          {MISSING_RABBIT}
        </button>
      </p>
      {saved && <p role="status">{RABBIT_SAVED}</p>}
    </>
  );
}
