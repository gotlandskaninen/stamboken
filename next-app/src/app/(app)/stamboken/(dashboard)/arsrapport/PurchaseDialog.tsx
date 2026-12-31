"use client";

import React from "react";
import {
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { IndividualAutocomplete } from "@/components/herd/IndividualAutocomplete";
import type { PaginatedIndividualItem } from "@/redux/api/apiSlice";
import type { getGenebankHerds } from "../individ/[number]/actions";
import type { ActionResult } from "../inkorg/actions";
import {
  BEVIS_FROM_YEAR,
  INDIVIDUAL_NUMBER_PATTERN,
  PROPOSED_TEXT,
  PURCHASE_SENT_TEXT,
  REQUEST_ESCALATED_TEXT,
  requestSentText,
  todayStockholm,
  type PurchaseBody,
  type PurchaseNotice,
  type PurchasePhotosBody,
  type PurchaseRabbit,
  type PurchaseRequestBody,
} from "./lib";
import { HerdPicker } from "./SoldDialog";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import { PhotoThumb } from "@/components/register/PhotoThumb";
import { MAX_BYTES, MISSING_RABBIT } from "./AddRabbit";
import { prepare } from "../inskick/ny/prepare";
import {
  TranscriptionFields,
  withoutNumber,
  writtenReading,
  type CertificateCheck,
  type Reading,
} from "../inskick/ny/TranscriptionFields";
import type { ColorOption } from "../min-besattning/actions";
import { useLeaveWarning } from "./useLeaveWarning";
import { reportError } from "./reportError";
import styles from "./arsrapport.module.css";
import { BackDialog } from "@/components/BackDialog";

export type Photo = {
  status: "tom" | "skickar" | "klar" | "fel";
  document_id?: number;
  error?: React.ReactNode;
  docType?: "bevis" | "intyg"; // what the photo shows, chosen once it is uploaded
  file?: File; // the uploaded copy, shown to the member; in memory only
};
const EMPTY: Photo = { status: "tom" };
const PHOTO_TYPE_TEXT =
  "Välj om fotot visar försäljningsbeviset eller intyget.";
// S7: a number Stamboken lacks. The buyer sends the photos; the genebank manager registers the rabbit.
export const NOT_IN_STAMBOKEN_TEXT =
  "Kaninen finns inte i Stamboken än. Skicka foto av intyget, och av försäljningsbeviset om du har det. Genbanksansvarig registrerar kaninen och för över den till dig.";
export const PHOTOS_SENT_TEXT =
  "Fotona är skickade till genbanksansvarig. Kaninen kommer in i din besättning när den är registrerad och överförd.";
const PHOTO_REQUIRED_TEXT = "Ladda upp ett foto av intyget.";
const SELECT_OR_ENTER_NUMBER =
  "Välj en kanin i listan eller skriv hela numret från intyget.";
// The number first: a typo is corrected before any photo is asked for.
export const notInStamboken = (number: string) =>
  `${number} finns inte i Stamboken. Stämmer numret?`;
// #542: a rabbit the seller cannot be asked about (dead or without a certificate) goes to genbanksansvarig.
// the seller cannot be asked: the notice to genbanksansvarig instead (#542)
const CANNOT_ASK = ["dod", "utan_intyg", "foreslagen_annan"];
export const NOTICE_INSTEAD_TEXT =
  "Skicka en anmälan till genbanksansvarig i stället. Välj säljarens besättning och datum.";

export type Upload = (
  data: FormData,
  purpose: "kop" | "inskick",
) => Promise<ActionResult<{ item_id: number; document_id: number }>>; // the report's photo upload (4b)

interface Props {
  open: boolean;
  year: number;
  genebankId: number;
  colors?: ColorOption[];
  check?: CertificateCheck;
  ownHerd: string;
  canNotify: boolean;
  onRegister?: (number: string) => void; // available when the report allows registration
  loadHerds: typeof getGenebankHerds; // as SoldDialog gets it; the link's own list behind the link
  send: (body: PurchaseBody) => Promise<ActionResult<PurchaseNotice>>; // to genbanksansvarig
  find: (number: string) => Promise<ActionResult<PurchaseRabbit>>; // #542: before the köpbegäran
  search: (text: string) => Promise<PaginatedIndividualItem[]>;
  request: (
    body: PurchaseRequestBody,
  ) => Promise<ActionResult<{ id: number; escalated: boolean }>>;
  sendPhotos: (
    body: PurchasePhotosBody,
  ) => Promise<ActionResult<PurchaseNotice>>;
  upload: Upload;
  onSent: () => void;
  onClose: () => void;
}

// One photo through the report's upload, and what it shows.
export function PhotoField({
  label,
  typeLabel,
  purpose,
  upload,
  disabled,
  photo,
  onChange,
}: {
  label: string;
  typeLabel?: string;
  purpose: "kop" | "inskick";
  upload: Upload;
  disabled: boolean;
  photo: Photo;
  onChange: React.Dispatch<React.SetStateAction<Photo>>;
}) {
  const name = React.useId();

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const sending: Photo = { status: "skickar" };
    onChange(sending);
    let next: Photo;
    try {
      const prepared = await prepare(file);
      if (prepared.size > MAX_BYTES)
        next = { status: "fel", error: "Filen är för stor. Max 25 MB." };
      else {
        const data = new FormData();
        data.set("file", prepared);
        const res = await upload(data, purpose);
        next = res.ok
          ? {
              status: "klar",
              document_id: res.data.document_id,
              docType: typeLabel ? undefined : "intyg",
              file: prepared,
            }
          : {
              status: "fel",
              error: reportError("Fotot", "laddas upp", res.problem),
            };
      }
    } catch {
      next = { status: "fel", error: "Uppladdningen avbröts. Försök igen." };
    }
    // a newer photo drops an earlier one's answer, also when this field was unmounted in between
    onChange((now) => (now === sending ? next : now));
  };

  return (
    <>
      {/* a button, as in Lägg till kanin: the browser's own field says no file is chosen once it is cleared */}
      <div className={styles.label}>
        <span id={`${name}-falt`} style={{ display: "block" }}>
          {label}
        </span>
        <label
          className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.photoPick}`}
        >
          <span id={`${name}-knapp`}>
            {photo.status === "klar" ? "Byt foto" : "Välj foto"}
          </span>
          <input
            type="file"
            accept="image/*,.heic,.pdf"
            className={styles.srOnly}
            aria-labelledby={`${name}-knapp ${name}-falt`}
            disabled={disabled}
            onChange={(e) => {
              pick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {photo.status === "skickar" && (
        <LinearProgress aria-label="Fotot laddas upp" />
      )}
      {photo.status === "fel" && (
        <p className={styles.errorText} role="alert">
          {photo.error}
        </p>
      )}
      {photo.status === "klar" && (
        <>
          <p className={styles.meta} role="status">
            Fotot är uppladdat.
          </p>
          {photo.file && (
            <PhotoThumb file={photo.file} alt={`Uppladdat: ${label}`} />
          )}
          {typeLabel && (
            <div
              className={styles.choices}
              role="radiogroup"
              aria-label={typeLabel}
            >
              <label className={styles.choice}>
                <input
                  type="radio"
                  name={name}
                  checked={photo.docType === "bevis"}
                  onChange={() => onChange({ ...photo, docType: "bevis" })}
                />
                <span>Försäljningsbevis</span>
              </label>
              <label className={styles.choice}>
                <input
                  type="radio"
                  name={name}
                  checked={photo.docType === "intyg"}
                  onChange={() => onChange({ ...photo, docType: "intyg" })}
                />
                <span>Intyg</span>
              </label>
            </div>
          )}
        </>
      )}
    </>
  );
}

// Look up the number before asking for a registration, a purchase request or photos.
function Body({
  year,
  genebankId,
  colors,
  check,
  ownHerd,
  canNotify,
  onRegister,
  loadHerds,
  send,
  find,
  search,
  request,
  sendPhotos,
  upload,
  onSent,
  onClose,
}: Props) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down("sm"));
  const [number, setNumber] = React.useState("");
  const numberField = React.useRef<HTMLInputElement>(null);
  const [outside, setOutside] = React.useState(false);
  const [code, setCode] = React.useState("");
  const [date, setDate] = React.useState("");
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [refused, setRefused] = React.useState<React.ReactNode>(null);
  const [registerNumber, setRegisterNumber] = React.useState<string | null>(
    null,
  );
  const [missing, setMissing] = React.useState(false); // the number is not in Stamboken: photos to the queue (S7)
  const [found, setFound] = React.useState<PurchaseRabbit | null>(null); // #542: asked of found.herd
  const [cannotAsk, setCannotAsk] = React.useState<string | null>(null); // why not: a notice instead
  const notice = missing || cannotAsk !== null; // the form to genbanksansvarig
  const purchaseClosed = !canNotify && (found !== null || notice);
  const [sent, setSent] = React.useState<string | null>(null); // what was sent, in words
  const [photo, setPhoto] = React.useState<Photo>(EMPTY); // the notice's
  const [photos, setPhotos] = React.useState<Photo[]>([EMPTY, EMPTY]); // the certificate's and the proof's
  // #756: what is written off each photo, when it shows a certificate; a new photo keeps it
  const [reads, setReads] = React.useState<(Reading | undefined)[]>([]);
  const setPhotoAt = (i: number) => (p: React.SetStateAction<Photo>) =>
    setPhotos((all) =>
      all.map((old, k) =>
        k !== i ? old : typeof p === "function" ? p(old) : p,
      ),
    );
  const prefill = { genbanksnr: number.trim().toUpperCase() };
  // reads[0] and [1] are the two photos of a rabbit Stamboken lacks, reads[2] the notice's
  const transcription = (i: number, shown: Photo, label: string) =>
    (shown.status === "klar" && (!allowBevis || shown.docType === "intyg") && (
      <TranscriptionFields
        label={label}
        pdf={shown.file?.type === "application/pdf"}
        value={reads[i]}
        prefill={prefill}
        colors={colors}
        check={check}
        disabled={busy}
        onChange={(next) =>
          setReads((all) => {
            const out = [...all];
            out[i] = next;
            return out;
          })
        }
      />
    )) ||
    null;
  const today = todayStockholm();
  const last = `${year}-12-31` < today ? `${year}-12-31` : today;
  const allowBevis = year >= BEVIS_FROM_YEAR;
  const uploaded = photos.filter((p) => p.status === "klar");
  const uploading = [photo, ...photos].some((p) => p.status === "skickar");
  // An uploaded photo is held, not sent, until the notice is. One on its way or one that failed counts too: Byt
  // foto keeps what was written off the old one.
  const unsent = !sent && [photo, ...photos].some((p) => p.status !== "tom");
  // what is typed, with or without a photo: Back, Escape and a click outside ask about it too
  const typed =
    !sent && (number.trim() !== "" || outside || code !== "" || date !== "");
  const [asking, setAsking] = React.useState(false);
  useLeaveWarning(unsent);
  const close = () => (unsent ? setAsking(true) : onClose());
  const changeNumber = (text: string) => {
    setNumber(text);
    setRefused(null);
    setRegisterNumber(null);
    setMissing(false);
    setFound(null);
    setCannotAsk(null);
    setReads((all) => all.map(withoutNumber));
  };
  const validNumber = INDIVIDUAL_NUMBER_PATTERN.test(number.trim());
  const problem =
    (!number.trim() && "Skriv kaninens nummer.") ||
    (!validNumber && SELECT_OR_ENTER_NUMBER) ||
    (notice &&
      !outside &&
      !code &&
      "Välj en besättning i genbanken, eller Utanför genbanken.") ||
    ((found || notice) && !date && "Välj säljdatum.") ||
    (missing && uploaded.length === 0 && PHOTO_REQUIRED_TEXT) ||
    (notice &&
      allowBevis &&
      (missing
        ? uploaded.some((p) => !p.docType)
        : photo.status === "klar" && !photo.docType) &&
      PHOTO_TYPE_TEXT) ||
    null;

  const submit = async () => {
    setTried(true);
    if (problem || busy || uploading || purchaseClosed) return;
    setBusy(true);
    setRefused(null);
    setRegisterNumber(null);
    const fields = {
      number: number.trim(),
      from_herd: outside ? "utanfor" : code,
      date,
    };
    try {
      if (!found && !notice) {
        const res = await find(number.trim());
        const why = res.ok ? null : res.problem.extensions?.code;
        const certificateNumber = number.trim().toUpperCase();
        const bornHere =
          certificateNumber.split("-", 1)[0].trim() ===
          ownHerd.trim().toUpperCase();
        if (res.ok) setFound(res.data);
        else if (why === "inte_i_stamboken") {
          if (!bornHere) setMissing(true);
          else if (onRegister) onRegister(certificateNumber);
          else
            setRefused("Kontakta genbanksansvarig för att registrera kaninen.");
        } else if (CANNOT_ASK.includes(String(why)))
          setCannotAsk(res.problem.detail ?? "");
        else {
          setRefused(reportError("Kaninen", "hämtas", res.problem));
          // The lookup's uncoded 409 means the herd already holds this rabbit.
          if (bornHere && res.problem.status === 409 && !why)
            setRegisterNumber(certificateNumber);
        }
        setTried(false); // the next step's fields are asked for, not yet missing
        return;
      }
      if (found) {
        const res = await request({
          number: found.number,
          seller: found.herd,
          date,
        });
        const why = res.ok ? null : res.problem.extensions?.code;
        if (res.ok) {
          setSent(
            res.data.escalated
              ? REQUEST_ESCALATED_TEXT
              : requestSentText(found.herd),
          );
          onSent();
        } else if (why === "foreslagen") setSent(PROPOSED_TEXT);
        else if (CANNOT_ASK.includes(String(why))) {
          setFound(null);
          setCannotAsk(res.problem.detail ?? "");
        } else setRefused(reportError("Begäran", "skickas", res.problem));
        return;
      }
      if (missing) {
        const res = await sendPhotos({
          ...fields,
          documents: photos.flatMap((p, i) => {
            if (p.status !== "klar") return [];
            const written =
              p.docType === "intyg" && writtenReading(reads[i], prefill);
            return [
              {
                id: p.document_id!,
                doc_type: p.docType!,
                ...(written ? { transcription: written } : {}),
              },
            ];
          }),
        });
        if (res.ok) {
          setSent(PHOTOS_SENT_TEXT);
          onSent();
        } else if (res.problem.extensions?.field === "photo")
          setPhotos([
            {
              status: "fel",
              error: reportError("Fotot", "laddas upp", res.problem),
            },
            EMPTY,
          ]);
        // chosen again
        else setRefused(reportError("Fotona", "skickas", res.problem));
        return;
      }
      const written =
        photo.docType === "intyg" && writtenReading(reads[2], prefill);
      const res = await send({
        ...fields,
        ...(photo.status === "klar" && photo.docType
          ? {
              document_id: photo.document_id,
              doc_type: photo.docType,
              ...(written ? { transcription: written } : {}),
            }
          : {}),
      });
      if (res.ok) {
        setSent(PURCHASE_SENT_TEXT);
        onSent();
      } else if (res.problem.extensions?.code === "inte_i_stamboken") {
        setMissing(true);
        setTried(false); // the photos are asked for, not yet missing
        if (photo.status === "klar") {
          // the photo already uploaded is sent with the others, with what it shows, not left held
          const slot = photos.findIndex((p) => p.status === "tom");
          setPhotos((all) => all.map((p, k) => (k === slot ? photo : p)));
          // what was written off it follows it
          setReads((all) => {
            const out = [...all];
            out[slot] = all[2];
            return out;
          });
          setPhoto(EMPTY);
        }
      } else if (res.problem.extensions?.field === "photo")
        setPhoto({
          status: "fel",
          error: reportError("Fotot", "laddas upp", res.problem),
        });
      // chosen again
      else setRefused(reportError("Köpanmälan", "skickas", res.problem));
    } catch {
      setRefused("Det gick inte att nå servern. Försök igen.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <BackDialog
      open
      busy={busy}
      dirty={unsent || typed}
      onAsk={() => setAsking(true)}
      onClose={onClose}
      fullScreen={mobile}
      fullWidth
      maxWidth="sm"
      aria-labelledby="purchase-title"
    >
      <DialogTitle id="purchase-title" sx={{ pr: 6 }}>
        {MISSING_RABBIT}
        <IconButton
          aria-label="Stäng"
          onClick={close}
          disabled={busy}
          sx={{ position: "absolute", right: 8, top: 8 }}
        >
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers={mobile} className={styles.detail}>
        {!asking && !sent && (
          <>
            {/* the label above the field, as the dialog's other fields: MUI's shrunk label is cut by the filled field */}
            <label htmlFor="kop-nummer" className={styles.label}>
              Kaninens nummer
            </label>
            <IndividualAutocomplete
              id="kop-nummer"
              label=""
              sex="female"
              genebankId={genebankId}
              search={search}
              freeSolo
              noOptionsText={
                validNumber
                  ? "Hittar ingen kanin. Klicka Fortsätt för att lägga till den med numret."
                  : SELECT_OR_ENTER_NUMBER
              }
              inputRef={numberField}
              readOnly={busy}
              value={number}
              onChange={(rabbit) => changeNumber(rabbit?.number ?? "")}
              onInputChange={changeNumber}
            />
          </>
        )}
        {asking ? (
          <p role="alertdialog" aria-label="Anmälan är inte skickad">
            Anmälan är inte skickad. Stäng ändå?
          </p>
        ) : sent ? (
          <p role="status">{sent}</p>
        ) : purchaseClosed ? (
          <p role="status">
            {cannotAsk && `${cannotAsk} `}Köpet kan anmälas medan rapporten är
            öppen.
          </p>
        ) : (
          <>
            {found && (
              <p role="status">
                {found.number}
                {found.name ? ` ${found.name}` : ""}{" "}
                {isOutsideGenebankHerd(found.herd)
                  ? "står som såld utanför genbanken. Genbanksansvarig avgör köpet."
                  : `står i ${found.herd}. Vi ber ${found.herd} godkänna köpet.`}
              </p>
            )}
            {cannotAsk !== null && (
              <p role="status">
                {cannotAsk} {NOTICE_INSTEAD_TEXT}
              </p>
            )}
            {notice && (
              <div
                className={styles.choices}
                role="radiogroup"
                aria-label="Säljarens besättning"
              >
                <label className={styles.choice}>
                  <input
                    type="radio"
                    name="bought-from"
                    checked={!outside}
                    onChange={() => setOutside(false)}
                  />
                  <span>Besättning i genbanken</span>
                </label>
                <label className={styles.choice}>
                  <input
                    type="radio"
                    name="bought-from"
                    checked={outside}
                    onChange={() => setOutside(true)}
                  />
                  <span>Utanför genbanken</span>
                </label>
              </div>
            )}
            {notice && !outside && (
              <HerdPicker
                genebankId={genebankId}
                ownHerd={ownHerd}
                loadHerds={loadHerds}
                label="Säljarens besättning"
                value={code}
                onChange={setCode}
              />
            )}
            {(found || notice) && (
              <label className={styles.label}>
                Säljdatum
                <input
                  type="date"
                  className={styles.field}
                  style={{ width: "100%", boxSizing: "border-box" }}
                  min={`${year}-01-01`}
                  max={last}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
            )}
            {missing ? (
              // The manager registers the rabbit in its birth herd and transfers it to the buyer.
              <>
                <p role="status">{notInStamboken(number.trim())}</p>
                <button
                  type="button"
                  className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                  onClick={() => {
                    setMissing(false);
                    numberField.current?.focus();
                  }}
                >
                  Ändra numret
                </button>
                <p className={styles.meta}>
                  {allowBevis
                    ? NOT_IN_STAMBOKEN_TEXT
                    : "Kaninen finns inte i Stamboken än. Skicka foto av intyget. Genbanksansvarig registrerar kaninen och för över den till dig."}
                </p>
                <PhotoField
                  label="Foto 1"
                  typeLabel={allowBevis ? "Vad visar foto 1?" : undefined}
                  purpose="inskick"
                  upload={upload}
                  disabled={busy}
                  photo={photos[0]}
                  onChange={setPhotoAt(0)}
                />
                {transcription(0, photos[0], "foto 1")}
                {/* the second once the first is uploaded, and while it holds a photo */}
                {(photos[0].status === "klar" ||
                  photos[1].status !== "tom") && (
                  <PhotoField
                    label="Foto 2 (om du har)"
                    typeLabel={allowBevis ? "Vad visar foto 2?" : undefined}
                    purpose="inskick"
                    upload={upload}
                    disabled={busy}
                    photo={photos[1]}
                    onChange={setPhotoAt(1)}
                  />
                )}
                {transcription(1, photos[1], "foto 2")}
              </>
            ) : cannotAsk !== null ? (
              <>
                <PhotoField
                  label={
                    allowBevis
                      ? "Foto av försäljningsbeviset eller intyget (om du har)"
                      : "Foto av intyget (om du har)"
                  }
                  typeLabel={allowBevis ? "Vad visar fotot?" : undefined}
                  purpose="kop"
                  upload={upload}
                  disabled={busy}
                  photo={photo}
                  onChange={setPhoto}
                />
                {transcription(2, photo, "fotot")}
              </>
            ) : null}
            {((tried && problem) || refused) && (
              <p className={styles.errorText} role="alert">
                {(tried && problem) || refused}
              </p>
            )}
            {registerNumber && onRegister && (
              <button
                type="button"
                className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                onClick={() => onRegister(registerNumber)}
              >
                Registrera kaninen från intyget
              </button>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions
        sx={{
          position: "sticky",
          bottom: 0,
          gap: 1,
          flexDirection: mobile ? "column-reverse" : "row",
          "& > *": mobile ? { width: "100%", ml: "0 !important" } : {},
        }}
      >
        {asking ? (
          <>
            <button
              type="button"
              className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
              onClick={() => setAsking(false)}
            >
              Fortsätt
            </button>
            <button
              type="button"
              className={`sb-btn ${styles.btn}`}
              onClick={onClose}
            >
              Stäng
            </button>
          </>
        ) : sent ? (
          <button
            type="button"
            className={`sb-btn ${styles.btn}`}
            onClick={onClose}
          >
            Stäng
          </button>
        ) : (
          <>
            <button
              type="button"
              className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
              onClick={close}
              disabled={busy}
            >
              Avbryt
            </button>
            <button
              type="button"
              className={`sb-btn ${styles.btn}`}
              onClick={submit}
              disabled={busy || uploading || purchaseClosed}
            >
              {busy
                ? "Skickar…"
                : notice
                  ? "Skicka till genbanksansvarig"
                  : found
                    ? `Skicka begäran till ${isOutsideGenebankHerd(found.herd) ? "genbanksansvarig" : found.herd}`
                    : "Fortsätt"}
            </button>
          </>
        )}
      </DialogActions>
    </BackDialog>
  );
}

export function PurchaseDialog(props: Props) {
  return props.open ? <Body key={props.year} {...props} /> : null;
}
