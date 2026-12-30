import { stat } from "node:fs/promises";
import path from "node:path";
import { Button } from "@mui/material";
import { MANUAL_DIR, MANUAL_IMAGE_URL } from "@/lib/manual-server";

const FILE = "stamboken-manual.pdf";

/** The manual to download; nothing when the image was built without it (.github/actions/manual-pdf). */
export async function ManualPdf() {
  const file = await stat(path.join(MANUAL_DIR, FILE)).catch(() => null);
  if (!file) return null;
  return (
    <Button
      component="a"
      href={`${MANUAL_IMAGE_URL}${FILE}`}
      download
      variant="outlined"
    >
      Ladda ner manualen som PDF ({Math.round(file.size / 1e6)} MB)
    </Button>
  );
}
