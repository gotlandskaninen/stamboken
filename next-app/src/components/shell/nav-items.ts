import type { SbIconName } from "./SbIcon";

// From this width the top links show; below it the drawer (topbar.module.css).
export const WIDE_NAV = "(min-width:1280px)";

// Single source of truth for the dashboard's primary nav (topbar + mobile).
// i18nKey reuses the existing sidebar.* keys (messages/*.json) so the copy and
// the i18n e2e assertions stay valid after the template sidebar's removal.
// Deliberately breeder-facing only: role-gated surfaces (Adminpanel, /medlem)
// live under Administrera (AdminMenu / the drawer group), the account in AvatarMenu.
export const NAV_ITEMS: {
  key: string;
  i18nKey: string;
  href: string;
  icon: SbIconName;
}[] = [
  {
    key: "min-besattning",
    i18nKey: "sidebar.minBesattning",
    href: "/stamboken/min-besattning",
    icon: "home",
  },
  {
    key: "alla-kaniner",
    i18nKey: "sidebar.allaKaniner",
    href: "/stamboken/alla-kaniner",
    icon: "search",
  },
  {
    key: "genetik",
    i18nKey: "sidebar.genetik",
    href: "/stamboken/genetik",
    icon: "dna",
  },
  {
    key: "provparning",
    i18nKey: "sidebar.provparning",
    href: "/stamboken/provparning",
    icon: "heart",
  },
];

export type NavItem = (typeof NAV_ITEMS)[number];

// "Resurser": reference material for logged-in members, a submenu so the top menu does not grow with it.
export const RESURSER: NavItem[] = [
  {
    key: "fargatlas",
    i18nKey: "sidebar.fargatlas",
    href: "/stamboken/fargatlas",
    icon: "palette",
  },
  {
    key: "avelsrad",
    i18nKey: "sidebar.avelsrad",
    href: "/stamboken/avelsrad",
    icon: "book",
  },
  {
    key: "blanketter",
    i18nKey: "sidebar.blanketter",
    href: "/stamboken/blanketter",
    icon: "book",
  },
];

// The same rule as the download in Flask: a herd, or a manager or admin.
export function mayFetchForms(
  user:
    | { is_owner?: unknown[] | null; is_manager?: unknown; is_admin?: boolean }
    | null
    | undefined,
): boolean {
  return !!(user?.is_owner?.length || user?.is_manager || user?.is_admin);
}

// "Blanketter" only for those who may fetch them.
export function resurserFor(forms: boolean) {
  return RESURSER.filter((r) => forms || r.key !== "blanketter");
}

// The genebanks whose Genetik page the user may open: the one rule for the menu and the page.
export function genebanksFor(
  user: { is_admin?: boolean; is_manager?: number[] | null } | null | undefined,
): number[] {
  return user?.is_admin ? [1, 2] : user?.is_manager || [];
}

// "Genetik" only for those with a genebank above; "Min besättning" only for those who own a herd; "Inkorg" only for those who work
// in the intake queue (works_in_queue from /v2/inkorg/notiser/antal); "Annonser" only while the public ads are on.
export function navItemsFor(
  worksInQueue: boolean,
  hasHerd: boolean,
  genetics = false,
  listings = false,
): NavItem[] {
  return [
    ...NAV_ITEMS.filter(
      (i) =>
        (hasHerd || i.key !== "min-besattning") &&
        (genetics || i.key !== "genetik"),
    ),
    ...(listings
      ? [
          {
            key: "annonser",
            i18nKey: "sidebar.annonser",
            href: "/stamboken/annonser",
            icon: "pin" as const,
          },
        ]
      : []),
    {
      key: "arsrapport",
      i18nKey: "sidebar.arsrapport",
      href: "/stamboken/arsrapport",
      icon: "calendar",
    },
    ...(worksInQueue
      ? [
          {
            key: "inkorg",
            i18nKey: "sidebar.inkorg",
            href: "/stamboken/inkorg",
            icon: "mail" as const,
          },
        ]
      : []),
  ];
}

export function badgeLabel(unread: number): string | null {
  if (unread <= 0) return null;
  return unread > 99 ? "99+" : String(unread);
}
