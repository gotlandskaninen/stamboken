"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  type DialogProps,
} from "@mui/material";
import { BackStep } from "@/hooks/useBackStep";

type Props = DialogProps & {
  /** A request is on its way: the dialog does not close. Whoever sets it clears it in a `finally`. */
  busy?: boolean;
  /** Something typed or chosen would be lost: the dialog asks before it closes. */
  dirty?: boolean;
  /** The dialog has a question of its own: called instead of the one here. */
  onAsk?: () => void;
};

/**
 * A MUI Dialog that the phone's Back closes (#689). Back, Escape and a click outside are one way to close, decided
 * here: not while `busy`, and only after a question while `dirty`. Buttons inside the dialog call their own close.
 * Use it for every dialog; one that has steps of its own inside calls useBackStep instead.
 */
export function BackDialog({ busy, dirty, onAsk, onClose, ...props }: Props) {
  const { open } = props;
  const [asking, setAsking] = useState(false);
  if (asking && (!open || !dirty)) setAsking(false);
  // While busy the content takes no input: an edit made then is lost when the answer closes the dialog.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current
      ?.querySelectorAll(".MuiDialogContent-root")
      .forEach((content) => content.toggleAttribute("inert", !!busy));
  }, [busy, open]);
  const close: NonNullable<DialogProps["onClose"]> = (event, reason) => {
    if (busy) return;
    if (dirty) (onAsk ?? (() => setAsking(true)))();
    else onClose?.(event, reason);
  };
  return (
    <>
      <Dialog {...props} ref={root} onClose={onClose ? close : undefined} />
      {open && (
        <BackStep
          onBack={() => {
            close({}, "escapeKeyDown");
            return true; // if it does close, BackStep takes the entry back
          }}
        />
      )}
      {asking && (
        <DiscardQuestion
          onKeep={() => setAsking(false)}
          onDiscard={() => {
            setAsking(false);
            onClose?.({}, "escapeKeyDown");
          }}
        />
      )}
    </>
  );
}

function DiscardQuestion({
  onKeep,
  onDiscard,
}: {
  onKeep: () => void;
  onDiscard: () => void;
}): ReactNode {
  return (
    <BackDialog open onClose={onKeep} role="alertdialog">
      <DialogTitle>Stäng utan att spara?</DialogTitle>
      <DialogContent>
        <DialogContentText>Det du har fyllt i försvinner.</DialogContentText>
      </DialogContent>
      <DialogActions>
        <button type="button" className="sb-btn sb-btn-ghost" onClick={onKeep}>
          Fortsätt fylla i
        </button>
        <button type="button" className="sb-btn" onClick={onDiscard}>
          Stäng
        </button>
      </DialogActions>
    </BackDialog>
  );
}
