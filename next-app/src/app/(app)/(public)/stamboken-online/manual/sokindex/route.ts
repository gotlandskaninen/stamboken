import { getFilms } from "@/lib/films-server";
import { readManual } from "@/lib/manual-server";
import { manualSearchPages } from "@/lib/manualQuestions";
import type { SearchSource } from "@/lib/manualSearch";
import { manualSections } from "@/lib/manualSections";

// The ads' switch decides what is in it, so it is made for each request.
export const dynamic = "force-dynamic";

/** The manual's text for the search, which runs in the browser: what someone types never comes here. */
export async function GET() {
  const [markdown, films] = await Promise.all([readManual(), getFilms()]);
  const pages = manualSearchPages(manualSections(markdown), films);
  return Response.json({ pages } satisfies SearchSource);
}
