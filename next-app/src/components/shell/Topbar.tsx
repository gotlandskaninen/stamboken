"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import {
  Avatar,
  Box,
  Drawer,
  IconButton,
  Typography,
  useMediaQuery,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { TopbarNav } from "./TopbarNav";
import { MobileMenu } from "./MobileMenu";
import { LanguageToggle } from "./LanguageToggle";
import { NotificationBell } from "./NotificationBell";
import { AvatarMenu } from "./AvatarMenu";
import { AdminMenu } from "./AdminMenu";
import { useModeSwitch } from "./ModeSwitch.client";
import { useAccount } from "./useAccount";
import { useNeedsYou } from "./useNeedsYou";
import { useStartTour } from "@/components/tour/Tour.client";
import {
  adminRoleLine,
  isMemberAdmin,
} from "@/app/(app)/stamboken/(dashboard)/admin/_components/navConfig";
import { badgeLabel, genebanksFor, WIDE_NAV, mayFetchForms } from "./nav-items";
import { TyckTillDialog } from "@/components/tyck-till/TyckTillDialog.client";
import { SbIcon } from "./SbIcon";
import { NO_INBOX, type InboxCount } from "@/lib/inkorg";
import styles from "./topbar.module.css";

export function Topbar({ inbox = NO_INBOX }: { inbox?: InboxCount }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [tyckTillOpen, setTyckTillOpen] = useState(false);
  const pathname = usePathname();
  const { user, displayName, initials, profilePicture } = useAccount();
  const modeSwitch = useModeSwitch();
  const startTour = useStartTour();
  // The tour starts once the drawer has finished closing, so its focus return
  // does not pull focus out of the tour.
  const tourAfterClose = useRef(false);
  const { t } = useTranslation();
  // on the phone: what needs the user in the Inkorg before what they have not read
  const [needsYou, askAgain] = useNeedsYou(inbox);
  const pip = badgeLabel(needsYou === null ? 0 : needsYou || inbox.unread);
  // From WIDE_NAV the top links show and the menu button hides; a drawer left open closes.
  const wide = useMediaQuery(WIDE_NAV);
  // Closed for good, not just hidden: narrowing again must not reopen it.
  if (wide && mobileOpen) setMobileOpen(false);

  // Close the mobile menu whenever the route changes.
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  return (
    <header
      className={styles.topbar}
      // Inkorg pressed on the Inkorg itself reads the list again, with the same address
      onClickCapture={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('a[href="/stamboken/inkorg"]')
        )
          askAgain();
      }}
    >
      <div className={styles.inner}>
        <div className={styles.left}>
          <button
            type="button"
            className={styles.menuBtn}
            aria-label={
              needsYou
                ? `Meny, ${t("sidebar.needsYou", { count: needsYou })}`
                : pip
                  ? `Meny, ${pip} olästa notiser`
                  : "Meny"
            }
            data-tour="menu"
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((v) => !v)}
          >
            <SbIcon name="menu" size={22} />
            {pip && (
              <span
                className={`${styles.navBadge} ${styles.menuPip}`}
                aria-hidden="true"
              >
                {pip}
              </span>
            )}
          </button>
          <Link href="/stamboken/min-besattning" className={styles.wordmark}>
            <Image
              src="/stamboken/logo.png"
              alt=""
              width={33}
              height={33}
              className={styles.emblem}
            />
            <span className={styles.wordmarkText}>Stamboken</span>
          </Link>
          <TopbarNav
            worksInQueue={inbox.works_in_queue}
            needsYou={needsYou ?? 0}
            hasHerd={!!user?.is_owner?.length}
            forms={mayFetchForms(user)}
            genetics={genebanksFor(user).length > 0}
            listings={!!user?.listings}
          />
          <span className={styles.wideOnly}>
            <AdminMenu worksInQueue={inbox.works_in_queue} />
          </span>
        </div>
        <div className={styles.right}>
          <LanguageToggle />
          <NotificationBell />
          <span className={styles.wideOnly}>
            <AvatarMenu unread={inbox.unread} />
          </span>
        </div>
      </div>
      {/* MUI Drawer: closes on a tap outside, on Escape and with ✕, and
          returns focus to the menu button; same as the public site's menu. */}
      <Drawer
        anchor="left"
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        slotProps={{
          paper: {
            role: "dialog",
            "aria-label": "Meny",
            sx: { width: 300, bgcolor: "paper.main" },
          },
          transition: {
            onExited: () => {
              if (tourAfterClose.current) startTour?.();
              tourAfterClose.current = false;
            },
          },
        }}
      >
        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            p: 2,
            borderBottom: 1,
            borderColor: "line.main",
          }}
        >
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              minWidth: 0,
            }}
          >
            <Avatar
              src={profilePicture || undefined}
              alt=""
              sx={{
                width: 36,
                height: 36,
                bgcolor: "var(--sb-skog)",
                color: "#fff",
                fontFamily: "var(--sb-mono)",
                fontSize: 14,
              }}
            >
              {initials}
            </Avatar>
            <Box sx={{ minWidth: 0 }}>
              <Typography noWrap sx={{ fontWeight: 600 }}>
                {displayName}
              </Typography>
              {user && isMemberAdmin(user) && (
                <Typography
                  variant="caption"
                  sx={{ display: "block", color: "ink.main", opacity: 0.7 }}
                >
                  {adminRoleLine(user)}
                </Typography>
              )}
            </Box>
          </Box>
          <IconButton
            aria-label="Stäng menyn"
            onClick={() => setMobileOpen(false)}
            sx={{ width: 44, height: 44, color: "ink.main" }}
          >
            <CloseIcon />
          </IconButton>
        </Box>
        <MobileMenu
          onNavigate={() => setMobileOpen(false)}
          onTyckTill={() => {
            setMobileOpen(false);
            setTyckTillOpen(true);
          }}
          onTour={
            startTour
              ? () => {
                  tourAfterClose.current = true;
                  setMobileOpen(false);
                }
              : undefined
          }
          modeLabel={modeSwitch.label}
          onModeSwitch={() => {
            setMobileOpen(false);
            modeSwitch.ask();
          }}
          worksInQueue={inbox.works_in_queue}
          unread={inbox.unread}
          needsYou={needsYou ?? 0}
        />
      </Drawer>
      <TyckTillDialog
        open={tyckTillOpen}
        onClose={() => setTyckTillOpen(false)}
      />
    </header>
  );
}
