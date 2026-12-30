import { readModeCookieClient, type Mode } from "@/lib/mode";
import type { Answers, Numbers } from "./TranscriptionFields";

// #786: the parents written off a certificate, looked up before it is sent. Fetched from the browser and not through a
// Server Action: those run one at a time, so a slow look-up would hold back Skicka. null: nothing is said.

async function ask(url: string): Promise<Answers | null> {
  try {
    const res = await fetch(url, {
      credentials: "same-origin",
      signal: AbortSignal.timeout(10000),
    });
    return res.ok ? ((await res.json()) as { rows: Answers }).rows : null;
  } catch {
    return null;
  }
}

// As redux/api/apiSlice.ts routes the browser's own calls; another tab may have switched the mode since.
function apiBase(mode: Mode) {
  if (readModeCookieClient() !== mode) return null;
  return (
    (mode === "demo" && process.env.NEXT_PUBLIC_API_TEST_URL) ||
    (mode === "demo" ? "/api-test" : "/api")
  );
}

export async function checkCertificate(
  herd: string,
  numbers: Numbers,
  mode: Mode,
) {
  const base = apiBase(mode);
  const query = new URLSearchParams({ ...numbers, herd });
  return base === null
    ? null
    : ask(`${base}/v2/inkorg/intygskontroll?${query}`);
}

/** The report's dialogs. `link`: the link page's API base, for a member who came by the link in the mail. */
export async function checkReportCertificate(
  herd: string,
  year: number,
  numbers: Numbers,
  from: { mode: Mode } | { link: string },
) {
  const base = "link" in from ? from.link : apiBase(from.mode);
  const query = new URLSearchParams({
    ...numbers,
    ...("link" in from && { via: "lank" }),
  });
  const path = `/v2/arsrapport/besattning/${encodeURIComponent(herd)}/${year}`;
  return base === null ? null : ask(`${base}${path}/intygskontroll?${query}`);
}
