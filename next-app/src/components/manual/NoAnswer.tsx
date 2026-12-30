import { Box } from "@mui/material";
import type { ReactNode } from "react";
import { LINK } from "./ManualArticle";

/** Where to ask when the manual does not answer. */
export function NoAnswer({
  ask = (
    <>
      Fråga din genbanksansvarig, eller mejla{" "}
      <a href="mailto:stamboken@gotlandskaninen.se">
        stamboken@gotlandskaninen.se
      </a>
      .
    </>
  ),
  children,
}: {
  ask?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Box
      sx={{
        mt: 8,
        p: 5,
        bgcolor: "paper.2",
        borderRadius: "6px",
        "& p": { m: 0 },
        "& p a": LINK,
      }}
    >
      <p>
        <strong>Fick du inte svar?</strong> {ask}
      </p>
      {children && <Box sx={{ mt: 4 }}>{children}</Box>}
    </Box>
  );
}
