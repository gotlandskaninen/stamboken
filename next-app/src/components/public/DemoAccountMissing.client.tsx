"use client";

import { Box, Button, Link, Paper, Typography } from "@mui/material";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { switchMode } from "@/components/shell/ModeSwitch.client";
import { useSignOut } from "@/components/shell/useAccount";

/**
 * Friendly demo-lockout page (code review CR-02, user-approved copy).
 *
 * Rendered by the dashboard layout INSTEAD of the dashboard when the session is
 * valid in prod but herdbook_demo has no account for it and api-test could not
 * add one (#364), usually because the member row is newer than the demo's copy. The session/mode decision is made
 * server-side (requireDashboardSession, ADR-0008). `canSwitch`: the account has
 * access to riktiga stamboken, so the way out is back there.
 */
export function DemoAccountMissing({ canSwitch }: { canSwitch?: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const goBack = () =>
    start(async () => {
      setFailed(false);
      const outcome = await switchMode("prod");
      if (outcome === "switched") router.refresh();
      setFailed(outcome === "failed");
    });
  const signOut = useSignOut();
  return (
    <Box
      sx={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        p: 3,
      }}
    >
      <Paper sx={{ maxWidth: 520, p: 4, textAlign: "center" }}>
        <Typography variant="h4" component="h1" gutterBottom>
          Ditt konto finns inte i testmiljön ännu
        </Typography>
        <Typography sx={{ mb: 3 }}>
          Testmiljön är en kopia av riktiga stamboken, och ditt konto kunde inte
          läggas in där automatiskt. Det beror oftast på att dina
          medlemsuppgifter är nyare än kopian. Hör av dig till
          stamboken@gotlandskaninen.se om du vill komma in.
        </Typography>
        <Typography sx={{ mb: 3 }}>
          Har du ett pappersintyg som ska läsas in? Mejla ett foto av det till{" "}
          <Link href="mailto:stamboken@gotlandskaninen.se">
            stamboken@gotlandskaninen.se
          </Link>
          .
        </Typography>
        <Box
          sx={{
            display: "flex",
            flexWrap: "wrap",
            gap: 2,
            justifyContent: "center",
          }}
        >
          {canSwitch && (
            <Button variant="contained" onClick={goBack} disabled={pending}>
              {pending ? t("mode.pending") : t("mode.prod.switch")}
            </Button>
          )}
          <Button
            variant={canSwitch ? "outlined" : "contained"}
            onClick={signOut}
          >
            Logga ut
          </Button>
        </Box>
        {failed && (
          <Typography role="alert" color="error" sx={{ mt: 2 }}>
            {t("mode.prod.failed")}
          </Typography>
        )}
      </Paper>
    </Box>
  );
}
