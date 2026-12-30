/** The line that opens each section about the ads in the manual and the handbook. */
export const ADS_CLOSED =
  "Annonserna är inte öppna än. Föreningen säger till när de öppnar.";

/**
 * The guides as the ads' switch (#60) says they should read: off, a section that opens with ADS_CLOSED shows only
 * its heading and that line; on, the line and the "when the ads have opened" asides are gone.
 */
export function adSections(markdown: string, open: boolean): string {
  if (open)
    return markdown
      .replaceAll(`${ADS_CLOSED}\n\n`, "")
      .replaceAll(" (när annonserna har öppnat)", "");
  const lines = markdown.split("\n");
  const out: string[] = [];
  let hidden = 0; // the level of the section being left out
  lines.forEach((line, i) => {
    const level = /^(#+) /.exec(line)?.[1].length;
    if (hidden && (!level || level > hidden)) return;
    hidden = 0;
    out.push(line);
    if (!level) return;
    // the manual has route comments between a heading and its first text
    let first = i + 1;
    while (/^(<!--.*-->)?$/.test(lines[first] ?? "-")) first++;
    if (lines[first] === ADS_CLOSED) {
      hidden = level;
      out.push("", ADS_CLOSED, "");
    }
  });
  return out.join("\n");
}
