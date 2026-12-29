"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import { useRouter } from "next/navigation";
import { Autocomplete, TextField } from "@mui/material";
import { colorsFor } from "@/components/herd/ColorPicker";
import type { ColorOption } from "../../min-besattning/actions";
import type { GenebankHerd } from "@/utils/saleRules";
import { useSnackbar } from "@/components/SnackbarProvider";
import { warningText } from "@/lib/inkorg";
import { useLeaveWarning } from "../../arsrapport/useLeaveWarning";
import { uploadIntyg } from "./actions";
import { checkCertificate } from "./certificateCheck";
import { prepare } from "./prepare";
import {
  TranscriptionFields,
  cleanReading,
  type Reading,
} from "./TranscriptionFields";
import styles from "../inskick.module.css";

// nginx cuts the request at 50 MiB on the upload pages only (inskick/ny and registrera, a location in nginx/production/*.conf),
// multipart overhead included (docs/inkorg.md), so the files get a little less.
const MAX_TOTAL = 48 * 1024 * 1024;
// The server's limit for one file (MAX_FILE_SIZE in app/blueprints/uploads.py).
const MAX_FILE = 25 * 1024 * 1024;
// The server's limit on files per submission (MAX_FILES in app/blueprints/inbox.py).
const MAX_FILES = 10;

// The herd last used for a submission, so a member with several herds need not pick again.
const LAST_HERD_KEY = "stamboken.inskick.herd";

// Herd codes start with the genebank's letter: G Gotlandskanin, M Mellerudskanin.
function herdLabel(h: string) {
  const breed = h.startsWith("G")
    ? "Gotlandskanin"
    : h.startsWith("M")
      ? "Mellerudskanin"
      : null;
  return breed ? `${h} – ${breed}` : h;
}

// "Bild 1", "PDF 2": how the list names file number `i`.
function fileLabel(files: File[], i: number) {
  const pdf = files[i].type === "application/pdf";
  const n = files
    .slice(0, i + 1)
    .filter((x) => (x.type === "application/pdf") === pdf).length;
  return `${pdf ? "PDF" : "Bild"} ${n}`;
}

// A small preview of a chosen picture. The object URL is freed when the row goes.
function Thumb({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file.type.startsWith("image/") || !URL.createObjectURL) return;
    const u = URL.createObjectURL(file);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      data-tyck-till="dolj"
      className={styles.thumb}
      onError={() => setUrl(null)}
    />
  ) : (
    <span className={styles.thumbBlank} aria-hidden />
  );
}

/**
 * `herds` are the user's own. Someone who works in the queue may upload for
 * any herd, so they get `herdOptions` to search instead (as SalePanel's buyer).
 * With `onSent` the sender works the item herself (Registrera kanin): the herd
 * is herds[0], there is no message to the queue, the API makes the item hers
 * (take=1), and `onSent` opens it. `onPending` hears when a send starts and ends.
 */
export function UploadForm({
  herds,
  herdOptions,
  onSent,
  onPending,
  intro,
  initialHerd,
  colors = null,
}: {
  herds: string[];
  herdOptions?: GenebankHerd[];
  onSent?: (itemId: number | null) => Promise<void>;
  onPending?: (pending: boolean) => void;
  // Say what the page is for, above the form (not in the demo, which keeps nothing).
  intro?: boolean;
  // The herd chosen on the page the member came from (?herd=), if it is one of `herds`.
  initialHerd?: string;
  /** Every genebank's colours, for the transcription (#786) */
  colors?: Record<string, ColorOption[]> | null;
}) {
  const router = useRouter();
  const mode = useMode();
  const { t } = useTranslation();
  const { showSnackbar } = useSnackbar();
  const inputRef = useRef<HTMLInputElement>(null);
  const [herd, setHerd] = useState(
    initialHerd
      ? herds.includes(initialHerd) ||
        herdOptions?.some((o) => o.herd === initialHerd)
        ? initialHerd
        : "" // linked to a herd that is not offered: the choice stays open
      : herds.length === 1 && !herdOptions
        ? herds[0]
        : "",
  );
  // Whether the last-used herd is remembered and restored: a member's own upload, not a queue worker's.
  const remembers = !onSent && !herdOptions;
  // Nothing in the link: the herd used last time, if it is still one of hers. A link to a herd
  // that is not offered (an inactive one) leaves the choice open rather than picking another.
  useEffect(() => {
    if (herd !== "" || !remembers || initialHerd) return;
    try {
      const last = localStorage.getItem(`${LAST_HERD_KEY}.${mode}`);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (last && herds.includes(last)) setHerd(last);
    } catch {
      // Storage may be blocked; the list then starts empty.
    }
    // Only on arrival: a later change of herd is the member's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const herdRef = useRef<HTMLElement>(null);
  const [missing, setMissing] = useState<"herd" | "files" | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [message, setMessage] = useState("");
  // What the sender read off each picture, kept with the File so it follows a removal.
  const [reads, setReads] = useState<Map<File, Reading>>(new Map());
  const carried = useRef<Reading | null>(null);
  const [sent, setSent] = useState(false);
  // Nothing is kept of what is chosen or typed: a reload or a closed tab asks first (#802).
  useLeaveWarning(!sent && (files.length > 0 || message.trim() !== ""));
  // A cancelled retake leaves no transcription to hand on to the next file.
  useEffect(() => {
    const input = inputRef.current;
    const drop = () => {
      carried.current = null;
    };
    input?.addEventListener("cancel", drop);
    return () => input?.removeEventListener("cancel", drop);
  }, []);
  const [error, setError] = useState<string | null>(null);
  // Warnings per index in `files`, from the API's 409.
  const [warnings, setWarnings] = useState<Record<number, string[]> | null>(
    null,
  );
  const [pending, start] = useTransition();
  useEffect(() => onPending?.(pending), [pending, onPending]);

  // `picked` is a copy: the input's FileList is live and is emptied when its value is reset.
  const addFiles = (picked: File[]) => {
    if (picked.length === 0) return;
    if (carried.current) {
      const kept = carried.current;
      setReads((m) => new Map(m).set(picked[0], kept));
    }
    carried.current = null;
    // The server refuses a whole submission of more than MAX_FILES files.
    const room = Math.max(0, MAX_FILES - files.length);
    setFiles((f) => [
      ...f,
      ...picked.slice(0, Math.max(0, MAX_FILES - f.length)),
    ]);
    setMissing((m) => (m === "files" ? null : m));
    setWarnings(null);
    setError(
      picked.length > room
        ? `Högst ${MAX_FILES} filer går att skicka på en gång. ${picked.length - room} lades inte till.`
        : null,
    );
  };
  const removeFile = (i: number) => {
    setFiles((f) => f.filter((_, j) => j !== i));
    setWarnings(null);
    setError(null);
  };
  // "Ta om": drop the blurry photo and open the camera for a new one.
  const retake = (i: number) => {
    carried.current = reads.get(files[i]) ?? null; // what was written follows the new photo
    removeFile(i);
    inputRef.current?.click();
  };

  const build = async (): Promise<FormData | null> => {
    // One at a time: decoded phone photos are large.
    const prepared: File[] = [];
    for (const f of files) prepared.push(await prepare(f));
    const tooBig = prepared.findIndex((f) => f.size > MAX_FILE);
    if (tooBig >= 0) {
      setError(
        `${fileLabel(files, tooBig)} är för stor (högst 25 MB per fil).`,
      );
      return null;
    }
    if (prepared.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) {
      setError(
        "Bilderna är för stora tillsammans (högst 48 MB). Skicka färre åt gången.",
      );
      return null;
    }
    const fd = new FormData();
    // The picker's label is "G1274 – Name": the code is its first word.
    fd.set("herd", herd.trim().split(/\s/)[0].toUpperCase());
    prepared.forEach((f) => fd.append("files", f));
    if (message.trim()) fd.set("message", message.trim());
    if (onSent) fd.set("take", "1");
    // The inbox worker fills in the form herself, so only a sender's own submission carries a reading.
    if (!onSent) {
      const written: Record<number, Reading> = {};
      files.forEach((f, i) => {
        const r = cleanReading(reads.get(f));
        if (r) written[i] = r;
      });
      if (Object.keys(written).length)
        fd.set("transcription", JSON.stringify(written));
    }
    return fd;
  };

  const send = (acceptWarnings: boolean) =>
    start(async () => {
      setError(null);
      const fd = await build();
      if (!fd) return;
      if (acceptWarnings) fd.set("accept_warnings", "1");
      let res: Awaited<ReturnType<typeof uploadIntyg>>;
      try {
        res = await uploadIntyg(fd, mode);
      } catch {
        // The connection dropped: the call itself rejects. The files stay chosen.
        return setError("Uppladdningen avbröts. Försök igen.");
      }
      if (!res.ok) {
        if (!res.warnings?.length) return setError(res.error);
        // Nothing was stored: show what the API saw, per file.
        const byFile: Record<number, string[]> = {};
        for (const d of res.warnings)
          byFile[d.file] = [...(byFile[d.file] ?? []), ...d.warnings];
        return setWarnings(byFile);
      }
      setSent(true);
      if (remembers) {
        try {
          localStorage.setItem(
            `${LAST_HERD_KEY}.${mode}`,
            herd.trim().split(/\s/)[0].toUpperCase(),
          );
        } catch {
          // Not remembered; the next visit starts empty.
        }
      }
      if (onSent) return onSent(res.itemId);
      showSnackbar("Tack, intygen är skickade", "success");
      router.push(
        res.itemId
          ? `/stamboken/inskick#arende-${res.itemId}`
          : "/stamboken/inskick",
      );
    });

  // Skicka stays clickable and says what is missing, instead of being greyed out without a word.
  const trySend = (acceptWarnings: boolean) => {
    if (herd.trim() === "") {
      setMissing("herd");
      herdRef.current?.focus();
    } else if (files.length === 0) {
      setMissing("files");
    } else {
      setMissing(null);
      send(acceptWarnings);
    }
  };

  // No herd chosen yet means no genebank: the colour is a free text then.
  const herdCode = herd.trim().split(/\s/)[0].toUpperCase();
  const herdColors = herdCode ? colorsFor(colors, undefined, herdCode) : [];

  return (
    <section className="sb-card">
      <div className={styles.cardBody}>
        {mode === "demo" && (
          <p className={styles.warn} role="note">
            {t("codeLogin.demoUpload")}
          </p>
        )}
        {intro && mode !== "demo" && (
          <p className={styles.note}>
            Fotografera pappersintyg för kaniner som inte finns i Stamboken än,
            till exempel köpta kaniner. De som arbetar med inläsningen lägger in
            dem åt dig.
          </p>
        )}
        {error && (
          <div role="alert" className={styles.error}>
            {error}
          </div>
        )}
        {!onSent && (
          <div className={styles.field}>
            {herdOptions ? (
              <Autocomplete
                freeSolo
                options={herdOptions.map((h) => h.herd)}
                getOptionLabel={(h) => {
                  const name = herdOptions.find((o) => o.herd === h)?.herd_name;
                  return name ? `${h} – ${name}` : h;
                }}
                inputValue={herd}
                onInputChange={(_, v) => {
                  setHerd(v);
                  setMissing((m) => (m === "herd" ? null : m));
                }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    inputRef={herdRef}
                    label="Besättning"
                    size="small"
                    error={missing === "herd"}
                  />
                )}
              />
            ) : (
              <>
                <label className="sb-label" htmlFor="inskick-herd">
                  Besättning
                </label>
                <select
                  id="inskick-herd"
                  className="sb-input"
                  ref={herdRef as React.Ref<HTMLSelectElement>}
                  value={herd}
                  aria-invalid={missing === "herd"}
                  aria-describedby={
                    missing === "herd" ? "inskick-herd-err" : undefined
                  }
                  onChange={(e) => {
                    setHerd(e.target.value);
                    setMissing((m) => (m === "herd" ? null : m));
                  }}
                >
                  {(herds.length !== 1 || herd === "") && (
                    <option value="">Välj besättning</option>
                  )}
                  {herds.map((h) => (
                    <option key={h} value={h}>
                      {herdLabel(h)}
                    </option>
                  ))}
                </select>
              </>
            )}
            {missing === "herd" && (
              <p
                id="inskick-herd-err"
                role="alert"
                className={styles.fieldError}
              >
                Välj besättning
              </p>
            )}
          </div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/*,application/pdf"
          multiple
          hidden
          data-testid="inskick-files"
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            e.target.value = "";
            addFiles(picked);
          }}
        />
        {files.length > 0 && (
          <p className={styles.help} role="status">
            {files.length === 1 ? "1 fil vald" : `${files.length} filer valda`}.
            De skickas när du trycker Skicka.
          </p>
        )}
        <ul className={styles.list} aria-label="Valda filer">
          {files.map((f, i) => {
            const label = fileLabel(files, i);
            return (
              <li key={`${f.name}-${i}`}>
                <div className={styles.fileRow}>
                  <Thumb file={f} />
                  <span className={styles.fileName}>
                    {label}
                    <span
                      className={`sb-meta ${styles.fileOrig}`}
                      title={f.name}
                      data-tyck-till="dolj" // the file may be named after the buyer
                    >
                      {f.name}
                    </span>
                  </span>
                  <span className={styles.actions}>
                    {warnings?.[i] && (
                      <button
                        type="button"
                        className="sb-btn sb-btn-secondary sb-btn-sm"
                        disabled={pending}
                        onClick={() => retake(i)}
                      >
                        Ta om
                      </button>
                    )}
                    <button
                      type="button"
                      className="sb-btn sb-btn-ghost sb-btn-sm"
                      aria-label={`Ta bort ${label}`}
                      disabled={pending}
                      onClick={() => removeFile(i)}
                    >
                      Ta bort
                    </button>
                  </span>
                </div>
                {!onSent && (
                  <TranscriptionFields
                    // nothing half typed follows from a removed photo to the next
                    key={`${f.name}-${f.size}-${f.lastModified}`}
                    label={label}
                    pdf={f.type === "application/pdf"}
                    value={reads.get(f)}
                    colors={herdColors}
                    checkFor={herdCode}
                    check={
                      herdCode
                        ? (numbers) => checkCertificate(herdCode, numbers, mode)
                        : undefined
                    }
                    disabled={pending}
                    onChange={(next) =>
                      setReads((m) => new Map(m).set(f, next))
                    }
                  />
                )}
                {warnings?.[i]?.map((w) => (
                  <p key={w} className={styles.warn}>
                    {warningText(w)}
                  </p>
                ))}
              </li>
            );
          })}
        </ul>
        <div className={styles.field}>
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.bigBtn}`}
            // The files of a running send are fixed: a photo added now would never be sent.
            disabled={pending || files.length >= MAX_FILES}
            aria-describedby={files.length > 0 ? "inskick-hint" : undefined}
            onClick={() => {
              carried.current = null;
              inputRef.current?.click();
            }}
          >
            {files.length > 0
              ? "Lägg till fler bilder"
              : "Ta foto eller välj filer"}
          </button>
          {missing === "files" && (
            <p role="alert" className={styles.fieldError}>
              Välj minst en bild
            </p>
          )}
          {files.length > 0 && (
            <span className={styles.help} id="inskick-hint">
              {files.length >= MAX_FILES
                ? `Du har valt ${MAX_FILES} filer, så många går att skicka på en gång.`
                : "Du kan välja flera bilder på en gång, eller en i taget."}
            </span>
          )}
          <span className={styles.help}>
            Foton eller PDF. Högst 10 bilder, 25 MB per fil och 48 MB per
            inskick.
          </span>
        </div>
        {!onSent && (
          <div className={styles.field}>
            <label className="sb-label" htmlFor="inskick-message">
              Meddelande (valfritt)
            </label>
            <textarea
              id="inskick-message"
              className="sb-input"
              rows={3}
              maxLength={2000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>
        )}
        {pending && (
          <p className={styles.help} role="status">
            {files.length === 1
              ? "Skickar 1 fil. Stäng inte sidan."
              : `Skickar ${files.length} filer. Stäng inte sidan.`}
          </p>
        )}
        <div className={styles.actions}>
          {warnings ? (
            <button
              type="button"
              className={`sb-btn ${styles.bigBtn}`}
              disabled={pending}
              onClick={() => trySend(true)}
            >
              Skicka ändå
            </button>
          ) : (
            <button
              type="button"
              className={`sb-btn ${styles.bigBtn}`}
              disabled={pending}
              onClick={() => trySend(false)}
            >
              {pending ? "Skickar …" : "Skicka"}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
