"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import { useRouter } from "next/navigation";
import { Autocomplete, TextField } from "@mui/material";
import type { GenebankHerd } from "@/utils/saleRules";
import { useSnackbar } from "@/components/SnackbarProvider";
import { warningText } from "@/lib/inkorg";
import { uploadIntyg } from "./actions";
import { prepare } from "./prepare";
import styles from "../inskick.module.css";

// nginx cuts the request at 50 MiB on the upload pages only (inskick/ny and registrera, a location in nginx/production/*.conf),
// multipart overhead included (docs/inkorg.md), so the files get a little less.
const MAX_TOTAL = 48 * 1024 * 1024;
// The server's limit for one file (MAX_FILE_SIZE in app/blueprints/uploads.py).
const MAX_FILE = 25 * 1024 * 1024;
// The server's limit on files per submission (MAX_FILES in app/blueprints/inbox.py).
const MAX_FILES = 10;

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
}: {
  herds: string[];
  herdOptions?: GenebankHerd[];
  onSent?: (itemId: number | null) => Promise<void>;
  onPending?: (pending: boolean) => void;
  // Say what the page is for, above the form (not in the demo, which keeps nothing).
  intro?: boolean;
}) {
  const router = useRouter();
  const mode = useMode();
  const { t } = useTranslation();
  const { showSnackbar } = useSnackbar();
  const inputRef = useRef<HTMLInputElement>(null);
  const [herd, setHerd] = useState(herds.length === 1 ? herds[0] : "");
  const [files, setFiles] = useState<File[]>([]);
  const [message, setMessage] = useState("");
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
    // The server refuses a whole submission of more than MAX_FILES files.
    const room = Math.max(0, MAX_FILES - files.length);
    setFiles((f) => [
      ...f,
      ...picked.slice(0, Math.max(0, MAX_FILES - f.length)),
    ]);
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
  };
  // "Ta om": drop the blurry photo and open the camera for a new one.
  const retake = (i: number) => {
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
      if (onSent) return onSent(res.itemId);
      showSnackbar("Tack, intygen är skickade", "success");
      router.push(
        res.itemId
          ? `/stamboken/inskick#arende-${res.itemId}`
          : "/stamboken/inskick",
      );
    });

  const canSend = !pending && herd !== "" && files.length > 0;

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
                onInputChange={(_, v) => setHerd(v)}
                renderInput={(params) => (
                  <TextField {...params} label="Besättning" size="small" />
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
                  value={herd}
                  onChange={(e) => setHerd(e.target.value)}
                >
                  {herds.length !== 1 && (
                    <option value="">Välj besättning</option>
                  )}
                  {herds.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </>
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
          <p className="sb-meta" role="status">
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
                  <span className={styles.fileName}>{label}</span>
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
            onClick={() => inputRef.current?.click()}
          >
            {files.length > 0
              ? "Lägg till fler bilder"
              : "Ta foto eller välj filer"}
          </button>
          {files.length > 0 && (
            <span className="sb-meta" id="inskick-hint">
              {files.length >= MAX_FILES
                ? `Du har valt ${MAX_FILES} filer, så många går att skicka på en gång.`
                : "Du kan välja flera bilder på en gång, eller en i taget."}
            </span>
          )}
          <span className="sb-meta">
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
        <div className={styles.actions}>
          {warnings ? (
            <button
              type="button"
              className={`sb-btn ${styles.bigBtn}`}
              disabled={!canSend}
              onClick={() => send(true)}
            >
              Skicka ändå
            </button>
          ) : (
            <button
              type="button"
              className={`sb-btn ${styles.bigBtn}`}
              disabled={!canSend}
              onClick={() => send(false)}
            >
              {pending ? "Skickar …" : "Skicka"}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
