import path from "node:path";

// The handbook is for those who work in the intake queue (admin, genbanksansvarig,
// genbankshjälpare), so it lives outside public/ and is served only to them
// (next.config.js traces the folder into the standalone build).
export const HANDBOK_DIR = path.join(process.cwd(), "content", "handbok");
export const HANDBOK_IMAGE_URL = "/stamboken/handbok/bild/";
