"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormHelperText,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import type { Individual } from "@/redux/api/apiSlice";
import { BackStep } from "@/hooks/useBackStep";
import { useMode } from "@/lib/mode-context";
import { MAX_BYTES } from "@/lib/inkorg";
import { useSnackbar } from "@/components/SnackbarProvider";
import { PhotoThumb } from "@/components/register/PhotoThumb";
import { prepare } from "@/app/(app)/stamboken/(dashboard)/inskick/ny/prepare";
import { uploadRabbitCertificatePhoto } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions";
import styles from "./DigitalCertificate.module.css";

const NOTE_MAX = 500; // the server's MAX_NOTE

/**
 * Ladda upp intyg on the rabbit's page (#532): the one who keeps the rabbit, or
 * its breeder, photographs the paper certificate and checks it against the
 * rows Stamboken has. The tick says they match; the note says what does not.
 * One of the two is needed (Jonas 2026-12-17). The photo goes to the genebank
 * manager's queue bound to the rabbit, and its check gives "Intyget
 * kontrollerat". While it waits, the page says so instead of the button.
 */
export function PaperCertificatePhoto({
  individual,
}: {
  individual: Individual;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const mode = useMode();
  const { showSnackbar } = useSnackbar();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [attested, setAttested] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // A photo being prepared: Skicka waits for it, so a replaced photo is never the one sent
  const [preparing, setPreparing] = useState(false);
  const [isPending, startTransition] = useTransition();
  const picked = useRef(0); // an earlier choice still being prepared is dropped
  const errorRef = useRef<HTMLParagraphElement>(null);
  // The error stands under the note: brought into view, as the dialog scrolls on a small screen
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);

  const state = individual.paper_certificate_photo;
  const number = individual.number;
  if (!state || !number) return null;
  if (state === "vantar")
    return (
      <div className={styles.root}>
        <p className={styles.note} role="status">
          {t("individual.paperPhoto.waiting")}
        </p>
      </div>
    );

  const close = () => {
    if (isPending) return;
    picked.current++; // a photo still being prepared is dropped
    setPreparing(false);
    setOpen(false);
    setFile(null);
    setAttested(false);
    setNote("");
    setError(null);
  };
  const pick = async (chosen: File | undefined) => {
    if (!chosen) return;
    const attempt = ++picked.current;
    setError(null);
    setPreparing(true);
    const prepared = await prepare(chosen);
    if (picked.current !== attempt) return;
    setPreparing(false);
    if (prepared.size > MAX_BYTES) {
      setFile(null);
      setError(t("addRabbit.photoTooBig"));
      return;
    }
    setFile(prepared);
  };
  const send = () => {
    if (!file) return setError(t("individual.paperPhoto.photoFirst"));
    if (!attested && !note.trim())
      return setError(t("individual.paperPhoto.tickOrNote"));
    const data = new FormData();
    data.set("file", file);
    // The rabbit the rows are of: its number may have passed to another since the page was read
    data.set("individual_id", String(individual.id));
    if (attested) data.set("attested", "true");
    if (note.trim()) data.set("note", note.trim());
    startTransition(async () => {
      const res = await uploadRabbitCertificatePhoto(number, data, mode);
      if (!res.success) {
        setError(
          res.error === "unexpected_error"
            ? t("addRabbit.photoFailed")
            : res.error,
        );
        return;
      }
      setOpen(false);
      setFile(null);
      setAttested(false);
      setNote("");
      showSnackbar(t("individual.paperPhoto.sent"), "success");
    });
  };

  // A visually hidden input inside its label button, as in the registration dialog
  const fileInput = (capture?: boolean) => (
    <input
      type="file"
      accept={capture ? "image/*" : "image/*,.heic,.pdf"}
      capture={capture ? "environment" : undefined}
      style={{
        position: "absolute",
        width: 1,
        height: 1,
        overflow: "hidden",
        clipPath: "inset(50%)",
      }}
      onChange={(e) => {
        pick(e.target.files?.[0]);
        e.target.value = "";
      }}
    />
  );
  const focusWithin = {
    "&:focus-within": { outline: "2px solid", outlineOffset: 2 },
  };
  const parent = (p: Individual["mother"]) =>
    p?.number ? [p.number, p.name].filter(Boolean).join(" ") : null;
  const rows: [string, string | null | undefined][] = [
    [t("individual.paperPhoto.number"), number],
    // none yet for a rabbit that waits for a corrected certificate (#870): then no row to compare
    ...(individual.certificate
      ? ([[t("individual.paperPhoto.certificate"), individual.certificate]] as [
          string,
          string,
        ][])
      : []),
    [t("individual.paperPhoto.birthDate"), individual.birth_date],
    [
      t("individual.edit.sex"),
      individual.sex === "female"
        ? t("individual.edit.female")
        : individual.sex === "male"
          ? t("individual.edit.male")
          : null,
    ],
    [t("individual.edit.name"), individual.name],
    [t("individual.edit.color"), individual.color],
    [t("individual.paperPhoto.mother"), parent(individual.mother)],
    [t("individual.paperPhoto.father"), parent(individual.father)],
  ];

  return (
    <div className={styles.root}>
      <button
        type="button"
        className="sb-btn sb-btn-secondary sb-btn-sm"
        onClick={() => setOpen(true)}
      >
        {t("individual.paperPhoto.button")}
      </button>
      {open && (
        <BackStep
          onBack={() => {
            close();
            return isPending; // a photo on its way keeps the dialog
          }}
        />
      )}
      <Dialog
        open={open}
        onClose={close}
        fullScreen={isMobile}
        fullWidth
        maxWidth="sm"
        aria-labelledby="paper-photo-title"
      >
        <DialogTitle id="paper-photo-title">
          {t("individual.paperPhoto.title", { number })}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 1.5 }}>
            {t("individual.paperPhoto.intro")}
          </Typography>
          <Box
            component="dl"
            sx={{
              display: "grid",
              gridTemplateColumns: "max-content 1fr",
              columnGap: 2,
              rowGap: 0.5,
              m: 0,
              mb: 2,
              "& dt": { color: "text.secondary" },
              "& dd": { m: 0, overflowWrap: "anywhere" },
            }}
          >
            {rows.map(([label, value]) => (
              <Box key={label} sx={{ display: "contents" }}>
                <dt>{label}</dt>
                <dd>{value || "–"}</dd>
              </Box>
            ))}
          </Box>
          {file ? (
            <Box
              sx={{
                display: "flex",
                flexWrap: "wrap",
                gap: 1.5,
                alignItems: "flex-end",
              }}
            >
              <PhotoThumb file={file} />
              <Button variant="outlined" component="label" sx={focusWithin}>
                {t("addRabbit.photoChange")}
                {fileInput()}
              </Button>
            </Box>
          ) : (
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              <Button
                variant="outlined"
                component="label"
                sx={{ flex: "1 1 12em", ...focusWithin }}
              >
                {t("addRabbit.photoTake")}
                {/* the camera at once on a phone; a computer gets its file chooser */}
                {fileInput(true)}
              </Button>
              <Button
                variant="outlined"
                component="label"
                sx={{ flex: "1 1 12em", ...focusWithin }}
              >
                {t("addRabbit.photoChoose")}
                {fileInput()}
              </Button>
            </Box>
          )}
          <Typography
            variant="caption"
            sx={{ color: "text.secondary", display: "block", mt: 0.5 }}
          >
            {t("addRabbit.photoNote")}
          </Typography>
          <FormControlLabel
            sx={{ mt: 1, alignItems: "flex-start" }}
            control={
              <Checkbox
                checked={attested}
                onChange={(e) => setAttested(e.target.checked)}
              />
            }
            label={t("individual.paperPhoto.attested")}
          />
          <TextField
            label={t("individual.paperPhoto.mismatch")}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            helperText={t("addRabbit.mismatchHelp")}
            multiline
            minRows={2}
            slotProps={{ htmlInput: { maxLength: NOTE_MAX } }}
            size="small"
            fullWidth
            sx={{ mt: 1.5 }}
          />
          {error && (
            <FormHelperText ref={errorRef} error role="alert" sx={{ mt: 1.5 }}>
              {error}
            </FormHelperText>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={isPending}>
            {t("individual.certificate.cancel")}
          </Button>
          <Button
            variant="contained"
            onClick={send}
            disabled={isPending || preparing}
          >
            {t(
              isPending
                ? "individual.paperPhoto.sending"
                : "individual.paperPhoto.send",
            )}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
