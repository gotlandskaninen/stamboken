import { getFilms } from "@/lib/films-server";
import { readManual } from "@/lib/manual-server";
import { manualSearchPages } from "@/lib/manualQuestions";
import { manualSections } from "@/lib/manualSections";

// The ads' switch decides what is in it, so it is made for each request.
export const dynamic = "force-dynamic";

/** The manual's text for the search, which runs in the browser: what someone types never comes here. */
export async function GET() {
  const [markdown, films] = await Promise.all([readManual(), getFilms()]);
  return Response.json(manualSearchPages(manualSections(markdown), films));
}
