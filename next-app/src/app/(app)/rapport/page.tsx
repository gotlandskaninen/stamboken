import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { isTestHost } from "@/lib/mode";
import { hasReportFilm } from "@/lib/films-server";
import { codeLoginEnabled } from "@/lib/code-login-enabled";
import { buildId } from "@/lib/buildId";
import { NewVersion } from "@/components/shell/NewVersion.client";
import { contactList } from "./contacts";
import { LinkGate, type Missing } from "./LinkGate";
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
  getGenebankHerds,
  getMothers,
  getMine,
  getReport,
  reportMissingParent,
  reportPurchase,
  requestPurchase,
  saveDraft,
  sendPurchasePhotos,
  submitReport,
  submitCompletion,
  withdrawReport,
} from "./actions";
import { ReportForm } from "../stamboken/(dashboard)/arsrapport/ReportForm";
import styles from "../stamboken/(dashboard)/arsrapport/arsrapport.module.css";

export const dynamic = "force-dynamic";

const actions = {
  askForHelp,
  saveDraft,
  dryRun,
  dryRunCompletion,
  submitReport,
  submitCompletion,
  withdrawReport,
  addLitter,
  changeLitter,
  deletePendingLitter,
  sendKit,
  getFathers,
  getMothers,
  reportMissingParent,
  reportPurchase,
  sendPurchasePhotos,
  findPurchaseRabbit,
  searchPurchaseRabbits,
  requestPurchase,
};

// The page behind a member's personal link. The server renders from the code session in the cookie; LinkGate, in the
// browser, first turns a link's #token into that session (the server never sees what follows #).
export default async function RapportPage({
  searchParams,
}: {
  searchParams: Promise<{ kod?: string }>;
}) {
  const { kod } = await searchParams;
  const wanted = /^\d{1,18}$/.test(kod ?? "") ? Number(kod) : null;
  const mine = await getMine();
  if (!mine.ok)
    return <LinkGate missing={mine.problem.status === 401 ? "ute" : "fel"} />;

  const entries = mine.data;
  if (!entries.length) return <LinkGate missing="ingen" />;
  const entry =
    wanted !== null
      ? entries.find((m) => m.code_id === wanted)
      : entries.length === 1
        ? entries[0]
        : undefined;
  if (wanted === null && entries.length > 1)
    return (
      <LinkGate>
        <div className={styles.root}>
          <h1 className={styles.title}>Välj besättning</h1>
          <ul style={{ listStyle: "none", padding: 0 }}>
            {entries.map((m) => (
              <li key={m.code_id} style={{ margin: "0 0 12px" }}>
                <a
                  href={`/rapport?kod=${m.code_id}`}
                  className={`sb-btn ${styles.btn}`}
                >
                  {m.herd}
                  {m.herd_name ? ` · ${m.herd_name}` : ""}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </LinkGate>
    );
  if (!entry) return <LinkGate missing="ingen" />;

  const report = await getReport(entry.herd, entry.year);
  if (!report.ok) {
    const { status, extensions } = report.problem;
    if (
      (status === 403 && extensions?.code === "lank_ogiltig") ||
      status === 404
    )
      redirect("/rapport/ogiltig");
    const missing: Missing = status === 401 ? "ute" : "fel";
    return <LinkGate missing={missing} />;
  }
  const testHost = isTestHost(await headers());
  // Off in the testmiljö (fråga 9), and codeLoginEnabled asks production.
  const accountOffer = !testHost && (await codeLoginEnabled());
  const film = await hasReportFilm();
  return (
    <LinkGate chosen={wanted !== null}>
      {/* Only beside the form: elsewhere under /rapport the link's token may still be in memory, and a reload drops it. */}
      <main style={{ "--new-version-top": "0px" } as React.CSSProperties}>
        <NewVersion version={buildId()} />
        <ReportForm
          key={`${entry.herd}-${entry.year}`}
          link
          loginTip={(entry.login_tip && !testHost) || undefined}
          env="prod"
          accountOffer={accountOffer}
          film={film}
          view={report.data}
          actions={{
            ...actions,
            getGenebankHerds: getGenebankHerds.bind(
              null,
              entry.herd,
              entry.year,
            ),
          }}
          stickyTop={0}
          contact={report.data.read_only ? await contactList() : undefined}
        />
      </main>
    </LinkGate>
  );
}
