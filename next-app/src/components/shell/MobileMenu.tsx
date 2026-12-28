"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useUser } from "@/lib/user-context";
import {
  hasAnyVisible,
  isMemberAdmin,
} from "@/app/(app)/stamboken/(dashboard)/admin/_components/navConfig";
import {
  badgeLabel,
  genebanksFor,
  mayFetchForms,
  navItemsFor,
  resurserFor,
} from "./nav-items";
import { SbIcon, type SbIconName } from "./SbIcon";
import { usePendingCount, useSignOut } from "./useAccount";
import styles from "./topbar.module.css";

export function MobileMenu({
  onNavigate,
  onTyckTill,
  onTour,
  modeLabel = null,
  onModeSwitch,
  worksInQueue = false,
  unread = 0,
  needsYou = 0,
}: {
  onNavigate: () => void;
  onTyckTill: () => void;
  /** Absent when the tour is not available. */
  onTour?: () => void;
  modeLabel?: string | null;
  onModeSwitch?: () => void;
  worksInQueue?: boolean;
  unread?: number;
  /** The cases in the Inkorg that need the user. */
  needsYou?: number;
}) {
  const pathname = usePathname();
  const { t } = useTranslation();
  const user = useUser();
  const pending = usePendingCount();
  const signOut = useSignOut();
  const hasHerd = !!user?.is_owner?.length;
  const panel = user ? hasAnyVisible(user) : false;
  const member = user ? isMemberAdmin(user) : false;

  const badge = (count: number, says: string) =>
    count > 0 && (
      <span className={styles.navBadge} aria-label={says}>
        {badgeLabel(count)}
      </span>
    );
  const link = (
    key: string,
    href: string,
    icon: SbIconName,
    label: string,
    extra?: ReactNode,
  ) => {
    const active = pathname.startsWith(href);
    return (
      <Link
        key={key}
        href={href}
        onClick={onNavigate}
        className={`${styles.mobileNavItem} ${active ? styles.mobileNavItemActive : ""}`}
        aria-current={active ? "page" : undefined}
      >
        <SbIcon name={icon} size={18} />
        {label}
        {extra}
      </Link>
    );
  };
  const action = (icon: SbIconName, label: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      className={`${styles.mobileNavItem} ${styles.mobileNavButton}`}
    >
      <SbIcon name={icon} size={18} />
      {label}
    </button>
  );

  return (
    <nav className={styles.mobileNav} aria-label="Mobilmeny">
      {/* Headings, so a screen reader can jump between the groups. */}
      <h2 className={styles.mobileNavRubrik}>{t("sidebar.stamboken")}</h2>
      {navItemsFor(
        worksInQueue,
        hasHerd,
        genebanksFor(user).length > 0,
        !!user?.listings,
      ).map((item) =>
        link(
          item.key,
          item.href,
          item.icon,
          t(item.i18nKey),
          item.key === "inkorg" &&
            badge(needsYou, t("sidebar.needsYou", { count: needsYou })),
        ),
      )}
      <h2 className={styles.mobileNavRubrik} id="mobil-resurser">
        {t("sidebar.resurser")}
      </h2>
      <ul className={styles.mobileNavLista} aria-labelledby="mobil-resurser">
        {resurserFor(mayFetchForms(user)).map((r) => {
          const active = pathname.startsWith(r.href);
          return (
            <li key={r.key}>
              <Link
                href={r.href}
                onClick={onNavigate}
                className={`${styles.mobileNavItem} ${active ? styles.mobileNavItemActive : ""}`}
                aria-current={active ? "page" : undefined}
              >
                <SbIcon name={r.icon} size={18} />
                {t(r.i18nKey)}
              </Link>
            </li>
          );
        })}
      </ul>
      {(panel || member || worksInQueue) && (
        <>
          <h2 className={styles.mobileNavRubrik}>
            {t("sidebar.administrera")}
          </h2>
          {worksInQueue &&
            link(
              "registrera",
              "/stamboken/registrera",
              "camera",
              "Registrera kanin",
            )}
          {panel && link("admin", "/stamboken/admin", "cog", "Adminpanel")}
          {member && (
            <>
              {link(
                "ansokningar",
                "/medlem/ansokningar",
                "users",
                pending > 0
                  ? `Medlemsansökningar (${pending})`
                  : "Medlemsansökningar",
              )}
              {link("matrikel", "/medlem/matrikel", "book", "Matrikel")}
              {link("statistik", "/medlem/statistik", "chart", "Statistik")}
            </>
          )}
          {worksInQueue &&
            link("handbok", "/stamboken/handbok", "book", "Handbok")}
        </>
      )}
      <h2 className={styles.mobileNavRubrik}>{t("sidebar.hjalpOchKonto")}</h2>
      {link("profil", "/stamboken/profil", "user", t("sidebar.profil"))}
      {link(
        "notiser",
        "/stamboken/notiser",
        "bell",
        "Notiser",
        badge(unread, `${badgeLabel(unread)} olästa notiser`),
      )}
      {link(
        "inskick",
        "/stamboken/inskick",
        "camera",
        t("sidebar.minaInskick"),
      )}
      {link("manual", "/stamboken-online/manual", "book", "Manual")}
      {onTour && action("star", t("tour.start"), onTour)}
      {action("message", "Tyck till", onTyckTill)}
      {modeLabel && onModeSwitch && (
        <>
          <hr className={styles.mobileSep} />
          {action("globe", modeLabel, onModeSwitch)}
        </>
      )}
      <hr className={styles.mobileSep} />
      {action("logout", "Logga ut", () => {
        onNavigate(); // an open menu hides an error message from screen readers
        void signOut();
      })}
    </nav>
  );
}
