import Link from "next/link";
import { notFound } from "next/navigation";
import { ApiError, fetchApi } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  fetchHandlers,
  getInboxCount,
  getNeedsYou,
  requireQueueWorker,
} from "@/lib/inkorg-server";
import { NO_INBOX } from "@/lib/inkorg";
import { NeedsYou } from "@/components/shell/NeedsYou";
import { RefreshBadge } from "@/components/shell/RefreshBadge";
import { CaseMasthead } from "./CaseMasthead";
import type { ColorOption } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";
import type { GenebankHerd } from "@/utils/saleRules";
import {
  colorNamesFor,
  lacksRole,
  reportYears,
  STATE_LABEL,
  type InboxDetail,
  type QueueList,
  type RoundRow,
} from "../lib";
import { todayStockholm } from "../../arsrapport/lib";
import { WorkView } from "./WorkView";

export const dynamic = "force-dynamic";

export default async function InkorgItemPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  const user = await requireUser();
  await requireQueueWorker();
  // Opening the item marks its notices read after the layout counted them.
  const { unread } = await getInboxCount().catch(() => NO_INBOX);
  let item: InboxDetail;
  try {
    // Logged by the API as "oppnad", and reads the caller's notices of the item.
    item = await fetchApi<InboxDetail>(`/v2/inkorg/${id}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  const [colors, genebanks, herds, handlers, myGenebanks, rounds, needsYou] =
    await Promise.all([
      fetchApi<Record<string, ColorOption[]>>("/colors").catch(() => null),
      fetchApi<{ genebanks: { id: number; name: string }[] }>("/genebanks")
        .then((r) => r.genebanks)
        .catch(() => []),
      item.genebank_id
        ? fetchApi<{ herds: GenebankHerd[] }>(
            `/v2/genebank/${item.genebank_id}/herds`,
          )
            .then((r) => r.herds)
            .catch(() => [])
        : Promise.resolve([]),
      fetchHandlers(),
      // The cheapest place for the user's genebanks: the list answers with them.
      fetchApi<QueueList>("/v2/inkorg?limit=1")
        .then((r) => r.my_genebanks ?? null)
        .catch(() => null),
      // For "Mata in årsrapporten"; without the rounds the link is left out.
      fetchApi<{ rounds: RoundRow[] }>("/v2/arsrapport/rundor")
        .then((r) => r.rounds)
        .catch(() => null),
      getNeedsYou(), // after the opening, which reads the item's news
    ]);
  // The colour list of the item's genebank, not of its herd: it may have none.
  const colorNames = colorNamesFor(
    colors,
    genebanks.find((g) => g.id === item.genebank_id)?.name,
  );
  // An item without a genebank (a mail from a sender the register does not know): each genebank's list by its
  // letter, picked by the number typed. null when the lists could not be fetched.
  // shortcut: a genebank's initial is its herds' letter (G, M), which the backend finds from its herds
  // (_genebank_of_letter); read the herds if a genebank's ever starts with another letter.
  const colorsByLetter = item.genebank_id
    ? undefined
    : colors && genebanks.length
      ? Object.fromEntries(
          genebanks.map((g) => [
            g.name.charAt(0).toUpperCase(),
            colorNamesFor(colors, g.name),
          ]),
        )
      : null;

  return (
    <>
      <RefreshBadge unread={unread} />
      <NeedsYou count={needsYou} />
      <CaseMasthead
        item={item}
        meta={`${item.herd ?? "Okänd besättning"} · ${STATE_LABEL[item.state] ?? item.state}`}
        actions={
          <Link
            href="/stamboken/inkorg"
            className="sb-btn sb-btn-secondary sb-btn-sm"
          >
            Till kön
          </Link>
        }
      />
      <WorkView
        item={item}
        user={{
          id: user.id,
          is_admin: user.is_admin,
          is_manager: user.is_manager,
        }}
        noRole={lacksRole(
          { id: user.id, is_admin: user.is_admin, is_manager: user.is_manager },
          item.genebank_id,
          myGenebanks,
        )}
        colors={colorNames}
        colorsByLetter={colorsByLetter}
        herds={herds}
        people={handlers}
        reportYears={reportYears(rounds, item.genebank_id, todayStockholm())}
      />
    </>
  );
}
