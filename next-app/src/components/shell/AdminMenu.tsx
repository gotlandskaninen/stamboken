"use client";

import React from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Menu, MenuItem } from "@mui/material";
import { leavePage } from "@/hooks/useBackStep";
import { useUser } from "@/lib/user-context";
import {
  hasAnyVisible,
  isMemberAdmin,
} from "@/app/(app)/stamboken/(dashboard)/admin/_components/navConfig";
import { useCloseWhenNarrow, usePendingCount } from "./useAccount";
import styles from "./topbar.module.css";

/**
 * "Administrera": role-gated pages in a menu of their own: Registrera kanin for
 * those who work in the queue (#334), Adminpanel and medlemsregistret.
 */
export function AdminMenu({
  worksInQueue = false,
}: {
  worksInQueue?: boolean;
}) {
  const [anchor, setAnchor] = React.useState<null | HTMLElement>(null);
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const user = useUser();
  const pending = usePendingCount();
  useCloseWhenNarrow(Boolean(anchor), () => setAnchor(null));
  const panel = user ? hasAnyVisible(user) : false;
  const member = user ? isMemberAdmin(user) : false;
  if (!panel && !member && !worksInQueue) return null;

  const active =
    pathname.startsWith("/stamboken/admin") ||
    pathname.startsWith("/stamboken/registrera") ||
    pathname.startsWith("/stamboken/handbok") ||
    pathname.startsWith("/medlem");
  const go = (href: string) => () => {
    setAnchor(null);
    leavePage();
    router.push(href);
  };
  // Array (not Fragment) children: MUI Menu walks direct children for focus.
  const items = [
    worksInQueue && (
      <MenuItem key="registrera" onClick={go("/stamboken/registrera")}>
        Registrera kanin
      </MenuItem>
    ),
    panel && (
      <MenuItem key="admin" onClick={go("/stamboken/admin")}>
        Adminpanel
      </MenuItem>
    ),
    member && (
      <MenuItem key="ansokningar" onClick={go("/medlem/ansokningar")}>
        {pending > 0 ? `Medlemsansökningar (${pending})` : "Medlemsansökningar"}
      </MenuItem>
    ),
    member && (
      <MenuItem key="matrikel" onClick={go("/medlem/matrikel")}>
        Matrikel
      </MenuItem>
    ),
    member && (
      <MenuItem key="statistik" onClick={go("/medlem/statistik")}>
        Statistik
      </MenuItem>
    ),
    worksInQueue && (
      <MenuItem key="handbok" onClick={go("/stamboken/handbok")}>
        Handbok
      </MenuItem>
    ),
  ].filter(Boolean);

  return (
    <>
      <button
        type="button"
        className={`${styles.navItem} ${styles.navKnapp} ${active ? styles.navItemActive : ""}`}
        aria-haspopup="true"
        aria-expanded={Boolean(anchor)}
        data-tour="admin-menu"
        onClick={(e) => setAnchor(e.currentTarget)}
      >
        {t("sidebar.administrera")}
        <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
          <path
            d="m6 9 6 6 6-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
        </svg>
      </button>
      <Menu
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
        transformOrigin={{ vertical: "top", horizontal: "left" }}
      >
        {items}
      </Menu>
    </>
  );
}
