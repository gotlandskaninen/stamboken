"use client";

import { Dialog, type DialogProps } from "@mui/material";
import { BackStep } from "@/hooks/useBackStep";

/**
 * A MUI Dialog that the phone's Back closes (#689). Back does what Esc does: it calls `onClose`, so a dialog that
 * asks before it closes, or ignores a close while it saves, stays open and keeps the page. Use it for every dialog;
 * one that has steps of its own inside calls useBackStep instead.
 */
export function BackDialog(props: DialogProps) {
  const { open, onClose } = props;
  return (
    <>
      <Dialog {...props} />
      {open && (
        <BackStep
          onBack={() => {
            onClose?.({}, "escapeKeyDown");
            return true; // if it does close, BackStep takes the entry back
          }}
        />
      )}
    </>
  );
}
