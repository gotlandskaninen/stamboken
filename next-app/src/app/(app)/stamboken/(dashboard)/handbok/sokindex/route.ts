import { HANDBOK_PATH } from "@/lib/constants";
import { guideStart, searchPages } from "@/lib/manualQuestions";
import type { SearchSource } from "@/lib/manualSearch";
import { HANDBOK_WORDS, handbokSections } from "../handbok";

export const dynamic = "force-dynamic";

/** The text for the search, for the same readers as the page. What someone types never comes here. */
export async function GET() {
  const sections = await handbokSections().catch(() => null);
  if (!sections) return new Response(null, { status: 404 });
  const { groups } = guideStart(sections, HANDBOK_PATH);
  return Response.json(
    {
      pages: searchPages(sections, groups, HANDBOK_PATH),
      words: HANDBOK_WORDS,
    } satisfies SearchSource,
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
