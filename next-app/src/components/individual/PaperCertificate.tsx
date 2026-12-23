"use client";

import { useState } from "react";
import {
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  useMediaQuery,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { BackStep } from "@/hooks/useBackStep";
import { useMode } from "@/lib/mode-context";
import styles from "./rabbit.module.css";

/**
 * The masked copy of the paper certificate (docs/inkorg.md, Bilderna). The
 * page renders this only when the API said a copy exists (individ/[number]/page.tsx).
 * The image needs the session cookie, and demo mode reads it from the demo API
 * as the rest of the page does. It opens over the page, so whoever closes it is
 * where they were (#676); Förstora shows it at reading size.
 */
export function PaperCertificate({
  number,
  title,
}: {
  number: string;
  title: string;
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const phone = useMediaQuery("(max-width: 599px)");
  const [open, setOpen] = useState(false);
  const [large, setLarge] = useState(false);
  const base =
    mode === "demo" && process.env.NEXT_PUBLIC_API_TEST_URL
      ? process.env.NEXT_PUBLIC_API_TEST_URL
      : "/api";
  const src = `${base}/v2/individual/${encodeURIComponent(number)}/paper-certificate`;
  const close = () => {
    setOpen(false);
    setLarge(false);
  };
  return (
    <div>
      <button
        type="button"
        className={`${styles.textButton} ${styles.paper}`}
        onClick={() => setOpen(true)}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- cookie-authed image, not for next/image */}
        <img src={src} alt="" />
        {t("individual.view.showCertificate")}
      </button>
      {open && (
        <BackStep
          onBack={() => {
            close();
            return false;
          }}
        />
      )}
      <Dialog
        open={open}
        onClose={close}
        fullScreen={phone}
        fullWidth
        maxWidth="md"
        aria-labelledby="paper-certificate-title"
      >
        <DialogTitle id="paper-certificate-title">{title}</DialogTitle>
        {/* tabIndex: the enlarged image scrolls, also from the keyboard */}
        <DialogContent
          tabIndex={0}
          sx={{ p: 0, bgcolor: "var(--sb-paper-2)", overflow: "auto" }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
          <img
            src={src}
            alt={t("individual.view.certificateImage")}
            className={large ? styles.sheetLarge : styles.sheet}
            style={large && phone ? { width: "220%" } : undefined}
          />
        </DialogContent>
        <DialogActions sx={{ justifyContent: "space-between", p: 2 }}>
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.button}`}
            onClick={() => setLarge(!large)}
          >
            {t(large ? "individual.view.whole" : "individual.view.enlarge")}
          </button>
          <button
            type="button"
            className={`sb-btn sb-btn-ghost ${styles.button}`}
            onClick={close}
          >
            {t("common.close")}
          </button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
