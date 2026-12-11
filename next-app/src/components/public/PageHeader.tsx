import Link from "next/link";
import { Box, Button, Typography } from "@mui/material";
import { LinkButton } from "./LinkButton";
import styles from "./PageHeader.module.css";

const BLANK_PIXEL =
  "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

interface PageHeaderImage {
  /** Path under /public, e.g. "/stamboken/hero-kustvandring.jpg". */
  src: string;
  alt: string;
  /** CSS object-position for the cover crop; defaults to centre. */
  position?: string;
  /** Visible caption under the lede, e.g. which breed the photo shows. */
  caption?: string;
}

interface PageHeaderProps {
  section: string;
  title: string;
  lede?: string;
  /** Optional middle breadcrumb step between "Hem" and the section. */
  parent?: { label: string; href: string };
  /**
   * Optional button under the lede, for a page whose point is one action.
   * `file` makes it a plain link: next/link would prefetch a PDF, and the
   * server would log a download nobody made.
   */
  action?: { label: string; href: string; file?: boolean };
  /** Optional photo behind the header — same look as the CMS pages' hero. */
  image?: PageHeaderImage;
  /** Leave the photo out on phones, so the page's content starts higher. */
  hideImageOnPhone?: boolean;
}

// Light on dark: the theme's green button would vanish on the header.
const ACTION_SX = {
  mt: 6,
  bgcolor: "paper.main",
  color: "skog.main",
  "&:hover": { bgcolor: "paper.2" },
  "&.Mui-focusVisible": { outlineColor: "var(--sb-paper)" },
};

export function PageHeader({
  section,
  title,
  lede,
  parent,
  action,
  image,
  hideImageOnPhone = false,
}: PageHeaderProps) {
  const phoneImage = Boolean(image) && !hideImageOnPhone;
  const photo = (src: string) => (
    <Box
      component="img"
      fetchPriority="high"
      src={src}
      alt={image?.alt}
      sx={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        objectFit: "cover",
        objectPosition: image?.position ?? "50% 50%",
      }}
    />
  );
  return (
    <Box
      component="header"
      sx={{
        position: "relative",
        overflow: "hidden",
        bgcolor: "skog.main",
        color: "paper.main",
        ...(image && {
          display: "flex",
          flexDirection: "column",
          justifyContent: "flex-end",
          minHeight: { md: 360 },
        }),
      }}
    >
      {image && (
        // Phones: the photo is a 16:9 banner above the text (a cover crop of
        // a landscape photo behind stacked copy left only a sliver visible).
        // From md it is the backdrop behind the text, as on the CMS pages.
        <Box
          sx={{
            display: hideImageOnPhone ? { xs: "none", md: "block" } : undefined,
            position: { xs: "relative", md: "absolute" },
            inset: { md: 0 },
            aspectRatio: { xs: "16 / 9", md: "auto" },
          }}
        >
          {hideImageOnPhone ? (
            // A phone gets the blank pixel and never downloads the photo.
            <picture>
              {/* MUI's md breakpoint, where the photo shows. */}
              <source media="(min-width: 900px)" srcSet={image.src} />
              {photo(BLANK_PIXEL)}
            </picture>
          ) : (
            photo(image.src)
          )}
          <Box
            aria-hidden
            sx={{
              position: "absolute",
              inset: 0,
              background: {
                xs: "linear-gradient(180deg, rgba(31,51,34,0) 75%, rgba(31,51,34,0.85) 100%)",
                // Dark behind the text column, which is kept inside the first
                // 65% below, easing to a clear photo on the right.
                md: "linear-gradient(90deg, rgba(31,27,22,0.82) 0%, rgba(31,27,22,0.82) 65%, rgba(31,27,22,0.15) 100%)",
              },
            }}
          />
        </Box>
      )}
      <Box
        sx={{
          position: "relative",
          py: { xs: phoneImage ? 8 : 12, md: 14 },
          px: { xs: 6, md: 14 },
          // Over a photo the text stays on the dark part of the overlay, so
          // it keeps its contrast whatever the photo; a long title wraps.
          ...(image && { maxWidth: { md: "65%" } }),
        }}
      >
        <Typography
          variant="mono"
          sx={{
            // Full strength: the "Hem" link must keep 4.5:1 over a bright photo.
            color: "paper.main",
            mb: 4.5,
            display: "block",
          }}
        >
          <Link
            href="/"
            className={styles.crumb}
            style={{ color: "inherit", textDecoration: "none" }}
          >
            Hem
          </Link>
          {" / "}
          {parent && (
            <>
              <Link
                href={parent.href}
                className={styles.crumb}
                style={{ color: "inherit", textDecoration: "none" }}
              >
                {parent.label}
              </Link>
              {" / "}
            </>
          )}
          <Box component="strong" sx={{ color: "paper.main" }}>
            {section}
          </Box>
        </Typography>
        <Typography
          variant="h1"
          component="h1"
          sx={{
            color: "paper.main",
            fontSize: { xs: "40px", md: "clamp(40px, 6.4vw, 80px)" },
            lineHeight: 1,
            letterSpacing: "-0.025em",
            m: 0,
          }}
        >
          {title}
        </Typography>
        {lede && (
          <Typography
            variant="lede"
            sx={{
              mt: 4.5,
              color: "rgba(244,241,234,0.85)",
              maxWidth: 720,
              display: "block",
            }}
          >
            {lede}
          </Typography>
        )}
        {action &&
          (action.file ? (
            <Button
              component="a"
              href={action.href}
              variant="contained"
              sx={ACTION_SX}
            >
              {action.label}
            </Button>
          ) : (
            <LinkButton href={action.href} variant="contained" sx={ACTION_SX}>
              {action.label}
            </LinkButton>
          ))}
        {image?.caption && (
          <Typography
            variant="mono"
            component="p"
            sx={{
              // The caption goes with the photo it names.
              display: hideImageOnPhone
                ? { xs: "none", md: "block" }
                : undefined,
              mt: 6,
              mb: 0,
              color: "rgba(244,241,234,0.75)",
            }}
          >
            Bild: {image.caption}
          </Typography>
        )}
      </Box>
    </Box>
  );
}
