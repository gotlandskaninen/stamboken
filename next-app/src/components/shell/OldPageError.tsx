"use client";

import { Alert, Button } from "@mui/material";

/** For error.tsx when the server refused a Server Action from an older build (#679): `reset` would keep the old page. */
export function OldPageError() {
  return (
    <Alert
      severity="warning"
      sx={{ mt: 4 }}
      data-old-page="" // new-version.module.css: the row would ask for the same thing
      action={
        <Button
          color="inherit"
          size="small"
          sx={{ whiteSpace: "nowrap" }}
          onClick={() => window.location.reload()}
        >
          Ladda om
        </Button>
      }
    >
      Stamboken har uppdaterats, och det senaste du gjorde sparades inte. Ladda
      om sidan och försök igen.
    </Alert>
  );
}
