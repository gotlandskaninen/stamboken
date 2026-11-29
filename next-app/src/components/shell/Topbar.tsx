"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Box,
  Drawer,
  IconButton,
  Typography,
  useMediaQuery,
  type Theme,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { TopbarNav } from "./TopbarNav";
import { MobileMenu } from "./MobileMenu";
import { LanguageToggle } from "./LanguageToggle";
import { NotificationBell } from "./NotificationBell";
import { AvatarMenu } from "./AvatarMenu";
import { TyckTillDialog } from "@/components/tyck-till/TyckTillDialog.client";
import { SbIcon } from "./SbIcon";
import { NO_INBOX, type InboxCount } from "@/lib/inkorg";
import styles from "./topbar.module.css";

export function Topbar({ inbox = NO_INBOX }: { inbox?: InboxCount }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [tyckTillOpen, setTyckTillOpen] = useState(false);
  const pathname = usePathname();
  // From 900 px the top links show and the menu button hides; a drawer left open closes.
  const wide = useMediaQuery((theme: Theme) => theme.breakpoints.up("md"));

  // Close the mobile menu whenever the route changes.
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  return (
    <header className={styles.topbar}>
      <div className={styles.inner}>
        <div className={styles.left}>
          <button
            type="button"
            className={styles.menuBtn}
            aria-label="Meny"
            data-tour="menu"
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((v) => !v)}
          >
            <SbIcon name="menu" size={22} />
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
            unread={inbox.unread}
          />
        </div>
        <div className={styles.right}>
          <LanguageToggle />
          <NotificationBell />
          <AvatarMenu unread={inbox.unread} />
        </div>
      </div>
      {/* MUI Drawer: closes on a tap outside, on Escape and with ✕, and
          returns focus to the menu button; same as the public site's menu. */}
      <Drawer
        anchor="left"
        open={mobileOpen && !wide}
        onClose={() => setMobileOpen(false)}
        slotProps={{ paper: { sx: { width: 300, bgcolor: "paper.main" } } }}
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
          <Typography sx={{ fontWeight: 600, pl: 1 }}>Meny</Typography>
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
          worksInQueue={inbox.works_in_queue}
          unread={inbox.unread}
        />
      </Drawer>
      <TyckTillDialog
        open={tyckTillOpen}
        onClose={() => setTyckTillOpen(false)}
      />
    </header>
  );
}
