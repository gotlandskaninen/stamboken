"use client";

import { Box, Button, Link, Paper, Typography } from "@mui/material";
import { logout } from "@/app/(app)/(auth)/actions";

/**
 * Friendly demo-lockout page (code review CR-02, user-approved copy).
 *
 * Rendered by the dashboard layout INSTEAD of the dashboard when the session is
 * valid in prod but herdbook_demo has no account for it and api-test could not
 * add one (#364): the member row is newer than the demo's copy. The session/mode decision is made
 * server-side (requireDashboardSession, ADR-0008); this is a static client leaf
 * whose only interactivity is the logout button.
 */
export function DemoAccountMissing() {
  const handleSignOut = async () => {
    // Mirror AvatarMenu's logout flow: disable Google auto-select and
    // do a full reload so Google Identity Services state resets.
    if (typeof window !== "undefined" && window.google) {
      window.google.accounts.id.disableAutoSelect();
    }
    await logout();
    window.location.href = "/";
  };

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
          Testmiljön är en kopia av riktiga stamboken. Dina medlemsuppgifter är
          nyare än kopian, så ditt konto kan inte läggas in där ännu. Det kommer
          med när testmiljön uppdateras nästa gång, men under en testrunda kan
          det dröja. Hör av dig till stamboken@gotlandskaninen.se om du vill
          komma in tidigare.
        </Typography>
        <Typography sx={{ mb: 3 }}>
          Har du ett pappersintyg som ska läsas in? Mejla ett foto av det till{" "}
          <Link href="mailto:stamboken@gotlandskaninen.se">
            stamboken@gotlandskaninen.se
          </Link>
          .
        </Typography>
        <Button variant="contained" onClick={handleSignOut}>
          Logga ut
        </Button>
      </Paper>
    </Box>
  );
}
