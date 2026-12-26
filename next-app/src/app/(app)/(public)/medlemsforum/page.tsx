import { Box, Link, Typography } from "@mui/material";
import { LinkButton } from "@/components/public/LinkButton";
import { PageHeader } from "@/components/public/PageHeader";
import { siteListingsEnabled } from "@/lib/marknad-server";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Medlemsforum" };

const tapTarget = {
  "@media (pointer: coarse)": {
    display: "inline-block",
    minHeight: 44,
    lineHeight: "44px",
  },
};

const paragraph = {
  mt: 3,
  maxWidth: "36rem",
  fontSize: "17px",
  lineHeight: 1.65,
  color: "ink.2",
} as const;

/** From the day the ads are switched on (#60): the forum can be read until it closes. */
function ForumClosed() {
  return (
    <>
      <PageHeader
        section="Medlemsforum"
        title="Medlemsforum"
        lede="Forumet är stängt för nya inlägg. Kaniner till salu hittar du nu under Annonser."
      />
      <Box component="section" sx={{ p: { xs: "40px 24px", md: "80px 56px" } }}>
        <LinkButton href="/annonser" variant="contained">
          Till annonserna
        </LinkButton>
        <Typography sx={paragraph}>
          <strong>Vill du sälja en kanin?</strong> Logga in i{" "}
          <Link href="/stamboken/min-besattning" color="inherit" sx={tapTarget}>
            Stamboken Online
          </Link>
          , öppna kaninens sida och klicka på knappen där det står Annonsera.
          Behöver du hjälp? Mejla{" "}
          <Link
            href="mailto:stamboken@gotlandskaninen.se"
            color="inherit"
            sx={tapTarget}
          >
            stamboken@gotlandskaninen.se
          </Link>
          .
        </Typography>
        <Typography sx={paragraph}>
          <strong>Har du en fråga om avel?</strong> Fråga{" "}
          <Link href="/kontakt" color="inherit" sx={tapTarget}>
            genbanksansvarig
          </Link>{" "}
          för din ras.
        </Typography>
        <Typography sx={paragraph}>
          <strong>Letar du efter något i forumet?</strong> Det som redan står
          där kan du läsa på{" "}
          <Link
            href="https://forum.gotlandskaninen.se"
            color="inherit"
            sx={tapTarget}
          >
            forum.gotlandskaninen.se
          </Link>{" "}
          tills forumet stängs helt.
        </Typography>
      </Box>
    </>
  );
}

export default async function MedlemsforumPage() {
  if (await siteListingsEnabled()) return <ForumClosed />;
  return (
    <>
      <PageHeader
        section="Medlemsforum"
        title="Medlemsforum"
        lede="En mötesplats för dig som är medlem. Här pratar vi avel, jämför erfarenheter från egna kullar och håller kontakten med andra som föder upp gotlands- och mellerudskaniner."
        image={{
          src: "/stamboken/hero-kustvandring.jpg",
          alt: "Medlemmar på vandring längs kusten under föreningens utflykt",
          position: "50% 55%",
        }}
      />
      <Box component="section" sx={{ p: { xs: "40px 24px", md: "80px 56px" } }}>
        <Box sx={{ maxWidth: 620 }}>
          <Box sx={{ mb: 8 }}>
            <LinkButton
              href="https://forum.gotlandskaninen.se"
              variant="contained"
            >
              Till forumet
            </LinkButton>
            <Typography
              sx={{
                mt: 3,
                maxWidth: "36rem",
                fontSize: "15px",
                lineHeight: 1.65,
                color: "ink.2",
              }}
            >
              Forumet finns på forum.gotlandskaninen.se. Alla kan läsa
              annonserna där utan konto. Vill du annonsera hör du av dig till{" "}
              <Link href="/kontakt" color="inherit" sx={tapTarget}>
                genbanksansvarig
              </Link>{" "}
              för din ras, så lägger vi in annonsen. En annonsfunktion byggs i
              nya Stamboken.
            </Typography>
            <Typography
              sx={{
                mt: 2,
                maxWidth: "36rem",
                fontSize: "15px",
                lineHeight: 1.65,
                color: "ink.2",
              }}
            >
              Har du redan ett föreningskonto loggar du in med det. Behöver du
              hjälp med kontot eller inloggningen? Mejla{" "}
              <Link
                href="mailto:stamboken@gotlandskaninen.se"
                color="inherit"
                sx={tapTarget}
              >
                stamboken@gotlandskaninen.se
              </Link>
              .
            </Typography>
          </Box>
          <Typography variant="h2" sx={{ m: 0, mb: 4 }}>
            Här ses vi mellan numren av Koharen
          </Typography>
          <Typography
            sx={{ fontSize: "17px", lineHeight: 1.65, color: "ink.2" }}
          >
            Mellan tidningsutskicken och årsmötena behöver vi ett ställe att
            prata på. Det är vad forumet är till för – en mötesplats för dig som
            är registrerad medlem. Här ställer du frågor om avel, jämför hur
            dina kullar utvecklats och får råd av andra uppfödare som hållit på
            länge.
          </Typography>
          <Typography
            sx={{ mt: 4, fontSize: "17px", lineHeight: 1.65, color: "ink.2" }}
          >
            Mycket i avelsarbetet sitter i det praktiska: vilka parningar som
            fungerar, hur en kull utvecklas, vad du ska titta efter. Den
            kunskapen finns hos medlemmarna, och forumet är till för att fler
            ska få del av den. Är du inte medlem än är du välkommen att gå med:{" "}
            <Link href="/bli-medlem" color="inherit">
              så blir du medlem
            </Link>
            . Kassören svarar på frågor om medlemskap via{" "}
            <Link href="mailto:info@gotlandskaninen.se" color="inherit">
              info@gotlandskaninen.se
            </Link>
            .
          </Typography>
        </Box>
      </Box>
    </>
  );
}
