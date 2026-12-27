import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { ApiError, fetchApi } from "@/lib/api";
import { getNeedsYou } from "@/lib/inkorg-server";
import { NeedsYou } from "@/components/shell/NeedsYou";
import { hasReportFilm } from "@/lib/films-server";
import { MODE_COOKIE, parseMode } from "@/lib/mode";
import { RequireMode } from "@/lib/mode-context";
import {
  addLitter,
  askForHelp,
  changeLitter,
  deletePendingLitter,
  sendKit,
  dryRun,
  dryRunCompletion,
  findPurchaseRabbit,
  searchPurchaseRabbits,
  getFathers,
  getMothers,
  reportMissingParent,
  reportPurchase,
  requestPurchase,
  saveDraft,
  sellNow,
  sendPurchasePhotos,
  submitCompletion,
  submitReport,
  undoSale,
  withdrawReport,
} from "../../actions";
import { getGenebankHerds } from "../../../individ/[number]/actions";
import type { InboxDetail } from "../../../inkorg/lib";
import type { MyReport, ReportView } from "../../lib";
import { ReportForm } from "../../ReportForm";
import { PaperEntry } from "./PaperEntry";

export const dynamic = "force-dynamic";

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ herd: string; year: string }>;
  searchParams: Promise<{ post?: string }>;
}) {
  const [{ herd, year }, sp] = await Promise.all([params, searchParams]);
  if (!/^[A-Z]{1,3}[0-9]{1,6}$/.test(herd) || !/^\d{4}$/.test(year)) notFound();
  const post = /^\d+$/.test(sp.post ?? "") ? Number(sp.post) : undefined;
  // The data environment the fetch below answers from (api.ts reads the same cookie).
  const env = parseMode((await cookies()).get(MODE_COOKIE)?.value);
  let view: ReportView;
  try {
    view = await fetchApi<ReportView>(
      `/v2/arsrapport/besattning/${herd}/${year}${post ? `?post=${post}` : ""}`,
    );
  } catch (e) {
    // A paper form that is no longer the helper's to enter (sent, or handed back): Back lands on its item.
    if (post && e instanceof ApiError && e.status === 403)
      redirect(`/stamboken/inkorg/${post}`);
    if (e instanceof ApiError && (e.status === 403 || e.status === 404))
      notFound();
    throw e;
  }
  if (post && view.item) {
    // The queue item behind the paper form: its pages and its other documents.
    const item = await fetchApi<InboxDetail>(`/v2/inkorg/${post}`);
    const needsYou = await getNeedsYou(); // the form before this one is sent
    return (
      <RequireMode mode={env}>
        <NeedsYou count={needsYou} />
        <PaperEntry
          key={`${env}:${post}`}
          env={env}
          view={view}
          item={item}
          post={post}
          actions={{
            saveDraft,
            dryRun,
            submitReport,
            withdrawReport,
            reportPurchase,
            sendPurchasePhotos,
            findPurchaseRabbit,
            searchPurchaseRabbits,
            requestPurchase,
            getGenebankHerds,
            addLitter,
            changeLitter,
            getFathers,
            getMothers,
            sellNow,
            undoSale,
          }}
        />
      </RequireMode>
    );
  }
  // #565: the receipt names the member's other herds. Not for another's herd, and never worth the page.
  const mine = await fetchApi<{ reports: MyReport[] }>("/v2/arsrapport/mina")
    .then((r) => r.reports.filter((m) => m.year === view.year))
    .catch(() => []);
  const others = mine.some((m) => m.herd === herd)
    ? mine.filter((m) => m.herd !== herd && m.open && m.due).map((m) => m.herd)
    : [];
  const film = await hasReportFilm();
  return (
    <RequireMode mode={env}>
      <ReportForm
        key={env}
        others={others}
        film={film}
        env={env}
        view={view}
        actions={{
          askForHelp,
          saveDraft,
          dryRun,
          dryRunCompletion,
          submitReport,
          submitCompletion,
          withdrawReport,
          reportMissingParent,
          reportPurchase,
          sendPurchasePhotos,
          findPurchaseRabbit,
          searchPurchaseRabbits,
          requestPurchase,
          getGenebankHerds,
          addLitter,
          changeLitter,
          deletePendingLitter,
          sendKit,
          getFathers,
          getMothers,
          sellNow,
          undoSale,
        }}
        post={post}
      />
    </RequireMode>
  );
}
