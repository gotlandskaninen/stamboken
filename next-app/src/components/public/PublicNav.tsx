import Link from "next/link";
import Image from "next/image";
import { Box, Typography } from "@mui/material";
import print from "@/components/print/print.module.css";
import { LinkButton } from "@/components/public/LinkButton";
import { NavDropdown } from "./NavDropdown.client";
import { NavLink } from "./NavLink.client";
import { MobileDrawer } from "./MobileDrawer.client";
import { siteListingsEnabled } from "@/lib/marknad-server";
import { getNavigation } from "@/lib/payload-queries";

// Safety net used only if the CMS Navigation collection is empty/unreachable,
// so the menu never disappears. Matches the shape getNavigation() returns.
const FALLBACK_NAV_LINKS = [
  { label: "Bli medlem", href: "/bli-medlem" },
  { label: "Föreningen", href: "/foreningen" },
  { label: "Kontakt", href: "/kontakt" },
  {
    label: "Lantraskaninen",
    href: "/lantraskaninen",
    children: [
      {
        label: "Gotlandskanin",
        href: "/gotlandskanin",
        subtitle: "~200 uppfödare",
        image: "/stamboken/breed-gotlandskanin.jpg",
      },
      {
        label: "Mellerudskanin",
        href: "/mellerudskanin",
        subtitle: "~50 genbanksbesättningar",
        image: "/stamboken/breed-mellerudskanin.jpg",
      },
      {
        label: "Bli genbanksbesättning",
        href: "/bli-genbanksbesattning",
        subtitle: "så går det till",
      },
    ],
  },
  { label: "Historik", href: "/historik" },
  { label: "Stamboken", href: "/stamboken-online" },
  { label: "Forum", href: "/medlemsforum" },
];

export async function PublicNav() {
  const [cmsLinks, listings] = await Promise.all([
    getNavigation(),
    siteListingsEnabled(),
  ]);
  // The ads take the forum's place when they are switched on, also in the CMS's own menu (#60).
  const NAV_LINKS = (cmsLinks.length ? cmsLinks : FALLBACK_NAV_LINKS).map(
    (link) =>
      listings && link.href === "/medlemsforum"
        ? { ...link, label: "Annonser", href: "/annonser" }
        : link,
  );
  return (
    <Box
      component="header"
      className={print.screenOnly}
      sx={{
        position: "sticky",
        top: 0,
        zIndex: 50,
        bgcolor: "paper.main",
        borderBottom: 1,
        borderColor: "line.main",
        px: { xs: 4, md: 6, lg: 10 },
        py: 3.5,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 3,
      }}
    >
      {/* Logo + wordmark */}
      <Link
        href="/"
        style={{
          display: "flex",
          alignItems: "center",
          gap: "12px",
          textDecoration: "none",
          color: "inherit",
        }}
      >
        <Box
          sx={{
            width: 44,
            height: 44,
            borderRadius: "50%",
            overflow: "hidden",
            flexShrink: 0,
          }}
        >
          <Image
            src="/stamboken/logo.png"
            alt=""
            width={44}
            height={44}
            priority
          />
        </Box>
        <Box sx={{ lineHeight: 1 }}>
          <Typography
            sx={{
              fontFamily: "'Source Serif 4', Georgia, serif",
              fontSize: { xs: "15px", sm: "17px" },
              fontWeight: 500,
              letterSpacing: "-0.01em",
            }}
          >
            Föreningen Gotlandskaninen
          </Typography>
          <Typography
            variant="mono"
            sx={{
              fontSize: "11px",
              letterSpacing: "0.14em",
              textTransform: "uppercase",
              color: "ink.3",
              mt: 1,
              // From lg only: at 900 px the tagline, the inline nav and the
              // CTA together overflow the viewport (horizontal scroll).
              display: { xs: "none", lg: "block" },
              whiteSpace: "nowrap",
            }}
          >
            Bevarar svenska lantraskaniner sedan 1984
          </Typography>
        </Box>
      </Link>

      {/* Desktop navigation */}
      <Box
        component="nav"
        sx={{
          display: { xs: "none", md: "flex" },
          alignItems: "center",
          gap: { md: 3, lg: 5 },
        }}
      >
        {NAV_LINKS.map((link) =>
          link.children ? (
            <NavDropdown
              key={link.href}
              label={link.label}
              href={link.href}
              items={link.children}
            />
          ) : (
            <NavLink key={link.href} href={link.href} label={link.label} />
          ),
        )}
      </Box>

      {/* Right: Stamboken CTA */}
      <Box sx={{ display: "flex", alignItems: "center", gap: 3 }}>
        <LinkButton
          href="/stamboken/min-besattning"
          variant="contained"
          size="small"
          startIcon={
            <Box
              component="svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              sx={{
                width: 14,
                height: 14,
              }}
            >
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx={12} cy={7} r={4} />
            </Box>
          }
          sx={{
            display: { xs: "none", md: "inline-flex" },
            whiteSpace: "nowrap",
            flexShrink: 0,
          }}
        >
          Logga in
        </LinkButton>
        <MobileDrawer
          links={NAV_LINKS}
          cta={{ label: "Logga in", href: "/stamboken/min-besattning" }}
        />
      </Box>
    </Box>
  );
}
