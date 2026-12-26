"use client";

import { Alert, Box, Button } from "@mui/material";
import { unstable_isUnrecognizedActionError as isFromOldPage } from "next/navigation";
import { OldPageError } from "@/components/shell/OldPageError";

// A server that does not answer is not a page that does not exist
export default function ListingsError({
  error,
  retry,
}: {
  error: unknown;
  /** Asks the server again, which `reset` alone does not */
  retry: () => void;
}) {
  return (
    <Box sx={{ maxWidth: 640, mx: "auto", px: 4, py: 6 }}>
      {isFromOldPage(error) ? (
        <OldPageError />
      ) : (
        <Alert
          severity="error"
          action={
            <Button color="inherit" onClick={retry} sx={{ minHeight: 44 }}>
              Försök igen
            </Button>
          }
        >
          Vi kunde inte hämta annonserna. Försök igen.
        </Alert>
      )}
    </Box>
  );
}
