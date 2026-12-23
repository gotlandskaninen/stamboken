"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Avatar, Divider, Menu, MenuItem } from "@mui/material";
import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import { leavePage } from "@/hooks/useBackStep";
import { TyckTillDialog } from "@/components/tyck-till/TyckTillDialog.client";
import {
  adminRoleLine,
  isMemberAdmin,
} from "@/app/(app)/stamboken/(dashboard)/admin/_components/navConfig";
import { useStartTour } from "@/components/tour/Tour.client";
import { useModeSwitch } from "./ModeSwitch.client";
import { useAccount, useCloseWhenNarrow, useSignOut } from "./useAccount";
import { badgeLabel } from "./nav-items";
import styles from "./topbar.module.css";

/** The account menu (wide screens): the button with the user's name. */
export function AvatarMenu({ unread = 0 }: { unread?: number }) {
  const [anchor, setAnchor] = React.useState<null | HTMLElement>(null);
  const [tyckTillOpen, setTyckTillOpen] = React.useState(false);
  // The tour starts once the menu has closed, so the menu's focus return
  // does not pull focus out of the tour.
  const tourAfterClose = React.useRef(false);
  const startTour = useStartTour();
  const { t } = useTranslation();
  const router = useRouter();
  const { user, displayName, initials, profilePicture } = useAccount();
  const modeSwitch = useModeSwitch();
  const signOut = useSignOut();

  const closeMenu = () => setAnchor(null);
  useCloseWhenNarrow(Boolean(anchor), closeMenu);
  const go = (href: string) => () => {
    closeMenu();
    leavePage();
    router.push(href);
  };
  const avatarSx = { width: 24, height: 24 };

  return (
    <>
      <button
        type="button"
        className={styles.accountBtn}
        aria-label={
          unread > 0
            ? `Konto: ${displayName}, ${badgeLabel(unread)} olästa notiser`
            : `Konto: ${displayName}`
        }
        aria-haspopup="true"
        data-tour="user-menu"
        onClick={(e) => setAnchor(e.currentTarget)}
      >
        {profilePicture ? (
          <Avatar
            src={profilePicture}
            alt=""
            aria-hidden="true"
            sx={avatarSx}
          />
        ) : initials ? (
          <Avatar
            aria-hidden="true"
            sx={{
              ...avatarSx,
              bgcolor: "var(--sb-skog)",
              color: "#fff",
              fontFamily: "var(--sb-mono)",
              fontSize: 11,
            }}
          >
            {initials}
          </Avatar>
        ) : (
          <AccountCircleIcon aria-hidden="true" />
        )}
        <span className={styles.accountName}>{displayName.split(" ")[0]}</span>
        {unread > 0 && (
          <span className={styles.navBadge} aria-hidden="true">
            {badgeLabel(unread)}
          </span>
        )}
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
        onClose={closeMenu}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        keepMounted
        slotProps={{
          transition: {
            onExited: () => {
              if (tourAfterClose.current) startTour?.();
              tourAfterClose.current = false;
            },
          },
        }}
      >
        <MenuItem disabled>{displayName}</MenuItem>
        {user?.google_email && user.google_email !== user.email && (
          <MenuItem disabled sx={{ fontSize: "0.875rem", opacity: 0.7 }}>
            {user.google_email}
          </MenuItem>
        )}
        {user && isMemberAdmin(user) && (
          <MenuItem disabled sx={{ fontSize: "0.875rem", opacity: 0.7 }}>
            {adminRoleLine(user)}
          </MenuItem>
        )}
        <Divider />
        <MenuItem onClick={go("/stamboken/profil")}>Profil</MenuItem>
        <MenuItem onClick={go("/stamboken/notiser")}>
          {unread > 0 ? `Notiser (${unread})` : "Notiser"}
        </MenuItem>
        <MenuItem onClick={go("/stamboken/inskick")}>Mina inskick</MenuItem>
        <MenuItem onClick={go("/stamboken-online/manual")}>Manual</MenuItem>
        {startTour && (
          <MenuItem
            onClick={() => {
              tourAfterClose.current = true;
              closeMenu();
            }}
          >
            {t("tour.start")}
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            closeMenu();
            setTyckTillOpen(true);
          }}
        >
          Tyck till
        </MenuItem>
        {/* Array (not Fragment) children: MUI Menu walks direct children for
            focus/keyboard nav and rejects Fragments (WR-03, ported pattern). */}
        {modeSwitch.label && [
          <Divider key="mode-divider" />,
          <MenuItem
            key="mode-toggle"
            onClick={() => {
              closeMenu();
              modeSwitch.ask();
            }}
          >
            {modeSwitch.label}
          </MenuItem>,
        ]}
        <Divider />
        <MenuItem
          onClick={() => {
            closeMenu(); // an open menu hides an error message from screen readers
            void signOut();
          }}
        >
          Logga ut
        </MenuItem>
      </Menu>
      <TyckTillDialog
        open={tyckTillOpen}
        onClose={() => setTyckTillOpen(false)}
      />
    </>
  );
}
