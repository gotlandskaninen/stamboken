"use client";

import React from "react";
import { useTranslation } from "react-i18next";
import { useMediaQuery } from "@mui/material";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useUser } from "@/lib/user-context";
import { isMemberAdmin } from "@/app/(app)/stamboken/(dashboard)/admin/_components/navConfig";
import { usePendingMemberApplicationCountQuery } from "@/redux/api/memberApplicationsEndpoints";
import { WIDE_NAV } from "./nav-items";
import { forgetInboxDrafts } from "@/components/marknad/draft";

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
    if (res?.status === 204) {
      forgetInboxDrafts();
      window.location.href = "/";
    } else showSnackbar(t("auth.signOutFailed"), "error", 15_000);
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
