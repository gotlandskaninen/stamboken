import { GUIDE_PATH } from "@/lib/constants";
import { guideStart, searchPages } from "@/lib/manualQuestions";
import type { SearchSource } from "@/lib/manualSearch";
import { GUIDE_WORDS, guideSections } from "../guide";

export const dynamic = "force-dynamic";

/** The text for the search, for the same readers as the page. What someone types never comes here. */
export async function GET() {
  const sections = await guideSections().catch(() => null);
  if (!sections) return new Response(null, { status: 404 });
  const { groups } = guideStart(sections, GUIDE_PATH);
  return Response.json(
    {
      pages: searchPages(sections, groups, GUIDE_PATH),
      words: GUIDE_WORDS,
    } satisfies SearchSource,
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
