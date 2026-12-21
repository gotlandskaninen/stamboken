"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Box, Button } from "@mui/material";
import { setMode } from "@/app/(app)/(auth)/actions";
import { useMode } from "@/lib/mode-context";
import { useUser } from "@/lib/user-context";

/**
 * The page, or why an account without access to riktiga stamboken cannot see it. It reads riktiga
 * stamboken only when sb_mode is missing (a failed lookup in middleware, #320) or left over, and Flask
 * refuses it every page there; the button sets the testmiljö, where such an account belongs.
 */
export function ProdAccessGate({ children }: { children: React.ReactNode }) {
  const mode = useMode();
  const user = useUser();
  const router = useRouter();
  const [pending, start] = useTransition();
  // Without a testmiljö (base dev, CI) every account is in riktiga stamboken: nowhere to send it.
  if (
    mode !== "prod" ||
    user.v2_prod_access ||
    !process.env.NEXT_PUBLIC_API_TEST_URL
  )
    return children;
  return (
    <Box sx={{ mt: 4 }}>
      <Alert
        severity="info"
        action={
          <Button
            variant="contained"
            size="small"
            disabled={pending}
            onClick={() =>
              start(async () => {
                await setMode("demo");
                router.refresh();
              })
            }
          >
            Gå till testmiljön
          </Button>
        }
      >
        Ditt konto har inte tillgång till riktiga stamboken än. Du kan öva i
        testmiljön så länge.
      </Alert>
    </Box>
  );
}
