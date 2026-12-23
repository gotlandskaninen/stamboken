import { buildId } from "@/lib/buildId";

export const dynamic = "force-dynamic";

// Which build the server runs, asked by open pages (NewVersion.client.tsx). It never calls Flask: a deploy is refused
// while Flask has had calls in the last ten minutes. The dot in the path keeps it out of the middleware, which may.
export function GET() {
  return Response.json(
    { version: buildId() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
