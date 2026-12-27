import { cache } from "react";
import { notFound } from "next/navigation";
import { fetchApi } from "./api";
import { NO_INBOX, type InboxCount, type MenuCount } from "./inkorg";
import type { GenebankHerd } from "@/utils/saleRules";
import type { Person } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

/** The unread notices and whether the user works in the queue; one call per request, shared by layout and pages. */
export const getInboxCount = cache(() =>
  fetchApi<InboxCount>("/v2/inkorg/notiser/antal"),
);

/** How many cases need the user now; not cached, as opening one changes it. null when it cannot be read. */
export const getNeedsYou = () =>
  fetchApi<{ needs_you: number }>("/v2/inkorg/behover-dig")
    .then((r) => r.needs_you)
    .catch(() => null);

/** The menu's numbers. It must render also when they are unavailable. */
export async function getMenuCount(): Promise<MenuCount> {
  const count = await getInboxCount().catch(() => NO_INBOX);
  return {
    ...count,
    needs_you: count.works_in_queue ? ((await getNeedsYou()) ?? 0) : 0,
  };
}

/** The Inkorg pages are for the queue's workers; 404 for everyone else, as the admin pages do (no enumeration). */
export async function requireQueueWorker(): Promise<void> {
  if (!(await getInboxCount()).works_in_queue) notFound();
}

export type HerdOption = GenebankHerd & { genebank_id: number };

/**
 * The herds of every genebank the user can see, or of those `only` keeps, for
 * someone who works in the queue (the API lets them upload for any herd).
 */
export async function searchableHerds(
  only: (genebankId: number) => boolean = () => true,
): Promise<HerdOption[]> {
  const { genebanks } = await fetchApi<{ genebanks: { id: number }[] }>(
    "/genebanks",
  ).catch(() => ({ genebanks: [] }));
  const lists = await Promise.all(
    genebanks
      .filter((g) => only(g.id))
      .map((g) =>
        fetchApi<{ herds: GenebankHerd[] }>(`/v2/genebank/${g.id}/herds`)
          .then((r) => r.herds.map((h) => ({ ...h, genebank_id: g.id })))
          .catch(() => []),
      ),
  );
  return lists.flat();
}

/** Everyone the queue can assign to: id and name only (GET /v2/inkorg/handlaggare). */
export const fetchHandlers = () =>
  fetchApi<{ people: Person[] }>("/v2/inkorg/handlaggare")
    .then((r) => r.people)
    .catch(() => []);
