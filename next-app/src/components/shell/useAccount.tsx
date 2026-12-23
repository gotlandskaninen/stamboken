"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  useMediaQuery,
} from "@mui/material";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useUser } from "@/lib/user-context";
import { useMode } from "@/lib/mode-context";
import { TRIED_DEMO_KEY } from "@/lib/constants";
import { isMemberAdmin } from "@/app/(app)/stamboken/(dashboard)/admin/_components/navConfig";
import { setMode } from "@/app/(app)/(auth)/actions";
import { apiSlice } from "@/redux/api/apiSlice";
import { usePendingMemberApplicationCountQuery } from "@/redux/api/memberApplicationsEndpoints";
import { useAppDispatch } from "@/hooks/useAppDispatch";
import { WIDE_NAV } from "./nav-items";

/** Name, initials and picture shown for the signed-in user in both menus. */
export function useAccount() {
  const user = useUser();
  const displayName =
    user?.google_name ||
    user?.fullname ||
    user?.username ||
    user?.email ||
    "User";
  const initials = displayName
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const profilePicture =
    (user?.use_google_picture && user?.google_picture) ||
    (user?.profile_picture
      ? `/uppladdningar/profiler/${user.profile_picture}`
      : null);
  return { user, displayName, initials, profilePicture };
}

/** Signs out and leaves the page, or says that the session may still be open. */
export function useSignOut() {
  const { showSnackbar } = useSnackbar();
  const { t } = useTranslation();
  return async () => {
    if (typeof window !== "undefined" && window.google) {
      window.google.accounts.id.disableAutoSelect();
    }
    // Not the Server Action: a page older than the server's build gets that refused, and would stay signed in (#679).
    const res = await fetch("/auth/logga-ut", {
      method: "POST",
      keepalive: true, // goes through also if NewVersion reloads the page meanwhile
    }).catch(() => null);
    // Only the route's own answer: mid-deploy a proxy may send a page with 200.
    if (res?.status === 204) window.location.href = "/";
    else showSnackbar(t("auth.signOutFailed"), "error", 15_000);
  };
}

/** Closes a top-bar menu when the layout drops below WIDE_NAV and its button hides. */
export function useCloseWhenNarrow(open: boolean, close: () => void) {
  const wide = useMediaQuery(WIDE_NAV);
  const [wasWide, setWasWide] = React.useState(wide);
  if (wide !== wasWide) {
    setWasWide(wide);
    if (!wide && open) close();
  }
}

/** Pending member applications, polled only for those who may see them. */
export function usePendingCount(): number {
  const user = useUser();
  const { data } = usePendingMemberApplicationCountQuery(undefined, {
    pollingInterval: 30_000,
    skip: !user || !isMemberAdmin(user),
  });
  return data?.pending ?? 0;
}

/** The mode switch: label (null without prod access), ask() and the confirm dialog to render. */
export function useModeSwitch(): {
  label: string | null;
  ask: () => void;
  dialog: React.JSX.Element;
} {
  const [open, setOpen] = React.useState(false);
  const router = useRouter();
  const dispatch = useAppDispatch();
  const user = useUser();
  const mode = useMode();
  const switchingToDemo = mode === "prod";

  const handleConfirm = async () => {
    setOpen(false);
    await setMode(switchingToDemo ? "demo" : "prod");
    if (switchingToDemo) {
      try {
        localStorage.setItem(TRIED_DEMO_KEY, "1");
      } catch {
        // unavailable storage: the checklist step stays open
      }
    }
    // CR-01: RTK cache keys don't include mode; purge so refetches read the new
    // sb_mode cookie instead of the other backend's cached rows.
    dispatch(apiSlice.util.resetApiState());
    router.refresh();
  };

  const dialog = (
    <Dialog
      open={open}
      onClose={() => setOpen(false)}
      aria-labelledby="mode-dialog-title"
    >
      <DialogTitle id="mode-dialog-title">
        {switchingToDemo
          ? "Byta till testmiljön?"
          : "Byta till riktiga stamboken?"}
      </DialogTitle>
      <DialogContent>
        <DialogContentText>
          {switchingToDemo
            ? "Du är på väg att byta till testmiljön. Där kan du prova, ändra och testa precis hur mycket du vill — inget du gör där påverkar riktiga stamboken. Varje natt skrivs testmiljön över med en färsk kopia av riktiga stambokens uppgifter, så ändringar du gör där försvinner."
            : "Du är på väg att byta till riktiga stamboken. Ändringar du gör där sparas på riktigt och syns för alla. Det mesta går att rätta i efterhand — och genbanksansvarig kan hjälpa dig att rätta till det om något blir fel."}
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setOpen(false)} variant="outlined">
          Avbryt
        </Button>
        <Button onClick={handleConfirm} variant="contained" autoFocus>
          {switchingToDemo
            ? "Ja, byt till testmiljön"
            : "Ja, byt till riktiga stamboken"}
        </Button>
      </DialogActions>
    </Dialog>
  );

  return {
    label: user?.v2_prod_access
      ? switchingToDemo
        ? "Byt till testmiljön"
        : "Byt till riktiga stamboken"
      : null,
    ask: () => setOpen(true),
    dialog,
  };
}
