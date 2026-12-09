import { ReactNode } from "react";
import { Box } from "@mui/material";
import { StambokenThemeProvider } from "@/components/public/StambokenThemeProvider";
import { PublicNav } from "@/components/public/PublicNav";
import { PublicFooter } from "@/components/public/PublicFooter";
import { TyckTillTab } from "@/components/tyck-till/TyckTillDialog.client";

export const dynamic = "force-dynamic";

export const metadata = {
  title: {
    template:
      "%s | Föreningen Gotlandskaninen – bevarande av svenska lantraskaniner",
    default: "Föreningen Gotlandskaninen – bevarande av svenska lantraskaniner",
  },
  description:
    "Föreningen Gotlandskaninen bevarar gotlandskanin och mellerudskanin – utrotningshotade svenska husdjursraser – genom EU-stödd genbanksverksamhet sedan 1984.",
  keywords: [
    "gotlandskanin",
    "mellerudskanin",
    "lantraskanin",
    "genbank",
    "kaninavel",
    "bevarande",
    "föreningen gotlandskaninen",
  ],
  authors: [
    { name: "Föreningen Gotlandskaninen", url: "https://gotlandskaninen.se/" },
  ],
  metadataBase: new URL("https://gotlandskaninen.se"),
};

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <Box>
      <StambokenThemeProvider>
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            minHeight: "100vh",
          }}
        >
          {/* Keyboard users skip the menu; hidden until it has focus. */}
          <Box
            component="a"
            href="#innehall"
            sx={{
              position: "absolute",
              left: 16,
              top: -100,
              zIndex: 3000,
              bgcolor: "skog.main",
              color: "paper.main",
              px: 4,
              py: 3,
              borderRadius: "6px",
              fontWeight: 600,
              textDecoration: "none",
              "&:focus": { top: 12 },
            }}
          >
            Hoppa till innehållet
          </Box>
          <PublicNav />
          <Box
            component="main"
            id="innehall"
            tabIndex={-1}
            // scrollMarginTop: the skip link lands below the sticky menu.
            sx={{
              flexGrow: 1,
              scrollMarginTop: "72px",
              "&:focus": { outline: "none" },
            }}
          >
            {children}
          </Box>
          <PublicFooter />
          <TyckTillTab />
        </Box>
      </StambokenThemeProvider>
    </Box>
  );
}
