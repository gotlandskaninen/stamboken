"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MANUAL_PATH } from "@/lib/constants";
import { REPORT_FILM_ANCHOR } from "@/lib/films";
import { readModeCookieClient, type Mode } from "@/lib/mode";
import { useOptionalUser } from "@/lib/user-context";
import { readsMatrikel } from "@/components/individual/BuyerFields";
import { MbCard } from "../min-besattning/min-besattning-ui";
import type * as Actions from "./actions";
import type { getGenebankHerds } from "../individ/[number]/actions";
import type { ActionResult } from "../inkorg/actions";
import {
  CASE_STATE_TEXT,
  caseText,
  requestStateText,
  CONFLICT_TEXT,
  CONFLICT_DRAFT_TEXT,
  CONFLICT_KEPT_TEXT,
  CONFLICT_UNSENT_TEXT,
  DISEASES,
  EMPTY_ENTRY,
  detailsBody,
  emptyPaperFields,
  emptyState,
  fmtDate,
  fmtDayOrMonth,
  fmtTime,
  fromBody,
  isDone,
  keyAfter,
  lacksBuyer,
  notRecorded,
  localKey,
  matrikelBody,
  MATRIKEL_LABEL,
  newKey,
  paperKey,
  refusalText,
  REASON_MISSING_TEXT,
  laterReloadText,
  MOVED_CLEAR_TEXT,
  MOVED_SENT_TEXT,
  staleRowText,
  reportLinkPath,
  incompleteText,
  individualItem,
  editClears,
  stockholmDay,
  toBody,
  unreadableWeight,
  toDraft,
  withoutGoneBuyer,
  wordForm,
  pastLastDay,
  todayStockholm,
  autosaveAnswerKept,
  saleIsProposal,
  ENDS_MEMBERSHIP_MAIN_ONLY,
  type Completion,
  type DraftData,
  type Entry,
  type FormState,
  type Litter,
  type Membership,
  type ParentSex,
  type PendingLitter,
  type PaperField,
  type PaperFields,
  type RabbitView,
  type Receipt as ReceiptData,
  type Refusal,
  type ReportView,
  type SaldState,
  type Submission,
} from "./lib";
import { NumberRow } from "./NumberRow";
import { MemberDetails, type RemainingDetails } from "./MemberDetails";
import { PaperChanges } from "./PaperChanges";
import { KitDialog } from "./KitDialog";
import { PurchaseDialog } from "./PurchaseDialog";
import { RabbitRow, deathYears } from "./RabbitRow";
import { ClosedReport } from "./ClosedReport";
import { Receipt } from "./Receipt";
import { ReportStatus, type StatusKind } from "./ReportStatus";
import { SoldDialog } from "./SoldDialog";
import { useLeaveWarning } from "./useLeaveWarning";
import { ConfirmDialog } from "../admin/_components/ConfirmDialog";
import {
  ConfirmCountDialog,
  LitterDialog,
  type LitterDraft,
} from "./LitterDialog";
import {
  ADD_FROM_CERTIFICATE,
  AddRabbitDialog,
  AddRabbitPrompt,
  dropLinkDrafts,
} from "./AddRabbit";
import { getFormSetup, uploadPhoto } from "./rabbitActions";
import { checkReportCertificate } from "../inskick/ny/certificateCheck";
import type { ColorOption } from "../min-besattning/actions";
import type { CertificateCheck } from "../inskick/ny/TranscriptionFields";
import { LinkApiBase } from "../../../rapport/apiBase";
import { ReportHelp, ReportWatch, reportError } from "./reportError";
import { HelpDialog } from "./HelpDialog";
import type { HerdTrackingRow } from "@/lib/herdTracking";
import { VoidHerdTrackingDialog } from "@/components/individual/VoidHerdTrackingDialog";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import { LitterStatus } from "./LitterStatus";
import styles from "./arsrapport.module.css";

export type ReportActions = Pick<
  typeof Actions,
  | "saveDraft"
  | "dryRun"
  | "submitReport"
  | "withdrawReport"
  | "reportPurchase"
  | "sendPurchasePhotos"
  | "findPurchaseRabbit"
  | "searchPurchaseRabbits"
  | "requestPurchase"
> & { getGenebankHerds: typeof getGenebankHerds } & Partial<
    // the sale and purchase dialogs' herd picker
    Pick<
      typeof Actions,
      | "addLitter"
      | "changeLitter"
      | "deletePendingLitter"
      | "sendKit"
      | "getFathers"
      | "getMothers"
      | "reportMissingParent"
      | "askForHelp" // "Få hjälp" (#473), not on paper
      | "dryRunCompletion" // the focused page for the rabbits a paper form left out
      | "submitCompletion"
      | "sellNow"
      | "undoSale"
    >
  >; // "Kullar under Y", and a sale registered at once with its Ångra (the link has neither)

// "Från blankett": what the page around the form supplies (PaperEntry).
export interface PaperProps {
  documentIds: number[]; // formDocumentIds(item): the form pages still open
  intygPending: boolean; // the item's intyg come first (5.8)
  archive: (documentId: number) => Promise<ActionResult<unknown>>; // dismiss one page
  leave: (message: string | null, destination: "next" | "inbox") => void;
}
const QUEUE = "/stamboken/inkorg";
// Ångra's question (Jonas 2026-11-27): the sale in the member's words, not the history row's
type Undoing = {
  id: number;
  number: string;
  date: string;
  dayKnown: boolean;
  to: string;
};
const undoText = ({ number, date, dayKnown, to }: Undoing) => {
  const when = !date
    ? ""
    : dayKnown
      ? ` den ${fmtDate(date)}`
      : ` i ${fmtDayOrMonth(date, false)}`;
  return to === "GX1" || to === "MX1"
    ? `Försäljningen av ${number}${when} ångras. Kaninen kommer tillbaka till din besättning, och köparens uppgifter tas bort.`
    : `Försäljningen av ${number} till ${to}${when} ångras. Kaninen kommer tillbaka till din besättning.`; // no buyer details are kept
};
// The focused page's Skicka svar with no rabbit chosen; any choice clears it.
const NO_CHOICE =
  "Välj Finns kvar, Död eller Såld för minst en kanin innan du skickar.";
const UNSTATED: Entry = { ...EMPTY_ENTRY, val: "ej_angiven" };
type Gate = "draft" | "reported" | null;
const enteredFrom = (rabbits: ReportView["rabbits"], s: FormState) =>
  rabbits
    .filter((r) => {
      const v = s.rabbits[r.id]?.val;
      return v && v !== "ej_angiven";
    })
    .map((r) => r.id);
// Paper starts from the helper's own draft; a member's draft and a submitted
// report wait behind a gate (5.5).
const startFrom = (v: ReportView, isPaper: boolean) =>
  isPaper
    ? v.draft?.own
      ? fromBody(v.draft.data, v, [])
      : emptyState()
    : fromBody(v.draft?.data ?? v.report?.submitted ?? {}, v);
// #627: an answer for a rabbit that has moved since is refused, unless it is a sent one, unchanged. A sent Ej angiven
// says nothing about the rabbit, and the server takes it from no member's form: it can go.
const movedUnsent = (v: ReportView, r: RabbitView) =>
  r.state !== "att_valja" &&
  (v.report?.submitted?.rabbits?.[r.id]?.val ?? "ej_angiven") === "ej_angiven";
// #541, #627: the answers Ta bort svaret takes back
const clearable = (v: ReportView, r: RabbitView) =>
  r.frivillig || movedUnsent(v, r);
const gateOf = (v: ReportView, isPaper: boolean): Gate =>
  !isPaper
    ? null
    : v.report
      ? "reported"
      : v.draft?.own === false
        ? "draft"
        : null;
const summaryLine = (herd: string, r: ReceiptData) => {
  const { kvar, doda, salda, ej_angivna } = r.summary;
  return `${herd} inskickad: ${[
    `${kvar} finns kvar`,
    doda ? `${doda} ${wordForm(doda, "död", "döda")}` : "",
    salda ? `${salda} ${wordForm(salda, "såld", "sålda")}` : "",
    ej_angivna
      ? `${ej_angivna} ej ${wordForm(ej_angivna, "angiven", "angivna")}`
      : "",
  ]
    .filter(Boolean)
    .join(", ")}.`;
};

type Filter = "inte_klara" | "kvar" | "dod" | "sald" | "kopt" | "alla";
type Phase = "idle" | "checking" | "sending" | "timeout";
type SaveState =
  | "saved"
  | "saving"
  | "offline"
  | "elsewhere"
  | "loggedout"
  | "conflict"
  | "closed";
type FormRefusal = Refusal & { error?: React.ReactNode };
type Problem = {
  status: number;
  detail: string;
  extensions?: Record<string, unknown>;
};
type ServerDraft = {
  data: DraftData;
  updated_at: string;
  submission_key: string | null;
};

const AUTOSAVE_MS = 2000;
const BIG_LIST = 30;
// #541 (Jonas 2026-12-15): the list's optional part
export const OLDER_TEXT =
  "De här kaninerna står i din besättning i Stamboken, men vi vet inte om de lever, har dött, slaktats eller sålts. Uppdatera dem gärna nu, men det behövs inte.";
// 75 % of herds have 14 rabbits or fewer at year-end (old prod, 2025): a search is for the rest.
const SEARCH_FROM = 15;
const NET_TEXT = "Det gick inte att nå servern. Försök igen.";

// A server action can reject when the browser loses the connection to the
// Next server: that becomes the same 502 as a dropped API connection.
async function safe<T>(
  call: Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  try {
    return await call;
  } catch {
    return {
      ok: false,
      problem: { status: 502, title: "Bad Gateway", detail: NET_TEXT },
    };
  }
}

// localStorage holds what the server has not confirmed yet, apart per data
// environment (demo and prod answer from different databases). It never gets
// a buyer or a matrikel: toDraft strips them. The copy carries the server
// draft's updated_at and the report revision it was edited from, so that a
// copy older than the server's version is never adopted silently (Codex 1).
type LocalCopy = {
  data: DraftData;
  updated_at?: string | null; // missing in a copy from before the stamps
  revision?: number | null;
  // the form that wrote it: a late answer to another form's save leaves it alone
  writer?: string;
};
const readLocal = (
  env: Mode | "link",
  herd: string,
  year: number,
): LocalCopy | null => {
  try {
    const raw = window.localStorage.getItem(localKey(env, herd, year));
    const copy = raw ? JSON.parse(raw) : null;
    return copy && !("data" in copy) ? { data: copy } : copy;
  } catch {
    return null;
  }
};
// The reports whose round closed under this tab's link (#303): a late answer to a save writes no copy again.
const closedReports = new Set<string>();
const writeLocal = (
  env: Mode | "link",
  herd: string,
  year: number,
  copy: LocalCopy | null,
) => {
  if (copy && closedReports.has(localKey(env, herd, year))) return;
  try {
    if (copy)
      window.localStorage.setItem(
        localKey(env, herd, year),
        JSON.stringify(copy),
      );
    else window.localStorage.removeItem(localKey(env, herd, year));
  } catch {
    /* storage can be blocked: the server draft still works */
  }
};

// Next shows the same view object again when the user comes Back to the page.
// This tab counts its writes per report (a draft save from the moment it is
// sent, a litter, Skicka, Dra tillbaka, a rabbit, a purchase), on any of the
// report's pages: a view first shown before the latest of them, or while a
// save is still on its way, is read again once that save has answered.
// Otherwise the form would start from before those writes, and its next save
// would meet a conflict (Jonas 2026-11-26).
const writes = new Map<string, number>();
const onTheirWay = new Map<string, Set<Promise<unknown>>>();
const shownAt = new WeakMap<ReportView, number>();
// the write count when the page was last asked for again: the view that
// answers holds those writes, not the ones sent while it was on its way
const askedAt = new Map<string, number>();
const wrote = (key: string) => writes.set(key, (writes.get(key) ?? 0) + 1);
const hold = (key: string, call: Promise<unknown>) => {
  const set = onTheirWay.get(key) ?? new Set();
  onTheirWay.set(key, set);
  set.add(call);
  const done = () => void set.delete(call);
  call.then(done, done);
};
// A write sent for the report: counted now, and held until it answers.
const track = <T,>(key: string, call: Promise<T>): Promise<T> => {
  wrote(key);
  hold(key, call);
  return call;
};
const allAnswered = (key: string) =>
  Promise.allSettled([...(onTheirWay.get(key) ?? [])]);
// The draft version this tab last had from the server: a view with another
// one was read before or after it, and is read again to be sure.
const lastDraft = new Map<string, string | null>();
// A hard load starts the tab's memory over; tests do the same between cases.
export const forgetTabWrites = () => {
  writes.clear();
  onTheirWay.clear();
  askedAt.clear();
  lastDraft.clear();
  closedReports.clear();
};
const outdated = (v: ReportView, key: string) =>
  !!onTheirWay.get(key)?.size ||
  (shownAt.get(v) ?? Infinity) < (writes.get(key) ?? 0) ||
  (lastDraft.has(key) && lastDraft.get(key) !== (v.draft?.updated_at ?? null));

// #304: a copy from before the server cleared the report's free text holds that text: it is never offered.
const beforeClearing = (local: LocalCopy, v: ReportView) =>
  !!v.rensad && (local.data.rensad ?? "") < v.rensad; // one format, in UTC

// A copy the server never confirmed (closed tab, lost connection) wins while
// the server is still at the version it was edited from; otherwise the
// server's version stays and the user chooses.
const localChoice = (v: ReportView, store: Mode | "link", isPaper: boolean) => {
  // behind the member-draft gate nothing is adopted: the choice comes first
  if (gateOf(v, isPaper) === "draft") return null;
  if (v.read_only) return null; // the round has closed: nothing here can be saved
  const local = readLocal(store, v.herd.herd, v.year);
  if (!local) return null;
  if (beforeClearing(local, v)) {
    writeLocal(store, v.herd.herd, v.year, null);
    return null;
  }
  const current =
    local.updated_at === (v.draft?.updated_at ?? null) &&
    local.revision === (v.report?.revision ?? null);
  return current
    ? { adopt: fromBody(local.data, v, isPaper ? [] : v.vantande) }
    : { older: local.data };
};

// Focus the first control on a rabbit's row that still needs input.
function focusRow(id: number): boolean {
  const row = document.getElementById(`rabbit-${id}`);
  if (!row) return false;
  const target =
    row.querySelector<HTMLElement>("[data-need]") ??
    row.querySelector<HTMLElement>("input, select, button") ??
    row;
  target.focus();
  target.scrollIntoView?.({ block: "center" });
  return true;
}
const focusId = (id: string) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.focus();
  el.scrollIntoView?.({ block: "center" });
};
const refusalField: Record<string, string> = {
  halsa_saknas: "halsa",
  orsak_kravs: "reason",
  epost_ogiltig: "paper-email",
  epost_kan_inte_anvandas: "paper-email",
};

type ReportFormProps = {
  view: ReportView;
  actions: ReportActions;
  contactSlot?: React.ReactNode;
  // The page behind the personal link (/rapport) uses its code session.
  link?: true;
  // The link page can recommend sign-in when /v2/rapport/mina returns login_tip for this report.
  loginTip?: true;
  stickyTop?: number;
  post?: number;
  paper?: PaperProps;
  // The data environment the view was read from; the page mounts the form
  // with key={env}, so a switch starts over from the other one's draft.
  env: Mode;
  // The link's receipt offers an account through code login, where that is on (5.1).
  accountOffer?: boolean;
  // The member's other herds still to report this year, for the receipt (#565).
  others?: string[];
  // The film about the report is in the media library: link to it in the manual (#753).
  film?: boolean;
  // Whom to call, when the personal link's round has closed.
  contact?: React.ReactNode;
};

// The refusal itself, or one in the list of a dry run or of a Skicka that waited past midnight.
const roundClosed = (r: unknown) => {
  const { problem, data } = (r ?? {}) as {
    problem?: Problem;
    data?: { refusals?: unknown };
  };
  const { code, refusals = data?.refusals } = problem?.extensions ?? {};
  return (
    code === "rundan_stangd" ||
    (Array.isArray(refusals) &&
      refusals.some((x: Refusal) => x.code === "rundan_stangd"))
  );
};

// "Få hjälp" (#473): the member's question to the genebank's manager, from the link and from the logged-in page
// alike; not from paper nor for the genebank's own editors. On the link page the errors point to it too.
// A row toBody left out. An unreadable weight keeps its own code, so editing the weight clears it.
function leftOut(state: FormState, id: number): Refusal {
  const e = state.rabbits[id];
  return {
    individual_id: id,
    code: e && unreadableWeight(e) ? "vikt_ogiltig" : "inte_klar",
    message: "",
  };
}

export function ReportForm(props: ReportFormProps) {
  const { view, link, paper, env } = props;
  const router = useRouter();
  const herd = view.herd.herd;
  const { year } = view;
  // A signed-in member without rights to the herd reads it through the personal link too (Flask, _access).
  const viaLink = link || view.source === "link";
  const store = link ? "link" : env;
  // The latest write met the closed round: said over what the closed page shows, which cannot know of it.
  const [unsent, setUnsent] = React.useState(false);
  // #303: a link's write that meets the closed round, from the form or a dialog, stops the local copy and reads the
  // page again. The copy goes once the view says read_only: a round that has not begun gives the same 409.
  const watch = React.useCallback(
    <T,>(answer: T): T => {
      if (viaLink && roundClosed(answer)) {
        closedReports.add(localKey(store, herd, year));
        setUnsent(true);
        router.refresh();
      } else if ((answer as { ok?: boolean } | undefined)?.ok) setUnsent(false);
      return answer;
    },
    [viaLink, store, herd, year, router],
  );
  const given = props.actions;
  const actions = React.useMemo(() => {
    if (!viaLink) return given;
    const watched = Object.entries(given).map(([name, action]) => [
      name,
      async (...args: unknown[]) =>
        watch(await (action as (...a: unknown[]) => unknown)(...args)),
    ]);
    return Object.fromEntries(watched) as ReportActions;
  }, [viaLink, given, watch]);
  React.useEffect(() => {
    if (!viaLink) return;
    if (view.read_only) {
      closedReports.add(localKey(store, herd, year));
      writeLocal(store, herd, year, null);
      dropLinkDrafts(herd, year);
    } else closedReports.delete(localKey(store, herd, year));
  }, [viaLink, store, view, herd, year]);
  const [asking, setAsking] = React.useState(false);
  const openHelp = React.useCallback(() => setAsking(true), []);
  const ask = actions.askForHelp;
  const canAsk =
    !!ask && !paper && view.access !== "manager" && view.access !== "admin";
  if (view.read_only)
    return <ClosedReport view={view} unsent={unsent} contact={props.contact} />;
  return (
    <ReportHelp.Provider value={link && canAsk ? openHelp : null}>
      <ReportWatch.Provider value={watch}>
        <ReportFormBody
          {...props}
          actions={actions}
          onHelp={canAsk ? openHelp : undefined}
        />
        {canAsk && (
          <HelpDialog
            open={asking}
            link={!!link}
            send={(text) => ask(view.herd.herd, view.year, { text }, env)}
            onClose={() => setAsking(false)}
          />
        )}
      </ReportWatch.Provider>
    </ReportHelp.Provider>
  );
}

function ReportFormBody({
  view,
  actions,
  contactSlot,
  link,
  loginTip,
  stickyTop = 56,
  post,
  env,
  paper,
  accountOffer,
  others,
  film,
  onHelp,
}: ReportFormProps & { onHelp?: () => void }) {
  const router = useRouter();
  const { herd, year, round } = view;
  // #507: the buyer may be a member without a herd, looked up by a signed-in user (the link has no session).
  const user = useOptionalUser();
  const memberLookup =
    !link && user ? { reader: readsMatrikel(user) } : undefined;
  const searchPurchaseRabbits = React.useCallback(
    async (text: string, sex?: ParentSex) => {
      const res = await actions.searchPurchaseRabbits(
        herd.herd,
        year,
        text,
        env,
        sex,
      );
      if (!res.ok) throw new Error(res.problem.detail);
      return res.data.items.map(individualItem);
    },
    [actions, herd.herd, year, env],
  );
  const store = link ? "link" : env;
  const linkApi = React.useContext(LinkApiBase);
  const watch = React.useContext(ReportWatch);
  const checkCertificate: CertificateCheck = (numbers) =>
    checkReportCertificate(
      herd.herd,
      year,
      numbers,
      link ? { link: linkApi } : { mode: env },
    );
  const key = localKey(store, herd.herd, year);
  // decided once, before the form adopts anything from this view
  const [staleAtMount] = React.useState(() => outdated(view, key));
  const [writer] = React.useState(() => newKey());
  // The local copy is this form's to replace or remove, unless a form mounted
  // later (Back, another tab) has written its own since.
  const ownsLocal = () => {
    const copy = readLocal(store, herd.herd, year);
    return !copy?.writer || copy.writer === writer;
  };
  // A link that was revoked or has ended: the page for it, and nothing more is saved.
  const gone = (p: Problem) =>
    !!link && p.status === 403 && p.extensions?.code === "lank_ogiltig";
  const editor = view.access === "manager" || view.access === "admin";
  const item = paper ? view.item : null; // paper entry runs through a queue item
  const isPaper = !!item;
  const waiting = isPaper ? [] : view.vantande;
  const canEdit =
    round.open || ((editor || view.access === "helper") && round.activated);
  // Paper over a report, or after the last day: Skicka needs a reason (D11).
  const late = !!round.end_date && todayStockholm() > round.end_date;
  const needReason = isPaper && (!!view.report || late);
  // An editor may open the form before the round does, but Skicka refuses until then.
  const canSendFirst =
    !view.report &&
    (round.open ||
      (canEdit && !!round.start_date && round.start_date <= todayStockholm()));
  const canLitter =
    canEdit &&
    !!actions.addLitter &&
    !!actions.changeLitter &&
    !!actions.getFathers &&
    !!actions.getMothers;
  // The server's require_open: while the round is open, or after its end for an
  // editor or a helper; never before it opens.
  const canNotify =
    !isPaper &&
    (round.open ||
      ((editor || view.access === "helper") &&
        round.activated &&
        !!round.start_date &&
        late));
  const canAddRabbit = canEdit && !isPaper;
  const showMissingRabbit = canAddRabbit || canNotify;

  const [state, setState] = React.useState<FormState>(() =>
    startFrom(view, isPaper),
  );
  const [gate, setGate] = React.useState<Gate>(() => gateOf(view, isPaper));
  const remainingDetails = React.useRef<RemainingDetails>(null);
  // Paper and link input lives outside the report draft. MainDetails owns its early saves.
  const [fields, setFields] = React.useState<PaperFields>(emptyPaperFields);
  // Sent or changed elsewhere: the fields start again from what the server holds now (U15).
  const detailsKey =
    view.member_details?.mode === "link"
      ? JSON.stringify(view.member_details)
      : view.member_details?.mode;
  const [shownDetails, setShownDetails] = React.useState(detailsKey);
  if (shownDetails !== detailsKey) {
    setShownDetails(detailsKey);
    setFields(emptyPaperFields());
  }
  const [receivedOn, setReceivedOn] = React.useState(() =>
    item ? stockholmDay(item.received_at) : "",
  );
  const [signedOn, setSignedOn] = React.useState("");
  const [entered, setEntered] = React.useState<number[]>(() =>
    enteredFrom(view.rabbits, startFrom(view, isPaper)),
  );
  const [archiving, setArchiving] = React.useState(false);
  const [archiveError, setArchiveError] = React.useState<React.ReactNode>(null);
  const initialMode =
    !isPaper && view.report
      ? view.report.can_complete_missing &&
        actions.dryRunCompletion &&
        actions.submitCompletion
        ? "missing"
        : "receipt"
      : "form";
  const [mode, setMode] = React.useState<"form" | "receipt" | "missing">(
    initialMode,
  );
  const missing = mode === "missing";
  const [answerSaved, setAnswerSaved] = React.useState(false);
  // The rows answered on the focused page: only they are sent, never a draft's value the member did not touch there.
  const [answeredHere, setAnsweredHere] = React.useState<ReadonlySet<number>>(
    () => new Set(),
  );
  // On the link page a typed buyer and changed member details live only in memory until Skicka:
  // closing the tab, or following the sign-in tip, would lose them. So do the focused page's answers, also behind the receipt.
  useLeaveWarning(
    (mode !== "form" &&
      !!view.report?.not_stated.some((id) => answeredHere.has(id))) ||
      (!!link &&
        mode === "form" &&
        (Object.values(state.rabbits).some(
          // Nej, såld utanför genbanken holds nothing to lose: the draft keeps it (fynd G)
          (e) =>
            e.val === "sald" && e.sald?.kopare && !notRecorded(e.sald.kopare),
        ) ||
          !!detailsBody(view.member_details, fields))),
  );
  const [version, setVersion] = React.useState(0);
  const [retry, setRetry] = React.useState(0);
  const [saveState, setSaveState] = React.useState<SaveState>("saved");
  const [savedAt, setSavedAt] = React.useState<string | null>(
    view.draft ? fmtTime(view.draft.updated_at) : null,
  );
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [refusals, setRefusals] = React.useState<FormRefusal[] | null>(null);
  // counts failed Skicka attempts: the error box takes focus then, never when
  // an edit clears some of its errors
  const [failTick, setFailTick] = React.useState(0);
  const [receipt, setReceipt] = React.useState<ReceiptData | null>(null);
  // the view the receipt came on: a newer one is the refresh after Skicka
  const [withdrawn, setWithdrawn] = React.useState<{
    date: string;
    saved: boolean; // false once the round has closed: no draft is made (#304)
  } | null>(null);
  const [withdrawing, setWithdrawing] = React.useState(false);
  // The report revision this page's own Skicka of a change, or Dra tillbaka, just replaced. Until router.refresh
  // brings a view past it, view.report is stale: Ändra, Dra tillbaka and Skicka wait instead of sending its revision.
  const [replaced, setReplaced] = React.useState<number>();
  const refreshing =
    replaced !== undefined && view.report?.revision === replaced;
  const [localCopy, setLocalCopy] = React.useState(false);
  // a local copy edited from an older version than the server's: kept apart
  // until the user chooses, and editing waits
  const [olderCopy, setOlderCopy] = React.useState<DraftData | null>(null);
  const [filter, setFilter] = React.useState<Filter>("alla");
  const [snapshot, setSnapshot] = React.useState<Set<number>>(new Set());
  const [search, setSearch] = React.useState("");
  const [soldFor, setSoldFor] = React.useState<number | null>(null);
  // "Kullar under Y": a litter is written at once, so the list comes from the answer until the page is read again
  const [saved, setSaved] = React.useState<{
    base: Litter[];
    list: Litter[];
  } | null>(null);
  const litters = saved?.base === view.litters ? saved.list : view.litters;
  const setLitters = (list: Litter[]) => setSaved({ base: view.litters, list });
  const [savedPending, setSavedPending] = React.useState<{
    base: PendingLitter[];
    list: PendingLitter[];
  } | null>(null);
  const pendingLitters =
    savedPending && savedPending.base === view.vantande_kullar
      ? savedPending.list
      : view.vantande_kullar;
  const visiblePending = !isPaper && !missing ? pendingLitters : [];
  const litterRows = [...litters, ...visiblePending].sort((a, b) =>
    a.birth_date.localeCompare(b.birth_date),
  );
  const setPendingLitters = (list: PendingLitter[]) =>
    setSavedPending({ base: view.vantande_kullar, list });
  const [kitLitter, setKitLitter] = React.useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<PendingLitter | null>(
    null,
  );
  const [litterDraft, setLitterDraft] = React.useState<LitterDraft>();
  const [deletingPending, setDeletingPending] = React.useState(false);
  const [deletePendingError, setDeletePendingError] =
    React.useState<React.ReactNode>(null);
  const [litterOpen, setLitterOpen] = React.useState<boolean | PendingLitter>(
    false,
  );
  const [rabbitNumber, setRabbitNumber] = React.useState<string | null>(null);
  const [rabbitSaved, setRabbitSaved] = React.useState(false);
  const [confirming, setConfirming] = React.useState<Litter | null>(null);
  const [buying, setBuying] = React.useState(false);
  // The colour list of the two dialogs' transcription (#786), read when one opens; without it the colour is typed.
  const [colors, setColors] = React.useState<ColorOption[]>();
  const transcribing = buying || kitLitter !== null;
  React.useEffect(() => {
    if (!transcribing || colors) return;
    let current = true;
    Promise.resolve()
      .then(() => getFormSetup(herd.herd, year, link ? undefined : env))
      .then((r) => current && r.ok && setColors(r.data.fargval))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [transcribing, colors, herd.herd, year, link, env]);
  const [seenEnd, setSeenEnd] = React.useState(false);
  const [askRest, setAskRest] = React.useState(false);
  const [focusTick, setFocusTick] = React.useState(0);
  const [syncing, setSyncing] = React.useState(false);
  const [syncTimeout, setSyncTimeout] = React.useState(false);
  const syncTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined);

  // Latest values for callbacks that outlive a render. Kept in effects, never
  // written during render.
  const stateRef = React.useRef(state);
  const viewRef = React.useRef(view);
  const waitingRef = React.useRef(waiting);
  const versionRef = React.useRef(0);
  const routerRef = React.useRef(router);
  const actionsRef = React.useRef(actions);
  React.useEffect(() => {
    stateRef.current = state;
    viewRef.current = view;
    waitingRef.current = waiting;
    versionRef.current = version;
    routerRef.current = router;
    actionsRef.current = actions;
  });
  const keyRef = React.useRef<string | null>(null);
  if (keyRef.current === null)
    keyRef.current = view.draft?.submission_key ?? newKey();
  const updatedAt = React.useRef<string | null>(view.draft?.updated_at ?? null);
  // #647: the report revision the answers were edited from, null for none. It follows them, never a view that is only
  // read again under them: the server then answers 409 to a change of a report that another user has changed.
  const baseRevision = React.useRef<number | null>(
    view.report?.revision ?? null,
  );
  // ReportView.rensad the answers were read with (#304): it follows them as the revision does
  const cleared = React.useRef(view.rensad);
  const frozen = React.useRef<Submission | null>(null);
  const frozenCompletion = React.useRef<Completion | null>(null);
  const keepMissingEdits = React.useRef(false);
  const visibleIds = React.useRef<number[]>([]);
  const boxRef = React.useRef<HTMLDivElement>(null);
  const stopped = React.useRef(false);
  // the view a save met the closed round on
  const closedView = React.useRef<ReportView | null>(null);
  const saving = React.useRef<Promise<boolean> | null>(null);
  const again = React.useRef(false);
  const resync = React.useRef(false);
  // the view a reload started from, and whether the local copy waits for the new one
  const reloadFrom = React.useRef<ReportView | null>(null);
  const keepLocal = React.useRef(false);
  const waitingEdits = React.useRef<FormState | null>(null);
  const pendingFocus = React.useRef<number | null>(null);
  const pendingEl = React.useRef<string | null>(null);
  // Skicka against autosave: a submission in flight, how many have started,
  // and the autosave timer that Skicka cancels.
  const submitting = React.useRef(false);
  const submissions = React.useRef(0);
  const autosaveTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  // Unsaved changes whose autosave Skicka cancelled: saved again if Skicka is refused.
  const autosavePending = React.useRef(false);
  const resumeAutosave = React.useRef(false);
  // The server render and the first client render are not interactive yet.
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- true only once React has hydrated
    setReady(true);
  }, []);

  const edit = React.useCallback((fn: (s: FormState) => FormState) => {
    setState(fn);
    setVersion((v) => v + 1);
  }, []);
  // #541: an answer in the optional part is no must, so a mistaken one can be taken back
  const clearRow = React.useCallback(
    (id: number) => {
      edit((st) => {
        const rabbits = { ...st.rabbits };
        delete rabbits[id];
        return { ...st, rabbits };
      });
      setRefusals((rs) => {
        const left = rs?.filter((r) => r.individual_id !== id); // no answer, nothing to fix
        if (!rs || left!.length === rs.length) return rs;
        return left!.length ? left! : null;
      });
    },
    [edit],
  );
  const clearPaperRow = React.useCallback(
    (id: number) => {
      clearRow(id);
      setEntered((e) => e.filter((x) => x !== id)); // the form did not name it
    },
    [clearRow],
  );

  // The local copy (localChoice), once React has hydrated. An outdated view
  // waits for the reload below and is compared after it.
  React.useEffect(() => {
    if (staleAtMount) return;
    const c = localChoice(viewRef.current, store, isPaper);
    if (c?.older) setOlderCopy(c.older);
    else if (c?.adopt) {
      setState(c.adopt);
      setEntered(enteredFrom(viewRef.current.rabbits, c.adopt));
      setLocalCopy(true);
      setVersion((v) => v + 1);
    }
  }, [store, herd.herd, year, isPaper, staleAtMount]);

  // The server's draft replaces the whole editing state: form, mode and key.
  const adoptDraft = (d: ServerDraft) => {
    wrote(key); // the server is past the view
    const s = fromBody(d.data, view, waiting);
    setState(s);
    setEntered(enteredFrom(view.rabbits, s));
    updatedAt.current = d.updated_at;
    lastDraft.set(key, d.updated_at);
    // a draft with no key (written by Dra tillbaka) must not revive a spent one
    keyRef.current = d.submission_key ?? newKey();
    setSavedAt(fmtTime(d.updated_at));
    if (ownsLocal()) writeLocal(store, herd.herd, year, null);
    setLocalCopy(false);
    setMode("form");
    setVersion(0);
  };
  // A conflict with no draft to adopt (a report was submitted meanwhile): load
  // ReportView again and reset everything from it when it arrives.
  const refreshView = React.useCallback(() => {
    askedAt.set(
      key,
      Math.min(askedAt.get(key) ?? Infinity, writes.get(key) ?? 0),
    );
    routerRef.current.refresh();
  }, [key]);
  const removePendingLitter = async (id: number) => {
    if (!actions.deletePendingLitter || deletingPending) return;
    setDeletingPending(true);
    setDeletePendingError(null);
    const result = await safe(
      track(key, actions.deletePendingLitter(herd.herd, year, id, env)),
    );
    setDeletingPending(false);
    setDeleteTarget(null);
    if (result.ok) {
      setPendingLitters(result.data.vantande_kullar);
      refreshView();
    } else {
      setDeletePendingError(reportError("Kullen", "tas bort", result.problem));
    }
  };
  // The writes still on their way go first: the new view must hold them.
  const reload = React.useCallback(() => {
    stopped.current = true;
    setSoldFor(null); // a sale dialog cannot save into a state about to be replaced
    setSyncing(true); // editing and Skicka wait for the answer
    // No answer after 10 s, from the lock and again from the refresh: stay
    // locked and offer a full reload. A late answer still syncs the form.
    const clock = () => {
      clearTimeout(syncTimer.current);
      syncTimer.current = setTimeout(() => setSyncTimeout(true), 10000);
    };
    clock();
    void allAnswered(key).then(() => {
      // only the view this refresh brings resets the form, not one another refresh brought meanwhile
      resync.current = true;
      reloadFrom.current = viewRef.current;
      refreshView();
      clock();
    });
  }, [key, refreshView]);
  // The answers and the clearing they were read after (#304)
  const draftNow = (): DraftData => ({
    ...toDraft(stateRef.current, waitingRef.current, viewRef.current.rabbits),
    ...(cleared.current && { rensad: cleared.current }),
  });
  // Another user changed or sent the report. What was entered from paper stays as a local copy to choose afterwards.
  const reloadChanged = (keep = false) => {
    if (keep || isPaper) {
      keepLocal.current = true;
      writeLocal(store, herd.herd, year, {
        data: draftNow(),
        updated_at: updatedAt.current,
        revision: baseRevision.current,
        writer,
      });
    }
    reload();
  };
  const reloadWaiting = () => {
    waitingEdits.current = stateRef.current;
    setVersion(0); // the new view starts autosave again, even after a single edit
    reload();
  };
  React.useEffect(() => {
    // the reload's own view comes again when React runs effects twice (development)
    if (!resync.current || view === reloadFrom.current) return;
    resync.current = false;
    stopped.current = false;
    clearTimeout(syncTimer.current);
    setSyncTimeout(false);
    setSyncing(false);
    // A transfer changes which list holds the answer. The buyer stays in memory across the reload.
    const kept = waitingEdits.current;
    const revision = view.report?.revision ?? null;
    // the answers go on in the open form, unless another user has changed the report
    const goOn = !!kept && revision === baseRevision.current;
    const next = kept ?? startFrom(view, isPaper);
    setState(next);
    setEntered(enteredFrom(view.rabbits, next));
    setGate((current) => (goOn ? current : gateOf(view, isPaper)));
    setMode((current) =>
      current === "missing" && view.report
        ? "missing"
        : goOn
          ? "form"
          : initialMode,
    );
    setVersion(kept ? 1 : 0);
    // answers kept across the reload (#647) keep the versions they were edited from
    if (!kept) {
      baseRevision.current = revision;
      cleared.current = view.rensad;
      updatedAt.current = view.draft?.updated_at ?? null;
    } else if (!goOn) setSaveState("conflict");
    waitingEdits.current = null;
    setReceipt(null);
    setPhase("idle");
    setLocalCopy(false);
    keyRef.current = view.draft?.submission_key ?? newKey();
    lastDraft.set(key, updatedAt.current);
    setSavedAt(view.draft ? fmtTime(view.draft.updated_at) : null);
    frozen.current = null;
    frozenCompletion.current = null;
    setAnswerSaved(false);
    setAnsweredHere(new Set()); // the state is the new view's: no focused answer stands in it any more
    keepMissingEdits.current = false;
    if (!keepLocal.current) {
      const copy = readLocal(store, view.herd.herd, view.year);
      if (!copy?.writer || copy.writer === writer)
        writeLocal(store, view.herd.herd, view.year, null);
    } else {
      // a reload on mount: the local copy is compared with the new view
      keepLocal.current = false;
      const c = localChoice(view, store, isPaper);

      if (c?.older) setOlderCopy(c.older);
      else if (c?.adopt) {
        setState(c.adopt);
        setEntered(enteredFrom(view.rabbits, c.adopt));
        setLocalCopy(true);
        setVersion(1); // autosave sends it
      }
    }
  }, [view, store, isPaper, writer, key, initialMode]);

  // Back brought a view from before this tab's own writes: read it again.
  React.useEffect(() => {
    if (!staleAtMount) return;
    keepLocal.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Back has no event of its own: the mount is it
    reload();
  }, [reload, staleAtMount]);
  // A view is new when it first shows: from the server, or after a refresh.
  React.useEffect(() => {
    if (shownAt.has(view)) return;
    shownAt.set(view, askedAt.get(key) ?? writes.get(key) ?? 0);
    askedAt.delete(key);
  }, [view, key]);

  // One save in flight at a time: a change made meanwhile is sent after it
  // has been answered, with the version it returned.
  const flush = async () => {
    if (submitting.current) return false;
    if (saving.current) {
      again.current = true;
      return saving.current;
    }
    const saveChanges = async () => {
      do {
        autosavePending.current = false;
        again.current = false;
        if (submitting.current) return false;
        if (!link && readModeCookieClient() !== env) {
          // Never into the other environment. The copy in the browser is kept, and saving goes on if the tab's own
          // environment comes back.
          autosavePending.current = true;
          setSaveState("elsewhere");
          setTimeout(() => setRetry((n) => n + 1), 5000);
          return false;
        }
        const mine = versionRef.current;
        const sentAt = submissions.current;
        const slow = setTimeout(() => setSaveState("saving"), 1000);
        const sent = draftNow();
        const res = await safe(
          track(
            key,
            actionsRef.current.saveDraft(
              herd.herd,
              year,
              sent,
              updatedAt.current,
              keyRef.current!,
              baseRevision.current,
              env,
              post,
            ),
          ),
        );
        clearTimeout(slow);
        if (res.ok) {
          updatedAt.current = res.data.updated_at; // the server's truth, whatever came meanwhile
          lastDraft.set(key, updatedAt.current);
        }
        // Skicka started while this save was on its way: its answer says nothing about the form any more.
        if (!autosaveAnswerKept(sentAt, submissions.current)) {
          setSaveState((s) => (s === "saving" ? "saved" : s));
          return false;
        }
        if (res.ok) {
          setSavedAt(fmtTime(res.data.updated_at));
          setSaveState("saved");
          // a form mounted after this one may have written its own copy: that one stays
          if (!ownsLocal()) continue;
          if (versionRef.current === mine)
            writeLocal(store, herd.herd, year, null);
          // a newer edit waits: its copy now builds on the version just saved
          else
            writeLocal(store, herd.herd, year, {
              data: draftNow(),
              updated_at: res.data.updated_at,
              revision: baseRevision.current,
              writer,
            });
          continue;
        }
        const p = res.problem;
        const ext = p.extensions ?? {};
        if (p.status === 409 && "draft" in ext) {
          const same =
            ext.revision === baseRevision.current &&
            // a cleared draft that was deleted took its mark with it
            (!ext.rensad || ext.rensad === cleared.current);
          // a draft of another revision is read only with that report's view (#647)
          if (ext.draft && same) adoptDraft(ext.draft as ServerDraft);
          // the draft was deleted after the round closed (#304): the answers here are the only ones
          else reloadChanged(same);
          setSaveState("conflict");
        } else if (p.status === 400 && ext.code === "vantande_andrade") {
          reloadWaiting();
        } else if (p.status === 409 && ext.code === "rundan_stangd") {
          stopped.current = true;
          closedView.current = viewRef.current;
          autosavePending.current = true;
          setSaveState("closed");
        } else if (gone(p)) {
          stopped.current = true;
          router.replace("/rapport/ogiltig");
        } else {
          autosavePending.current = true;
          if (p.status === 401) setSaveState("loggedout");
          else {
            setSaveState("offline");
            setTimeout(() => setRetry((n) => n + 1), 5000); // the page tries again
          }
        }
        return false;
      } while (again.current);
      return true;
    };
    saving.current = saveChanges().finally(() => {
      saving.current = null;
    });
    hold(key, saving.current);
    return saving.current;
  };
  const flushRef = React.useRef(flush);
  React.useEffect(() => {
    flushRef.current = flush;
  });

  // The round's days were moved and the form may be written in again: the edits it kept are saved.
  React.useEffect(() => {
    if (!closedView.current || view === closedView.current || !canEdit) return;
    closedView.current = null;
    stopped.current = false;

    setSaveState("saved");
    setRetry((n) => n + 1); // after ReportForm's own effect, which lets the local copy be written again
  }, [view, canEdit]);

  // Autosave: 2 s after the last change, from the revision the page started from.
  const copiedVersion = React.useRef(0);
  React.useEffect(() => {
    if (version === 0 || mode !== "form" || !canEdit || stopped.current) return;
    const copy = readLocal(store, herd.herd, year);
    // a retry (no new edit) leaves alone a copy another form has written since
    if (
      version !== copiedVersion.current ||
      !copy?.writer ||
      copy.writer === writer
    )
      writeLocal(store, herd.herd, year, {
        data: draftNow(),
        updated_at: updatedAt.current,
        revision: baseRevision.current,
        writer,
      });
    copiedVersion.current = version;
    autosavePending.current = true;
    autosaveTimer.current = setTimeout(
      () => void flushRef.current(),
      AUTOSAVE_MS,
    );
    return () => clearTimeout(autosaveTimer.current);
  }, [version, retry, mode, canEdit, env, store, herd.herd, year, writer]);

  const signIn = async (event: React.MouseEvent<HTMLAnchorElement>) => {
    const anchor = event.currentTarget;
    if (submitting.current || syncing || olderCopy) {
      event.preventDefault();
      return;
    }
    if (!saving.current && (!version || !autosavePending.current)) return;
    event.preventDefault();
    do {
      clearTimeout(autosaveTimer.current);
      if (stopped.current || !(await (saving.current ?? flush()))) return;
    } while (anchor.isConnected && autosavePending.current);
    if (anchor.isConnected) window.location.assign(anchor.href);
  };

  // #541: the optional part (frivillig) is shown apart, and Skicka does not wait for it
  const [rabbits, older] = React.useMemo(
    () => [
      view.rabbits.filter((r) => !r.frivillig),
      view.rabbits.filter((r) => r.frivillig),
    ],
    [view.rabbits],
  );
  const lastId = rabbits.length ? rabbits[rabbits.length - 1].id : null;
  const lastVisible = React.useRef(false);

  const rowErrors = React.useMemo(() => {
    const m = new Map<number, string>();
    // #627: what the person can do when the rabbit has moved, or the server's list is newer than this page's. The page
    // is not read again here: the old answers would go with the new report's revision, over another user's change.
    const rowText = ({ code, individual_id: id }: Refusal) => {
      const row = view.rabbits.find((x) => x.id === id);
      const moved = !!row && row.state !== "att_valja";
      if (code === "senare_handelse" && !missing)
        return !moved
          ? laterReloadText(isPaper)
          : clearable(view, row)
            ? MOVED_CLEAR_TEXT
            : MOVED_SENT_TEXT;
      if (
        code === "okand_kanin" ||
        (code === "inte_klar" && (row ? moved : !state.rabbits[id!]))
      )
        return staleRowText(isPaper);
      if (code === "vikt_saknas" && state.rabbits[id!]?.ej_vagd?.trim() === "")
        return REASON_MISSING_TEXT;
      return null;
    };
    for (const r of refusals ?? [])
      if (r.individual_id !== null && !m.has(r.individual_id))
        m.set(
          r.individual_id,
          (r.code === "inte_klar" &&
            incompleteText(state.rabbits[r.individual_id])) ||
            rowText(r) ||
            refusalText(r),
        );
    return m;
  }, [refusals, state.rabbits, view, missing, isPaper]);
  // A row the server refused is not klar until its error settles (#481): never both the error and "Klar".
  const done = React.useMemo(() => {
    const m = new Map<number, boolean>();
    for (const r of view.rabbits) {
      const entry = state.rabbits[r.id];
      // a sent Ej angiven, unchanged: the server takes it from an editor and from paper
      const kept =
        (editor || isPaper) &&
        entry?.val === "ej_angiven" &&
        view.report?.submitted?.rabbits?.[r.id]?.val === "ej_angiven";
      m.set(
        r.id,
        !rowErrors.has(r.id) &&
          !(entry?.val && !kept && movedUnsent(view, r)) &&
          (!missing ||
            (answeredHere.has(r.id) &&
              !!entry?.val &&
              entry.val !== "ej_angiven")) &&
          isDone(
            r,
            entry,
            !missing && state.ending,
            view.report?.submitted?.rabbits?.[r.id]?.sald,
            view.can_sell,
          ),
      );
    }
    return m;
  }, [
    view,
    state.rabbits,
    state.ending,
    missing,
    answeredHere,
    rowErrors,
    editor,
    isPaper,
  ]);
  const notDone = rabbits.filter((r) => !done.get(r.id));
  // A sale outside the genebank that is not klar for want of its buyer says so on its row (fynd G).
  const needsBuyer = React.useMemo(() => {
    const ids = new Set<number>();
    for (const r of view.rabbits) {
      const s = state.rabbits[r.id];
      if (
        !done.get(r.id) &&
        s?.val === "sald" &&
        s.sald &&
        lacksBuyer(
          s.sald,
          view.report?.submitted?.rabbits?.[r.id]?.sald,
          view.can_sell,
          r,
        )
      )
        ids.add(r.id);
    }
    return ids;
  }, [view.rabbits, state.rabbits, done, view.report, view.can_sell]);
  const doneCount = rabbits.length - notDone.length;

  const chooseFilter = (f: Filter) => {
    if (f === "inte_klara")
      setSnapshot(new Set([...notDone.map((r) => r.id), ...rowErrors.keys()])); // a snapshot: a row that becomes done stays until the filter is chosen again
    setFilter(f);
  };

  const q = search.trim().toLowerCase();
  // the list proper on screen; paper and the completion page show what they enter or ask, the optional part too
  const visible = (isPaper || missing ? view.rabbits : rabbits).filter((r) => {
    if (missing) return view.report?.not_stated.includes(r.id);
    if (
      q &&
      !r.number.toLowerCase().includes(q) &&
      !(r.name ?? "").toLowerCase().includes(q)
    )
      return false;
    if (filter === "alla") return true;
    if (filter === "inte_klara") return snapshot.has(r.id);
    if (filter === "kopt") return r.kopt !== null; // bought during the year (4a Task 5)
    return state.rabbits[r.id]?.val === filter;
  });
  const lastShown = lastId !== null && visible.some((r) => r.id === lastId);
  React.useEffect(() => {
    visibleIds.current = [...visible, ...(isPaper ? [] : older)].map(
      (r) => r.id,
    );
    lastVisible.current = lastShown;
  });

  // "Markera resten" waits until the real last row has been on screen.
  React.useEffect(() => {
    if (mode !== "form" || lastId === null || !lastShown) return;
    if (typeof IntersectionObserver === "undefined") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- no observer in this browser
      setSeenEnd(true);
      return;
    }
    const el = document.getElementById(`rabbit-${lastId}`);
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setSeenEnd(true);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [mode, lastId, lastShown]);

  React.useEffect(() => {
    if (failTick) boxRef.current?.focus();
  }, [failTick]);

  // An error link or Enter on a search hit: show the rabbit, then focus.
  const reveal = (id: number) => {
    setSearch("");
    setFilter("alla");
    pendingFocus.current = id;
    setFocusTick((t) => t + 1);
  };
  React.useEffect(() => {
    const id = pendingFocus.current;
    if (id !== null && focusRow(id)) pendingFocus.current = null;
    if (pendingEl.current) {
      document.getElementById(pendingEl.current)?.focus();
      pendingEl.current = null;
    }
  }, [focusTick]);
  const focusLater = (elementId: string | null) => {
    pendingEl.current = elementId;
    setFocusTick((t) => t + 1);
  };

  // Paper: the keys of a rabbit's row (paperKey holds the chain). 1, 2 and 3
  // only choose on the radio group, never in a field.
  const onPaperKey = (e: React.KeyboardEvent<HTMLElement>) => {
    const t = e.target as HTMLElement;
    const field = t.dataset.paperField as PaperField | undefined;
    const row = t.closest<HTMLElement>("fieldset[id^='rabbit-']");
    if (!field || !row || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
      return;
    const id = Number(row.id.slice("rabbit-".length));
    const entry = stateRef.current.rabbits[id];
    const before = { field, val: entry?.val ?? null };
    const next = paperKey(before, e.key, entry?.vikt, done.get(id) === false);
    if (next.field === before.field && next.val === before.val) return;
    e.preventDefault();
    // Enter ticks Ej vägd only for a row with no weight: the toggle clears a typed weight
    if (
      e.key === "Enter" &&
      field === "ej_vagd" &&
      entry?.ej_vagd === null &&
      !entry.vikt.trim()
    )
      t.click();
    if (field === "reason" || field === "other_reason") t.click();
    if (next.val !== before.val)
      document.getElementById(`val-${id}-${next.val}`)?.click(); // the row's own choose()
    focusLater(
      {
        number: "paper-number",
        val: `val-${id}-kvar`,
        vikt: `vikt-${id}`,
        ej_vagd: `ejvagd-${id}`,
        reason: `ejvagd-reason-${id}`,
        other_reason: null,
        reason_text: `ejvagd-text-${id}`,
        hull: `hull-${id}`,
        year: `year-${id}`,
        month: `month-${id}`,
        day: `dag-${id}`,
        slaktad: `slaktad-${id}-ja`,
        note: `note-${id}`,
        sold: null, // the dialog takes the focus
      }[next.field],
    );
  };
  const pickRabbit = (id: number) => {
    setEntered((e) => [...e, id]);
    focusLater(`val-${id}-kvar`);
  };
  const unanswered = rabbits.filter(
    (r) => r.state === "att_valja" && !state.rabbits[r.id]?.val,
  );
  // An ending herd needs no weight either, so then no row asks for one.
  const clearMissingChoices = (rows: RabbitView[], ending = false) => {
    const ids = new Set(rows.map((r) => r.id));
    setRefusals((rs) => {
      const left = rs?.filter(
        (r) =>
          !(ending && r.code === "vikt_saknas") &&
          (r.code !== "inte_klar" ||
            r.individual_id === null ||
            !ids.has(r.individual_id)),
      );
      return left?.length ? left : null;
    });
  };
  const markRows = (rows: RabbitView[], val: "kvar" | "ej_angiven") => {
    edit((s) => {
      const next = { ...s.rabbits };
      for (const { id } of rows)
        next[id] =
          val === "ej_angiven"
            ? UNSTATED
            : { ...(next[id] ?? EMPTY_ENTRY), val };
      return { ...s, rabbits: next };
    });
    clearMissingChoices(rows);
  };

  const onRow = React.useCallback(
    (id: number, patch: Partial<Entry>) => {
      // an edit drops the row's errors that it settles; the first answer on the focused page starts afresh
      const fresh = missing && !answeredHere.has(id);
      if (fresh) setAnsweredHere((ids) => new Set(ids).add(id));
      const before = fresh
        ? EMPTY_ENTRY
        : (stateRef.current.rabbits[id] ?? EMPTY_ENTRY);
      const rabbit = viewRef.current.rabbits.find((x) => x.id === id);
      const after = { ...before, ...patch };
      const v = viewRef.current;
      const doneAfter =
        !!rabbit &&
        isDone(
          rabbit,
          after,
          !missing && stateRef.current.ending,
          v.report?.submitted?.rabbits?.[id]?.sald,
          v.can_sell,
        );
      setRefusals((rs) => {
        const left = rs?.filter(
          (r) =>
            r.message !== NO_CHOICE &&
            (r.individual_id !== id ||
              !editClears(
                r.code,
                before,
                patch,
                doneAfter,
                rabbit?.birth_date,
                r.field,
              )),
        );
        if (!rs || left!.length === rs.length) return rs;
        return left!.length ? left! : null;
      });
      edit((s) => ({
        ...s,
        rabbits: {
          ...s.rabbits,
          [id]: withoutGoneBuyer({
            ...(fresh ? EMPTY_ENTRY : (s.rabbits[id] ?? EMPTY_ENTRY)),
            ...patch,
          }),
        },
      }));
    },
    [edit, missing, answeredHere],
  );
  const onSell = React.useCallback((id: number) => setSoldFor(id), []);
  // Jonas 2026-11-26: before the first Skicka a sale is registered at once, as Sälj does; then the row lets go
  // of it, and the view (the rabbit off the list, or counted by its move) shows it.
  // after the last day a sale needs the reason Skicka asks for, so it goes with Skicka
  const direct =
    !!actions.sellNow && view.can_sell && !view.report && canEdit && !late;
  const register = async (s: SaldState) => {
    const id = soldFor!;
    const res = await safe(
      track(key, actions.sellNow!(herd.herd, year, id, s, env, post)),
    );
    if (!res.ok) {
      const refusals = res.problem.extensions?.refusals;
      if (Array.isArray(refusals)) return refusalText(refusals[0] as Refusal);
      refreshView(); // a lost answer may hide a sale that went through
      return reportError("Försäljningen", "registreras", res.problem);
    }
    clearPaperRow(id); // its error too: a sold rabbit needs no answer
    setSoldFor((open) => (open === id ? null : open)); // only the sale that was sent
    refreshView();
    if (isPaper) focusLater("paper-number"); // the next row
    return null;
  };
  // Ångra asks first, in the rabbit page's dialog (Jonas 2026-11-26): the sale's row, its day and buyer herd.
  const [undoing, setUndoing] = React.useState<Undoing | null>(null);
  const [undoBusy, setUndoBusy] = React.useState(false);
  const [undoError, setUndoError] = React.useState<string | null>(null);
  const askUndo = (u: Undoing) => {
    setUndoError(null);
    setUndoing(u);
  };
  const undoSale = async (operationId: string) => {
    setUndoBusy(true);
    const res = await safe(
      track(
        key,
        actions.undoSale!(herd.herd, year, undoing!.id, operationId, env),
      ),
    );
    setUndoBusy(false);
    refreshView();
    if (!res.ok)
      return setUndoError(
        res.problem.detail || "Försäljningen kunde inte ångras. Försök igen.",
      );
    setUndoing(null);
  };
  // #330: what becomes of the membership is the main member's choice, as its details are (D1); the paper form is
  // signed. Anyone else keeps the submitted report's choice, none once the herd does not end (held_membership).
  const ownMembership =
    isPaper || ["main", "link"].includes(view.member_details?.mode ?? "");
  const heldMembership = (ending: boolean) =>
    ending ? (view.report?.submitted?.membership_after_end ?? null) : null;
  const shownMembership = ownMembership
    ? state.membership
    : heldMembership(state.ending);
  const proposalFor = (id: number) =>
    saleIsProposal(
      view.can_sell,
      view.forslag.some(
        (p) => p.individual_id === id && p.state === "foreslagen",
      ),
      state.rabbits[id]?.sald,
      view.report?.submitted?.rabbits?.[id],
    );
  const onNextWeight = React.useCallback((id: number) => {
    const ids = visibleIds.current;
    const s = stateRef.current;
    const lacks = (rid: number) => {
      const r = viewRef.current.rabbits.find((x) => x.id === rid);
      const e = s.rabbits[rid];
      return (
        !!r &&
        r.adult &&
        e?.val === "kvar" &&
        !e.vikt.trim() &&
        !e.ej_vagd?.trim()
      );
    };
    const next = ids.slice(ids.indexOf(id) + 1).find(lacks);
    if (next !== undefined) document.getElementById(`vikt-${next}`)?.focus();
  }, []);

  const soldRabbit = view.rabbits.find((r) => r.id === soldFor); // the optional part too (#541)
  // The years from the birth for the optional part, and for a sale saved before the year, the draft's or the
  // report's, where its rabbit has left the part. Such a sale goes with Skicka: one before the year would leave
  // no trace on the form (#541).
  const earlyYears =
    !!soldRabbit &&
    (soldRabbit.frivillig ||
      [
        state.rabbits[soldRabbit.id]?.sald?.ar,
        view.report?.submitted?.rabbits?.[soldRabbit.id]?.sald?.ar,
      ].some((y) => y !== undefined && y < year));

  // ---- Skicka -------------------------------------------------------------
  // The rows a half-filled death or sale keeps out of the body, from the last Skicka: said with the dry run's refusals.
  const halfDone = React.useRef<FormRefusal[]>([]);
  const showRefusals = (rs: React.SetStateAction<FormRefusal[] | null>) => {
    setRefusals(rs);
    setFailTick((t) => t + 1);
  };
  const showRowRefusals = (rs: Refusal[]) => {
    const half = halfDone.current;
    const ids = new Set(half.map((r) => r.individual_id));
    showRefusals([
      ...half,
      // what the server says about a row left out of the body is that it got no answer
      ...rs.filter(
        (r) =>
          !["inte_klar", "vikt_saknas"].includes(r.code) ||
          !ids.has(r.individual_id),
      ),
    ]);
  };
  // A failure outside row validation leaves the last assessment of each row in place.
  const showProblem = (problem: FormRefusal) =>
    showRefusals((rs) => [
      ...(rs ?? []).filter((r) => r.individual_id !== null),
      problem,
    ]);
  const fail = (message: string) =>
    showProblem({ individual_id: null, code: "fel", message });

  // A submission is over: autosave may run again, and changes that Skicka held back are saved.
  const submitOver = () => {
    submitting.current = false;
    if (!resumeAutosave.current) return;
    resumeAutosave.current = false;
    setRetry((n) => n + 1); // re-arms the autosave
  };

  const handle = (p: Problem) => {
    submitOver();
    const ext = p.extensions ?? {};
    if (gone(p)) router.replace("/rapport/ogiltig");
    else if (p.status === 401) setSaveState("loggedout");
    else if (p.status === 400 && ext.code === "vantande_andrade") {
      reloadWaiting();
    } else if (p.status === 422 && Array.isArray(ext.refusals))
      showRowRefusals(ext.refusals as Refusal[]);
    // one rabbit's answer the server cannot read: shown at its row
    else if (p.status === 400 && typeof ext.individual_id === "number")
      showRowRefusals([
        {
          individual_id: ext.individual_id,
          code: "fel",
          message: p.detail,
          ...(typeof ext.field === "string" ? { field: ext.field } : {}),
        },
      ]);
    else if (
      p.status === 409 &&
      !missing &&
      (ext.code === "rundan_stangd" || ext.code === "epost_kan_inte_anvandas")
    )
      showProblem({ individual_id: null, code: ext.code, message: p.detail });
    else if (p.status === 409) {
      // Someone changed or sent the report: show the current one.
      setSaveState("conflict");
      reloadChanged();
    } else
      showProblem({
        individual_id: null,
        code: "fel",
        message: p.detail,
        error: reportError("Rapporten", "skickas", p),
      });
    setPhase("idle");
  };

  const ENV_TEXT = "Miljön har bytts. Ladda om sidan.";
  const send = async (body: Submission | Completion) => {
    if (!link && readModeCookieClient() !== env)
      return handle({ status: 400, detail: ENV_TEXT });
    setPhase("sending");
    const full = "ending_genbank" in body;
    const res = await safe(
      track(
        key,
        full
          ? actionsRef.current.submitReport(herd.herd, year, body, env, post)
          : actionsRef.current.submitCompletion!(herd.herd, year, body, env),
      ),
    );
    if (res.ok) {
      submitOver();
      setPhase("idle");
      if (!full) {
        setReplaced(body.revision);
        frozenCompletion.current = null;
        setVersion(0);
        setAnswerSaved(true);
        setSaveState("saved");
        refreshView();
        return;
      }
      keyRef.current = keyAfter("ok", keyRef.current!);
      frozen.current = null;
      updatedAt.current = null;
      lastDraft.set(key, null); // Skicka took the draft
      if (ownsLocal()) writeLocal(store, herd.herd, year, null);
      setLocalCopy(false);
      setVersion(0); // nothing is edited since: Ändra must not save an unchanged draft (#563)
      setSaveState("saved"); // a conflict before it is over
      setReceipt(res.data);
      setMode("receipt");
      setWithdrawn(null);
      // On paper the submit has closed the item: ReportView is not read again
      // (with ?post= it would be refused), and the Receipt is the answer.
      if (!isPaper) {
        setFields(emptyPaperFields()); // sent: the private fields leave memory (U15)
        // a first Skicka replaced nothing: Receipt shows no actions until the view has the report
        setReplaced(body.revision ?? undefined);
        refreshView();
      } else if (!res.data.warnings.length && !res.data.matrikel.length)
        paper!.leave(summaryLine(herd.herd, res.data), "next");
    } else if (
      res.problem.status === 408 ||
      res.problem.status === 502 ||
      res.problem.status === 504
    )
      setPhase("timeout"); // the same key and the same body go again
    else handle(res.problem);
  };

  const prepareReport = () => {
    let body: Submission = toBody(
      state,
      keyRef.current!,
      baseRevision.current,
      view.rabbits.map((r) => r.id),
      view.sales.map((s) => s.individual_id),
      waiting,
    );
    // toBody omits a half-filled death or sale, an impossible day too, and a report that ends the herd needs no
    // answer for its row: the server would take it without the death or sale. Show what the row still needs.
    // Only a row still to answer: a moved one counts by its move.
    const incomplete = view.rabbits
      .filter((r) => {
        const e = state.rabbits[r.id];
        // an unreadable weight blocks a moved row too: leaving it out would drop an answer already sent
        const half =
          (r.state === "att_valja" ||
            !!view.report?.submitted?.rabbits?.[r.id]) &&
          (e?.val === "dod" || e?.val === "sald");
        return (half || (!!e && unreadableWeight(e))) && !body.rabbits[r.id];
      })
      .map((r) => r.id);
    for (const { individual_id: id } of waiting) {
      const e = state.rabbits[id];
      if (e && (e.val === "dod" || unreadableWeight(e)) && !body.vantande?.[id])
        incomplete.push(id);
    }
    halfDone.current = incomplete.map((id) => leftOut(state, id));
    if (cleared.current) body = { ...body, rensad: cleared.current };
    if (!ownMembership)
      body = {
        ...body,
        membership_after_end: heldMembership(body.ending_genbank),
      };
    if (isPaper) {
      if (!receivedOn) return fail("Ange dagen blanketten kom in.");
      if (signedOn > receivedOn)
        return fail(
          "Blankettens datum kan inte vara senare än dagen den kom in.",
        );
      const matrikel = matrikelBody(fields);
      body = {
        ...body,
        inbox_item_id: item.id,
        received_on: receivedOn,
        ...(signedOn ? { signed_on: signedOn, signed_on_confirmed: true } : {}),
        ...(matrikel ? { matrikel } : {}),
      };
    } else if (view.member_details?.mode === "link") {
      const matrikel = detailsBody(view.member_details, fields);
      if (matrikel) body = { ...body, matrikel };
    }
    return body;
  };

  const prepareCompletion = () => {
    const report = view.report;
    if (!report?.can_complete_missing) return;
    const answered = report.not_stated.filter((id) => {
      if (!answeredHere.has(id)) return false;
      const val = state.rabbits[id]?.val;
      return val === "kvar" || val === "dod" || val === "sald";
    });
    if (!answered.length) return fail(NO_CHOICE);
    const submissionKey = newKey(); // its own, never the draft's (keyRef)
    const { rabbits } = toBody(state, submissionKey, report.revision, answered);
    // toBody omits a half-filled death or sale. Show what its row still needs.
    halfDone.current = answered
      .filter((id) => !rabbits[id])
      .map((id) => leftOut(state, id));
    if (halfDone.current.length === answered.length)
      return showRefusals(halfDone.current);
    return {
      submission_key: submissionKey,
      revision: report.revision,
      rabbits,
    };
  };

  // Skicka is held from the dry run on: a form mounted meanwhile (Back) waits for it.
  const skicka = async () => {
    let over = () => {};
    hold(key, new Promise<void>((resolve) => (over = resolve)));
    try {
      await checkAndSend();
    } finally {
      over();
    }
  };
  const checkAndSend = async () => {
    if (
      submitting.current ||
      phase !== "idle" ||
      syncing ||
      olderCopy ||
      refreshing
    )
      return;
    setAnswerSaved(false);
    if (!link && readModeCookieClient() !== env) return fail(ENV_TEXT);
    const body = missing ? prepareCompletion() : prepareReport();
    if (!body) return;
    clearTimeout(autosaveTimer.current); // a pending autosave must not reach the server after the submission
    // a save on its way may fail, and Skicka drops its answer: save again if Skicka is refused
    resumeAutosave.current = autosavePending.current || saving.current !== null;
    submitting.current = true;
    submissions.current += 1;
    setPhase("checking");
    if ("ending_genbank" in body && remainingDetails.current) {
      const matrikel = await remainingDetails.current();
      if (matrikel) body.matrikel = matrikel;
    }
    // Held only in memory: a retry may include a buyer or matrikel details.
    const full = "ending_genbank" in body;
    if (full) frozen.current = body;
    else frozenCompletion.current = body;
    const dry = await safe(
      full
        ? actionsRef.current.dryRun(herd.herd, year, body, env, post)
        : actionsRef.current.dryRunCompletion!(herd.herd, year, body, env),
    );
    if (!dry.ok) {
      return handle(dry.problem);
    }
    // #647: a reason is asked for and the form has no Orsak: another user sent the report while it was entered
    if (
      isPaper &&
      !needReason &&
      dry.data.refusals.some((r) => r.code === "orsak_kravs")
    )
      return handle({ status: 409, detail: "" });
    // A half answer never goes, but the dry run without it says what else is missing: one box for all of it,
    // which agrees with the counter (#536).
    if (!dry.data.ok || halfDone.current.length) {
      showRowRefusals(dry.data.refusals);
      submitOver();
      return setPhase("idle");
    }
    setRefusals(null);
    await send(body);
  };

  const withdraw = async (reason?: string): Promise<React.ReactNode> => {
    if (!link && readModeCookieClient() !== env) return ENV_TEXT;
    setWithdrawing(true);
    const res = await safe(
      track(
        key,
        actionsRef.current.withdrawReport(
          herd.herd,
          year,
          view.report!.revision,
          reason,
          env,
          post,
        ),
      ),
    );
    setWithdrawing(false);
    if (res.ok) {
      keyRef.current = keyAfter("withdrawn", keyRef.current!);
      baseRevision.current = null; // the report is gone
      keepMissingEdits.current = false;
      const d = res.data.draft;
      // without a draft the answers stay on screen as the report had them, not as typed before a clearing (#304)
      setState(
        fromBody(d?.data ?? view.report!.submitted ?? {}, view, waiting),
      );
      cleared.current = d ? res.data.rensad : view.rensad;
      updatedAt.current = d?.updated_at ?? null;
      lastDraft.set(key, d ? d.updated_at : null);
      setWithdrawn({
        date: fmtDate(new Date().toISOString()),
        saved: !!d && !pastLastDay(view),
      });
      setReceipt(null);
      setMode("form");
      setVersion(0); // so that "Dragen tillbaka" shows until the next edit
      setReplaced(view.report!.revision);
      refreshView();
      return null;
    }
    const ext = res.problem.extensions ?? {};
    if (gone(res.problem)) {
      router.replace("/rapport/ogiltig");
      return null;
    }
    if (res.problem.status === 403)
      return "Tiden för att dra tillbaka rapporten har gått ut.";
    if (res.problem.status === 409) return `${CONFLICT_TEXT}. Ladda om sidan.`;
    if (Array.isArray(ext.refusals))
      return refusalText((ext.refusals as Refusal[])[0]);
    return reportError("Rapporten", "dras tillbaka", res.problem);
  };

  const startChange = () => {
    // The browser copy as it is now, also one this or another tab wrote after the mount (the same stamps too): a copy
    // at the server's version is the base and sent, an older one is offered (#275's "Osparade ändringar på den här
    // enheten"). Only answers typed on the focused page and not sent go on top.
    const local = localChoice(view, store, isPaper);
    const next =
      local?.adopt ??
      fromBody(view.draft?.data ?? view.report?.submitted ?? {}, view, waiting);
    if (keepMissingEdits.current)
      for (const id of view.report?.not_stated ?? []) {
        const e = state.rabbits[id];
        if (answeredHere.has(id) && e?.val && e.val !== "ej_angiven")
          next.rabbits[id] = e;
      }
    setState(next);
    updatedAt.current = view.draft?.updated_at ?? null;
    baseRevision.current = view.report?.revision ?? null;
    cleared.current = view.rensad;
    if (local?.older) {
      setOlderCopy(local.older);
      setVersion(0); // nothing is saved before the choice
    } else if (local?.adopt) setVersion((n) => n + 1); // autosave sends it
    keepMissingEdits.current = false;
    setLocalCopy(false);
    setMode("form");
  };

  // ---- Texts and states ---------------------------------------------------
  const device =
    typeof navigator !== "undefined" &&
    /Mobi|Android|iPhone/i.test(navigator.userAgent)
      ? "telefonen"
      : "webbläsaren";
  const status: StatusKind = syncing
    ? { kind: "syncing" }
    : phase === "timeout"
      ? { kind: "timeout" }
      : phase !== "idle"
        ? { kind: "sending" }
        : saveState === "offline"
          ? { kind: "offline", device }
          : saveState === "elsewhere"
            ? { kind: "elsewhere", device }
            : saveState === "loggedout"
              ? {
                  kind: "loggedout",
                  autosave: !missing,
                  href: link
                    ? null
                    : `/auth/sign-in?return_to=${encodeURIComponent(typeof window === "undefined" ? "/stamboken/arsrapport" : window.location.pathname)}`,
                }
              : saveState === "conflict"
                ? { kind: "conflict" }
                : saveState === "closed"
                  ? { kind: "closed" }
                  : withdrawn && version === 0
                    ? { kind: "withdrawn", ...withdrawn }
                    : saveState === "saving"
                      ? { kind: "saving" }
                      : { kind: "saved", at: savedAt, changing: !!view.report };
  const timeoutAlert = syncTimeout && (
    <div role="alert" className={styles.errorBox}>
      <h2>Det gick inte att hämta senaste versionen</h2>
      <button
        type="button"
        className={`sb-btn ${styles.btn}`}
        onClick={() => window.location.reload()}
      >
        Ladda om sidan
      </button>
    </div>
  );
  // A reload on its way where the form's status card is not shown (the
  // receipt, the paper gates): nothing there acts on the old view meanwhile.
  const syncNote = syncing && (
    <>
      <ReportStatus status={{ kind: "syncing" }} />
      {timeoutAlert}
    </>
  );
  // One short line for the sticky bar below 980 px; the card stays the only
  // live region, so this one is hidden from screen readers.
  const shortStatus =
    status.kind === "saved"
      ? status.at
        ? `Sparat ${status.at}`
        : "Sparas medan du skriver"
      : status.kind === "saving"
        ? "Sparar …"
        : status.kind === "offline"
          ? `Offline, sparas i ${status.device}`
          : status.kind === "elsewhere"
            ? "Sparas inte, läget är bytt"
            : status.kind === "loggedout"
              ? link
                ? "Sidan stängdes, sparas i webbläsaren"
                : "Utloggad, sparas i webbläsaren"
              : status.kind === "conflict"
                ? "Ändrad på en annan enhet"
                : null;
  const deadline: StatusKind | null = round.deadline
    ? round.deadline < todayStockholm()
      ? { kind: "late", deadline: fmtDate(round.deadline), paper: isPaper }
      : {
          kind: "deadline",
          deadline: fmtDate(round.deadline),
          paper: isPaper,
          endDate:
            canSendFirst && round.end_date
              ? fmtDate(round.end_date)
              : undefined,
        }
    : null;
  // An open form too, when the round's days are moved under it: its Skicka would be refused.
  const closedText = !canEdit && (!view.report || mode === "form");
  const heading = item ? (
    <header>
      <h1 className={styles.title}>
        Från blankett · {herd.herd} · Ärende {item.id}
      </h1>
      <p className={styles.herdLine}>
        {herd.name} <Link href={`${QUEUE}/${item.id}`}>Till ärendet</Link>
      </p>
    </header>
  ) : (
    <header>
      <h1 className={styles.title}>Årsrapport {year}</h1>
      <p className={styles.herdLine}>
        Besättning {herd.herd}
        {herd.name ? ` · ${herd.name}` : ""}
      </p>
      {film && (
        <p className={styles.herdLine}>
          {/* a new tab: the film is watched beside the report */}
          <a
            href={MANUAL_PATH + REPORT_FILM_ANCHOR}
            target="_blank"
            rel="noopener"
          >
            Se filmen: så gör du årsrapporten
          </a>{" "}
          (öppnas i ny flik)
        </p>
      )}
    </header>
  );
  const helpButton = onHelp && (
    <button
      type="button"
      className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
      onClick={onHelp}
    >
      Få hjälp
    </button>
  );
  const root = {
    "--report-sticky-top": stickyTop ? "var(--shell-top)" : "0px",
  } as React.CSSProperties;
  const olderNotice = olderCopy && (
    <MbCard title="Osparade ändringar på den här enheten">
      <p>
        Rapporten har ändrats sedan du ändrade här. Nu visas den sparade
        versionen.
      </p>
      <div className={styles.actions}>
        <button
          type="button"
          className={`sb-btn ${styles.btn}`}
          onClick={() => {
            const s = fromBody(olderCopy, view, waiting);
            baseRevision.current = view.report?.revision ?? null; // the user's choice, over the version shown
            cleared.current = olderCopy.rensad; // a clearing since it was offered: the server refuses it
            setState({ ...s, reason: state.reason || s.reason }); // the one just typed at the paper gate goes first
            setEntered(enteredFrom(view.rabbits, s));
            setLocalCopy(true);
            setOlderCopy(null);
            if (!missing) setMode("form");
            setVersion((n) => n + 1);
          }}
        >
          Använd den lokala kopian
        </button>
        <button
          type="button"
          className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
          onClick={() => {
            writeLocal(store, herd.herd, year, null);
            setOlderCopy(null);
          }}
        >
          Behåll den sparade
        </button>
      </div>
    </MbCard>
  );

  if (mode === "receipt" && isPaper && receipt) {
    // The submit closed the item: the Receipt alone, with what the matrikel took.
    return (
      <div className={styles.root} style={root}>
        {heading}
        <Receipt
          view={{ ...view, report: null }}
          receipt={receipt}
          receivedOn={receivedOn}
          hasDraft={false}
          busy={false}
          onChange={startChange}
          onWithdraw={withdraw}
          focusOnMount={!!receipt}
        />
        {receipt.matrikel.length > 0 && (
          <div className={`${styles.status} ${styles.info}`}>
            <p>
              Sparat i matrikeln:{" "}
              {receipt.matrikel.map((f) => MATRIKEL_LABEL[f] ?? f).join(", ")}.
            </p>
          </div>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            className={`sb-btn ${styles.btn}`}
            onClick={() => paper!.leave(null, "next")}
          >
            Nästa blankett
          </button>
        </div>
      </div>
    );
  }
  if (mode === "receipt" && (view.report || receipt)) {
    return (
      <div className={`${styles.root} ${styles.receiptRoot}`} style={root}>
        {heading}
        {editor && (
          <ReportStatus status={{ kind: "editor", herd: herd.herd }} />
        )}
        {syncNote}
        {/* #647: the receipt is another user's report, so it says that this one's changes did not go */}
        {saveState === "conflict" && !syncing && !olderCopy && (
          <ReportStatus status={{ kind: "conflict" }}>
            <p>{view.draft ? CONFLICT_DRAFT_TEXT : CONFLICT_UNSENT_TEXT}</p>
          </ReportStatus>
        )}
        {olderNotice}
        <Receipt
          view={view}
          receipt={receipt}
          accountOffer={accountOffer}
          others={others}
          hasDraft={!!view.draft || localCopy}
          busy={withdrawing || syncing || refreshing}
          onChange={startChange}
          onWithdraw={withdraw}
          focusOnMount={!!receipt}
        />
        {helpButton && <div className={styles.actions}>{helpButton}</div>}
      </div>
    );
  }

  // The gates in front of the paper form: the item's intyg, a member's draft,
  // a report already sent (at most one shows).
  const archive = async () => {
    setArchiveError(null);
    setArchiving(true);
    let error: React.ReactNode = null;
    for (const id of paper!.documentIds) {
      const res = await safe(paper!.archive(id));
      if (!res.ok)
        error ??= reportError("Blanketten", "arkiveras", res.problem);
    }
    setArchiving(false);
    if (error) setArchiveError(error);
    else paper!.leave(`Blanketten för ${herd.herd} är arkiverad.`, "inbox");
  };
  if (isPaper && (paper!.intygPending || gate)) {
    return (
      <div className={styles.root} style={root}>
        {heading}
        {syncing ? (
          syncNote
        ) : paper!.intygPending ? (
          <div className={`${styles.status} ${styles.info}`} role="status">
            <p>
              Registrera intygen i ärendet först.{" "}
              <Link href={`${QUEUE}/${item.id}`}>Till ärendet</Link>
            </p>
          </div>
        ) : gate === "draft" ? (
          <MbCard title="Medlemmen har påbörjat rapporten">
            <p>
              Medlemmen har påbörjat rapporten (senast{" "}
              {fmtDate(view.draft!.updated_at)}).
            </p>
            <div className={styles.actions}>
              <button
                type="button"
                className={`sb-btn ${styles.btn}`}
                onClick={() => {
                  const s = fromBody(view.draft!.data, view, waiting);
                  setState(s);
                  setEntered(enteredFrom(view.rabbits, s));
                  writeLocal(store, herd.herd, year, null);
                  setLocalCopy(false);
                  setGate(null);
                }}
              >
                Fortsätt på medlemmens utkast
              </button>
              <button
                type="button"
                className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                onClick={() => {
                  setState(emptyState());
                  setEntered([]);
                  writeLocal(store, herd.herd, year, null);
                  setLocalCopy(false);
                  setGate(null);
                }}
              >
                Börja från blanketten
              </button>
            </div>
          </MbCard>
        ) : (
          <>
            {saveState === "conflict" && (
              <ReportStatus status={{ kind: "conflict" }}>
                <p>{olderCopy ? CONFLICT_KEPT_TEXT : CONFLICT_UNSENT_TEXT}</p>
              </ReportStatus>
            )}
            <MbCard title="Redan rapporterad">
              <p>Redan rapporterad den {fmtDate(view.report!.received_at)}.</p>
              <label className={styles.label}>
                Varför ändras rapporten?
                <textarea
                  className={styles.field}
                  rows={2}
                  maxLength={500}
                  value={state.reason}
                  onChange={(e) =>
                    setState((s) => ({ ...s, reason: e.target.value }))
                  }
                />
              </label>
              {archiveError && (
                <p className={styles.errorText} role="alert">
                  {archiveError}
                </p>
              )}
              <div className={styles.actions}>
                <button
                  type="button"
                  className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                  disabled={archiving}
                  onClick={archive}
                >
                  Arkivera blanketten
                </button>
                <button
                  type="button"
                  className={`sb-btn ${styles.btn}`}
                  disabled={archiving || !state.reason.trim()}
                  onClick={() => {
                    const base = localCopy
                      ? state // adopted at the mount, at the server's version
                      : fromBody(
                          view.draft?.own
                            ? view.draft.data
                            : (view.report!.submitted ?? {}),
                          view,
                          waiting,
                        );
                    baseRevision.current = view.report!.revision;
                    if (!localCopy) cleared.current = view.rensad;
                    setState({ ...base, reason: state.reason });
                    setEntered(enteredFrom(view.rabbits, base));
                    setGate(null);
                  }}
                >
                  Ändra rapporten
                </button>
              </div>
            </MbCard>
          </>
        )}
      </div>
    );
  }

  const rabbitErrors = [...rowErrors.keys()];
  const byId = new Map(view.rabbits.map((r) => [r.id, r]));
  // #636: the counter leaves these parts out, so the box says how many stand there
  const uncounted =
    isPaper || missing
      ? []
      : [
          ["Äldre kaniner", older.filter((r) => rowErrors.has(r.id)).length],
          [
            "Väntande kaniner",
            waiting.filter((r) => rowErrors.has(r.individual_id)).length,
          ],
        ]
          .filter(([, n]) => n)
          .map(([part, n]) => `${n} under ${part}`);
  const lonely = (refusals ?? []).filter((r) => r.individual_id === null);
  const emailRefusal = lonely.find(
    (r) => refusalField[r.code] === "paper-email",
  );
  const buttonText = missing
    ? "Skicka svar"
    : isPaper
      ? "Skicka och nästa blankett"
      : view.report
        ? "Skicka ändringarna"
        : "Skicka årsrapporten";
  const sending = phase === "checking" || phase === "sending";
  const lower = <ReportStatus status={status} />;
  const errorBox = refusals && (
    <div
      ref={boxRef}
      tabIndex={-1}
      role="alert"
      className={styles.errorBox}
      id="felruta"
    >
      <h2>
        {rabbitErrors.length > 0
          ? `${rabbitErrors.length} ${wordForm(rabbitErrors.length, "kanin är inte klar", "kaniner är inte klara")}${uncounted.length ? ` (${uncounted.join(", ")})` : ""}`
          : "Rapporten kan inte skickas"}
      </h2>
      <ul>
        {rabbitErrors.map((id) => {
          const r =
            byId.get(id) ?? view.vantande.find((r) => r.individual_id === id);
          const text = rowErrors.get(id);
          return (
            <li key={id}>
              <a
                href={`#rabbit-${id}`}
                onClick={(e) => {
                  e.preventDefault();
                  reveal(id);
                }}
              >
                {r ? `${r.number} ${r.name ?? ""}` : `Kanin ${id}`}
              </a>
              : {text}
            </li>
          );
        })}
        {lonely.map((r, i) => (
          <li key={i}>
            {refusalField[r.code] ? (
              <a
                href={`#${refusalField[r.code]}`}
                onClick={(e) => {
                  e.preventDefault();
                  focusId(refusalField[r.code]);
                }}
              >
                {refusalText(r)}
              </a>
            ) : (
              (r.error ?? refusalText(r))
            )}
          </li>
        ))}
      </ul>
      {!missing && rabbitErrors.length > 0 && (
        <button
          type="button"
          className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
          onClick={() => chooseFilter("inte_klara")}
        >
          Visa bara dem som inte är klara
        </button>
      )}
    </div>
  );
  const memberRow = (r: RabbitView) => (
    <RabbitRow
      key={r.id}
      r={r}
      entry={
        missing && !answeredHere.has(r.id)
          ? UNSTATED // the paper's answer, not a draft's
          : state.rabbits[r.id]
      }
      ending={!missing && state.ending}
      year={year}
      canSell={view.can_sell}
      proposal={proposalFor(r.id)}
      done={!!done.get(r.id)}
      error={rowErrors.get(r.id)}
      needsBuyer={needsBuyer.has(r.id)}
      onChange={onRow}
      onSell={onSell}
      onUndo={
        actions.undoSale && !missing // the focused page answers only what paper left out
          ? (id) =>
              askUndo({
                id,
                number: r.number,
                date: r.later?.date ?? "",
                dayKnown: r.later?.day_known ?? true,
                to: r.undo_to ?? "",
              })
          : undefined
      }
      onNextWeight={onNextWeight}
      onClear={clearable(view, r) && !missing ? clearRow : undefined}
    />
  );
  const saleDialogs = (
    <>
      <SoldDialog
        open={soldFor !== null && !syncing}
        number={soldRabbit?.number ?? ""}
        year={year}
        firstYear={
          soldRabbit && earlyYears
            ? deathYears(soldRabbit, year, null)[0]
            : undefined
        }
        genebankId={herd.genebank_id}
        ownHerd={herd.herd}
        loadHerds={actions.getGenebankHerds}
        existing={
          soldFor !== null ? (state.rabbits[soldFor]?.sald ?? null) : null
        }
        submitted={
          soldFor !== null
            ? (view.report?.submitted?.rabbits?.[soldFor]?.sald ?? null)
            : null
        }
        canSell={view.can_sell}
        guardTyping={!!link}
        memberLookup={memberLookup}
        rabbit={soldRabbit}
        isPaper={isPaper}
        onRegister={direct && !earlyYears ? register : undefined}
        undoable={
          (view.access === "owner" || view.access === "caretaker") && !isPaper
        }
        addressRequired={
          !isPaper && view.access !== "manager" && view.access !== "admin"
        }
        onSave={(s: SaldState) => {
          if (syncing) return;
          onRow(soldFor!, { val: "sald", sald: s });
          setSoldFor(null);
          if (isPaper) focusLater("paper-number"); // the next row
        }}
        onClose={() => setSoldFor(null)}
      />
      <VoidHerdTrackingDialog
        open={!!undoing}
        mode="undoSale"
        row={
          undoing &&
          ({
            date: undoing.date,
            kind: "TRANSFER",
            herd: {
              label:
                undoing.to === "GX1" || undoing.to === "MX1"
                  ? "Såld utanför genbanken"
                  : undoing.to,
            },
            reason_replaced: true, // the report asks no reason: the system's, as for a seller with a buyer outside
          } as unknown as HerdTrackingRow)
        }
        summary={undoing && undoText(undoing)}
        busy={undoBusy}
        error={undoError}
        onClose={() => setUndoing(null)}
        onConfirm={(_reason, operationId) => void undoSale(operationId)}
      />
    </>
  );
  const sendButton =
    phase === "timeout" ? (
      <button
        type="button"
        className={`sb-btn ${styles.btn}`}
        onClick={() =>
          send(missing ? frozenCompletion.current! : frozen.current!)
        }
      >
        Försök igen
      </button>
    ) : (
      <button
        type="button"
        className={`sb-btn ${styles.btn}`}
        onClick={skicka}
        disabled={sending || syncing || !!olderCopy || !ready || refreshing}
      >
        {sending ? "Skickar…" : buttonText}
      </button>
    );

  if (missing && view.report) {
    return (
      <div className={styles.root} style={root}>
        {heading}
        <h2 className={styles.headline}>Kaniner som saknas på blanketten</h2>
        <p className={styles.lead}>
          Årsrapporten är inskickad. Här kan du komplettera de kaniner som
          saknas.
        </p>
        <p className={styles.lead}>Du kan svara för en kanin i taget.</p>
        {helpButton && <p className={styles.lead}>{helpButton}</p>}
        {answerSaved && (
          <p role="status">
            Svaret är sparat. Datumet då årsrapporten kom in är oförändrat.
          </p>
        )}
        {olderNotice}
        {status.kind !== "saved" && lower}
        {timeoutAlert}
        {errorBox}
        {view.report.can_complete_missing ? (
          <fieldset
            className={styles.main}
            disabled={
              phase !== "idle" || syncing || refreshing || !!olderCopy || !ready
            }
          >
            <div className="sb-card-flat">
              <div className={styles.list}>{visible.map(memberRow)}</div>
            </div>
          </fieldset>
        ) : (
          <p>Alla kaniner på listan är besvarade.</p>
        )}
        {(view.report.can_complete_missing || phase === "timeout") &&
          sendButton}
        {(view.draft || localCopy || olderCopy) && (
          <p className={styles.lead}>
            Du har fler ändringar som inte är skickade.
          </p>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
            disabled={phase !== "idle" || syncing}
            onClick={() => {
              keepMissingEdits.current = version > 0;
              setRefusals(null);
              setMode("receipt");
            }}
          >
            Visa hela rapporten
          </button>
        </div>
        {saleDialogs}
      </div>
    );
  }
  const endCard = (
    <MbCard title="Jag avslutar min besättning">
      <div className={styles.detail}>
        <div className={`${styles.choices} ${styles.stacked}`}>
          <label className={styles.choice}>
            <input
              type="checkbox"
              checked={state.ending}
              onChange={(e) => {
                const ending = e.target.checked;
                edit((s) => ({ ...s, ending }));
                if (ending) clearMissingChoices(unanswered, true);
              }}
            />
            <span>Jag avslutar min besättning</span>
          </label>
        </div>
        {state.ending && (
          <>
            <p className={styles.lead}>
              Fyll gärna i döda och sålda kaniner också, så att registret
              stämmer. Besättningen kan väckas igen genom att kontakta
              genbanksansvarig, med samma besättningsnummer.
            </p>
            {!view.other_active_herd && (
              <div
                role="radiogroup"
                aria-label="Medlemskapet"
                className={`${styles.choices} ${styles.stacked}`}
              >
                {(
                  [
                    [
                      "kvar_utan_genbank",
                      "Jag vill vara kvar i föreningen som medlem utan besättning",
                    ],
                    [
                      "avsluta_medlemskap",
                      "Jag vill även avsluta mitt medlemskap",
                    ],
                  ] as [Membership, string][]
                ).map(([v, label]) => (
                  <label key={v} className={styles.choice}>
                    <input
                      type="radio"
                      name="membership"
                      checked={shownMembership === v}
                      disabled={!ownMembership}
                      onChange={() => edit((s) => ({ ...s, membership: v }))}
                    />
                    <span>{label}</span>
                  </label>
                ))}
                {!ownMembership && (
                  <p className={styles.meta}>{ENDS_MEMBERSHIP_MAIN_ONLY}</p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </MbCard>
  );
  // Paper: the rows typed in, in the order they were typed, and the rest of the
  // register that the form does not mention.
  const noop = () => undefined;
  const enteredSet = new Set(entered);
  const shownIds = new Set(visible.map((r) => r.id)); // the filter of the error box
  const onFilter = (id: number) => filter === "alla" || shownIds.has(id);
  const enteredRabbits = entered.flatMap((id) => byId.get(id) ?? []);
  // #627: a row with an answer or an error stays when the rabbit moves meanwhile: it may stop Skicka.
  const allRest = view.rabbits.filter(
    (r) =>
      !enteredSet.has(r.id) &&
      ((r.state === "att_valja" && !r.frivillig) ||
        state.rabbits[r.id]?.val ||
        rowErrors.has(r.id)),
  );
  const restRabbits = allRest.filter((r) => onFilter(r.id));
  const unchosen = unanswered.filter((r) => !enteredSet.has(r.id));
  // The state and the error box: above the table on a wide screen (#478), at the top of the side column on paper.
  const alerts = (
    <div className={styles.alerts}>
      {deadline && <ReportStatus status={deadline} />}
      {timeoutAlert}
      {errorBox}
    </div>
  );

  return (
    <div
      className={`${styles.root} ${closedText || isPaper ? "" : styles.wide} ${isPaper ? styles.paperForm : ""}`}
      style={root}
      data-report-root={stickyTop === 0 ? "bare" : "shell"}
    >
      {heading}
      <p className={styles.lead}>
        {`Rapporten gäller kaninerna som fanns i ${isPaper ? "besättningen" : "din besättning"} den 31 december ${year}.`}
      </p>
      {link && loginTip && (
        <p className={styles.lead}>
          Logga gärna in i Stamboken, så kan du sälja direkt och ändra dina
          uppgifter.{" "}
          <a
            href={`/auth/sign-in?return_to=/stamboken/arsrapport/${herd.herd}/${year}`}
            onClick={signIn}
          >
            Logga in
          </a>{" "}
          Rapporterar du åt någon annan? Fortsätt då här utan att logga in.
        </p>
      )}
      {(link || helpButton) && (
        <p
          className={styles.lead}
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "8px 16px",
          }}
        >
          {link && (
            <a
              href={reportLinkPath(
                `${linkApi}/v2/arsrapport/besattning/${herd.herd}/${year}/registerutdrag.pdf`,
              )}
            >
              Registerutdraget (PDF)
            </a>
          )}
          {helpButton}
        </p>
      )}
      {editor && !isPaper && (
        <ReportStatus status={{ kind: "editor", herd: herd.herd }} />
      )}
      {olderNotice}
      {closedText ? (
        <ReportStatus
          status={{
            kind: "closed",
            opens:
              round.start_date && round.start_date > todayStockholm()
                ? fmtDate(round.start_date)
                : undefined,
          }}
        />
      ) : (
        <div className={styles.layout}>
          {!isPaper && alerts}
          {/* no list, so no search, filters or counter on a wide screen */}
          <div
            className={`${styles.side} ${rabbits.length || isPaper ? "" : styles.noRabbits}`}
          >
            {isPaper && alerts}
            {isPaper && (
              <div className={styles.sticky}>
                <span className={styles.counter} aria-live="polite">
                  {entered.length}{" "}
                  {wordForm(entered.length, "inmatad", "inmatade")},{" "}
                  {allRest.length} kvar
                </span>
                {!ready && <span className={styles.stickyStatus}>Laddar…</span>}
              </div>
            )}
            {!isPaper && (
              <>
                <div className={styles.sticky}>
                  <div className={styles.stickyRow}>
                    {rabbits.length >= SEARCH_FROM && (
                      <label className={styles.searchLabel}>
                        Hitta en kanin
                        <input
                          type="search"
                          className={styles.field}
                          placeholder="Nummer eller namn"
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter" || visible.length !== 1)
                              return;
                            e.preventDefault();
                            focusRow(visible[0].id);
                          }}
                        />
                      </label>
                    )}
                    <span className={styles.counter} aria-live="polite">
                      {doneCount} av {rabbits.length} klara
                    </span>
                  </div>
                  {!ready && (
                    <span className={styles.stickyStatus}>Laddar…</span>
                  )}
                  {shortStatus && (
                    <span className={styles.stickyStatus} aria-hidden="true">
                      {shortStatus}
                    </span>
                  )}
                  <progress
                    className={styles.progress}
                    max={rabbits.length || 1}
                    value={doneCount}
                    aria-hidden="true"
                  />
                </div>

                <div className={styles.filters} role="group" aria-label="Visa">
                  {(
                    [
                      ["inte_klara", `Inte klara (${notDone.length})`],
                      ["kvar", "Finns kvar"],
                      ["dod", "Döda"],
                      ["sald", "Sålda"],
                      ["kopt", "Köpta"],
                      ["alla", "Alla"],
                    ] as [Filter, string][]
                  ).map(([f, label]) => (
                    <button
                      key={f}
                      type="button"
                      className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                      aria-pressed={filter === f}
                      onClick={() => chooseFilter(f)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <ul className={styles.hints}>
                  {rabbits.length >= SEARCH_FROM && (
                    <li>
                      <kbd>Enter</kbd> i sökfältet: gå till kaninen vid en träff
                    </li>
                  )}
                  <li>
                    <kbd>Enter</kbd> i Vikt: nästa kanin som saknar vikt
                  </li>
                </ul>
              </>
            )}
          </div>
          <fieldset
            disabled={phase !== "idle" || syncing || !!olderCopy || !ready}
            className={styles.main}
          >
            {isPaper && (
              <MbCard title="Blanketten">
                <div className={styles.grid2}>
                  <label className={styles.label}>
                    Mottagen
                    <input
                      type="date"
                      className={styles.field}
                      style={{ width: "100%", boxSizing: "border-box" }}
                      value={receivedOn}
                      max={todayStockholm()}
                      onChange={(e) => setReceivedOn(e.target.value)}
                    />
                  </label>
                  <label className={styles.label}>
                    Blankettens datum
                    <input
                      type="date"
                      className={styles.field}
                      style={{ width: "100%", boxSizing: "border-box" }}
                      value={signedOn}
                      max={receivedOn || undefined}
                      onChange={(e) => setSignedOn(e.target.value)}
                    />
                  </label>
                </div>
              </MbCard>
            )}
            {isPaper && endCard}
            {isPaper && (
              <PaperChanges
                fields={fields}
                onChange={(next) => {
                  if (emailRefusal && next.epost !== fields.epost) {
                    const left = refusals!.filter((r) => r !== emailRefusal);
                    setRefusals(left.length ? left : null);
                  }
                  setFields(next);
                }}
                emailError={emailRefusal && refusalText(emailRefusal)}
                accountEnd={item.account_end}
              />
            )}
            {isPaper ? (
              <>
                {filter !== "alla" && (
                  <button
                    type="button"
                    className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                    onClick={() => setFilter("alla")}
                  >
                    Visa alla
                  </button>
                )}
                <div className="sb-card-flat" onKeyDown={onPaperKey}>
                  <div className={styles.list}>
                    {enteredRabbits
                      .filter((r) => onFilter(r.id))
                      .map((r) => (
                        <RabbitRow
                          key={r.id}
                          r={r}
                          paper
                          entry={state.rabbits[r.id]}
                          ending={state.ending}
                          year={year}
                          canSell={view.can_sell}
                          done={!!done.get(r.id)}
                          error={rowErrors.get(r.id)}
                          needsBuyer={needsBuyer.has(r.id)}
                          onChange={onRow}
                          onSell={onSell}
                          onNextWeight={noop}
                          onClear={
                            clearable(view, r) ? clearPaperRow : undefined
                          }
                        />
                      ))}
                    <NumberRow
                      herd={herd.herd}
                      year={year}
                      rabbits={view.rabbits}
                      entered={entered}
                      onPick={pickRabbit}
                      onReveal={reveal}
                    />
                  </div>
                </div>
                <MbCard
                  title={`Kvar i Stamboken men inte på blanketten (${unchosen.length})`}
                >
                  {unchosen.length > 0 && (
                    <button
                      type="button"
                      className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                      onClick={() => markRows(unchosen, "ej_angiven")}
                    >
                      Markera som ej angivna på blanketten
                    </button>
                  )}
                  <div onKeyDown={onPaperKey}>
                    {restRabbits.map((r) => (
                      <RabbitRow
                        key={r.id}
                        r={r}
                        paper
                        entry={state.rabbits[r.id]}
                        ending={state.ending}
                        year={year}
                        canSell={view.can_sell}
                        done={!!done.get(r.id)}
                        error={rowErrors.get(r.id)}
                        onChange={onRow}
                        onSell={onSell}
                        onNextWeight={noop}
                        onClear={clearable(view, r) ? clearPaperRow : undefined}
                      />
                    ))}
                  </div>
                </MbCard>
              </>
            ) : rabbits.length === 0 ? (
              <p>
                {older.length > 0
                  ? `Stamboken vet inte om någon av kaninerna i ${herd.herd} levde den 31 december ${year}. De står under Äldre kaniner nedan.`
                  : `Stamboken har inga kaniner registrerade i ${herd.herd} den 31 december ${year}.`}{" "}
                {showMissingRabbit
                  ? ADD_FROM_CERTIFICATE
                  : "Saknas kaniner? Kontakta genbanksansvarig."}{" "}
                {canSendFirst &&
                  (deadline?.kind === "deadline"
                    ? "Skicka in rapporten i tid ändå. "
                    : "Skicka in rapporten ändå. ")}
                Har du inga kaniner kvar? Välj Jag avslutar min besättning.
              </p>
            ) : (
              <div className="sb-card-flat">
                <div className={styles.list}>
                  <div className={styles.columns} aria-hidden="true">
                    <span>Kanin</span>
                    <span>Den 31 december</span>
                    <span>Vikt och hull (hull är frivilligt)</span>
                  </div>
                  {visible.map(memberRow)}
                  {visible.length === 0 && (
                    <p className={styles.meta} style={{ padding: 16 }}>
                      Ingen kanin matchar.
                    </p>
                  )}
                </div>
              </div>
            )}
            {!isPaper && older.length > 0 && (
              <MbCard title="Äldre kaniner">
                <p className={styles.meta}>{OLDER_TEXT}</p>
                <div className={styles.list}>{older.map(memberRow)}</div>
              </MbCard>
            )}
            {/* #420: Gotland only, as utils/gamla_kaniner.shown_for; a link without an account has no Min besättning */}
            {!isPaper && !link && herd.genebank.startsWith("Gotland") && (
              <p className={styles.meta}>
                Har du gamla kaniner kvar i Stamboken?{" "}
                {/* a new tab: a typed buyer lives only in this page's memory until Skicka */}
                <a
                  href={`/stamboken/min-besattning?${new URLSearchParams({ herd: herd.herd, tab: "individuals", filter: "gamla" })}`}
                  target="_blank"
                  rel="noopener"
                >
                  Se över dem under Min besättning
                </a>{" "}
                (öppnas i ny flik).
              </p>
            )}
            {showMissingRabbit && (
              <div className={styles.detail}>
                <AddRabbitPrompt
                  lead={rabbits.length > 0}
                  saved={rabbitSaved}
                  onOpen={() => setBuying(true)}
                />
              </div>
            )}
            {!isPaper &&
              rabbits.length > BIG_LIST &&
              seenEnd &&
              unanswered.length > 0 && (
                <div className={styles.detail}>
                  {askRest ? (
                    <div
                      className={styles.note}
                      role="alertdialog"
                      aria-label="Markera resten"
                    >
                      <span>
                        Markera {unanswered.length}{" "}
                        {wordForm(unanswered.length, "kanin", "kaniner")} som
                        finns kvar? Vuxna kaniner behöver ändå vikt eller Ej
                        vägd.
                      </span>
                      <button
                        type="button"
                        className={`sb-btn ${styles.btn}`}
                        onClick={() => {
                          markRows(unanswered, "kvar");
                          setAskRest(false);
                        }}
                      >
                        Ja, markera
                      </button>
                      <button
                        type="button"
                        className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                        onClick={() => setAskRest(false)}
                      >
                        Avbryt
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                      onClick={() => setAskRest(true)}
                    >
                      Markera resten som finns kvar
                    </button>
                  )}
                </div>
              )}

            {!isPaper && view.vantande.length > 0 && (
              <MbCard title="Väntande kaniner">
                <p>
                  Kaninerna står inte i din besättning än. Ditt svar sparas och
                  fylls i när kaninen har kommit in.
                </p>
                {view.vantande.map((r) => (
                  <RabbitRow
                    key={r.individual_id}
                    r={{ ...r, id: r.individual_id, state: "att_valja" }}
                    waitingFrom={r.from}
                    entry={state.rabbits[r.individual_id]}
                    ending={state.ending}
                    year={year}
                    canSell={false}
                    done={false}
                    error={rowErrors.get(r.individual_id)}
                    onChange={onRow}
                    onNextWeight={noop}
                  />
                ))}
              </MbCard>
            )}

            {!isPaper && view.kopbegaranden.length > 0 && (
              // The herd sees the state of each request sent to a seller.
              <MbCard title="Köp du har begärt">
                <ul className={styles.cardList}>
                  {view.kopbegaranden.map((r) => (
                    <li key={r.id}>
                      <RabbitLabel number={r.number} name={r.name} />
                      {isOutsideGenebankHerd(r.seller)
                        ? " (såld utanför genbanken)"
                        : ` från ${r.seller}`}{" "}
                      · {requestStateText(r)}
                    </li>
                  ))}
                </ul>
              </MbCard>
            )}

            {!isPaper && view.arenden.length > 0 && (
              // S8: what the queue still has for the herd, also after the round has closed
              <MbCard title="Ärenden hos genbanksansvarig">
                <ul className={styles.cardList}>
                  {view.arenden.map((c) => (
                    <li key={c.id}>
                      Ärende {c.id} · {caseText(c)} · {CASE_STATE_TEXT[c.state]}
                    </li>
                  ))}
                </ul>
              </MbCard>
            )}

            <MbCard title={`Kullar under ${year}`}>
              {litterRows.length === 0 ? (
                <p>Inga kullar under {year} i Stamboken.</p>
              ) : (
                <>
                  <p className={styles.litterSummary}>
                    {litterSummary(litters, visiblePending)}
                  </p>
                  <table className={styles.litterTable} role="table">
                    <thead role="rowgroup">
                      <tr role="row">
                        <th scope="col" role="columnheader">
                          Kull
                        </th>
                        <th scope="col" role="columnheader">
                          Född
                        </th>
                        <th scope="col" role="columnheader">
                          Mor
                        </th>
                        <th scope="col" role="columnheader">
                          Far
                        </th>
                        <th scope="col" role="columnheader">
                          Födda
                        </th>
                        <th scope="col" role="columnheader">
                          Levande vid 6 veckor
                        </th>
                      </tr>
                    </thead>
                    <tbody role="rowgroup">
                      {litterRows.map((litter) => (
                        <LitterRow
                          key={`${"state" in litter ? "pending" : "registered"}-${litter.id}`}
                          litter={litter}
                          action={
                            <LitterAction
                              litter={litter}
                              open={round.open}
                              canLitter={canLitter}
                              onConfirm={setConfirming}
                              onFinish={setLitterOpen}
                              onRemove={
                                actions.deletePendingLitter && setDeleteTarget
                              }
                              onKit={
                                actions.sendKit && ((l) => setKitLitter(l.id))
                              }
                            />
                          }
                        />
                      ))}
                    </tbody>
                  </table>
                </>
              )}
              {deletePendingError && (
                <p role="alert" className={styles.errorText}>
                  {deletePendingError}
                </p>
              )}
              {!litters.length && (
                <p>
                  Minst en kull krävs för stödet.
                  {visiblePending.length > 0 &&
                    " En kull räknas för stödet först när den är registrerad."}
                </p>
              )}
              {canLitter && (
                <button
                  type="button"
                  className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary} ${styles.addLitter}`}
                  onClick={() => setLitterOpen(true)}
                >
                  Lägg till kull
                </button>
              )}
            </MbCard>

            <MbCard title={`Sålda under ${year}`}>
              {view.sales.length === 0 ? (
                <p>Inga försäljningar under {year} i Stamboken.</p>
              ) : (
                <ul className={styles.cardList}>
                  {view.sales.map((s) => (
                    <li key={s.individual_id}>
                      <RabbitLabel number={s.number} name={s.name} /> till{" "}
                      {s.to_herd === "GX1" || s.to_herd === "MX1"
                        ? "utanför genbanken"
                        : s.to_herd}
                      , {fmtDayOrMonth(s.date, s.day_known)}
                      {s.undo && actions.undoSale && (
                        <>
                          {" "}
                          <button
                            type="button"
                            className="sb-btn sb-btn-secondary sb-btn-sm"
                            onClick={() =>
                              askUndo({
                                id: s.undo!,
                                number: s.number,
                                date: s.date,
                                dayKnown: s.day_known,
                                to: s.to_herd,
                              })
                            }
                          >
                            Ångra
                          </button>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </MbCard>

            <MbCard title="Hälsa">
              <div id="halsa" tabIndex={-1} className={styles.detail}>
                {/* Anders 2026-12-06: the paper form stays as it is; on screen, injuries are said not to count */}
                <p id="halsa-skador" className={styles.meta}>
                  Skador på grund av olycksfall eller liknande behöver inte
                  redovisas.
                </p>
                <div
                  className={styles.choices}
                  role="radiogroup"
                  aria-label="Hälsa"
                  aria-describedby="halsa-skador"
                >
                  {(
                    [
                      ["inga", "Inga sjukdomsfall eller defekter"],
                      ["ja", "Ja, fyll i"],
                    ] as const
                  ).map(([v, label]) => (
                    <label key={v} className={styles.choice}>
                      <input
                        type="radio"
                        name="health"
                        checked={state.health === v}
                        onChange={() => edit((s) => ({ ...s, health: v }))}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
                {state.health === "ja" && (
                  <>
                    {/* what the paper form says in its column heads */}
                    <p id="sjukdom-rutor" className={styles.meta}>
                      Antal: hur många kaniner som fick sjukdomen. Ålder: hur
                      gamla de var, till exempel 8 veckor eller 2 år.
                    </p>
                    {DISEASES.map(({ key, label }) => (
                      <div key={key} className={styles.line}>
                        <span
                          className={styles.label}
                          style={{ minWidth: "7em" }}
                        >
                          {label}
                        </span>
                        {key === "annat" && (
                          <input
                            className={styles.field}
                            aria-label="Annat, vad"
                            placeholder="Vad"
                            maxLength={100}
                            value={state.diseases.annat.namn}
                            onChange={(e) =>
                              edit((s) => ({
                                ...s,
                                diseases: {
                                  ...s.diseases,
                                  annat: {
                                    ...s.diseases.annat,
                                    namn: e.target.value,
                                  },
                                },
                              }))
                            }
                          />
                        )}
                        <input
                          className={styles.field}
                          style={{ width: "10ch" }}
                          inputMode="numeric"
                          aria-label={`${label}, antal kaniner`}
                          aria-describedby="sjukdom-rutor"
                          placeholder="Antal"
                          value={state.diseases[key].antal}
                          onChange={(e) =>
                            edit((s) => ({
                              ...s,
                              diseases: {
                                ...s.diseases,
                                [key]: {
                                  ...s.diseases[key],
                                  antal: e.target.value.replace(/\D/g, ""),
                                },
                              },
                            }))
                          }
                        />
                        <input
                          className={styles.field}
                          aria-label={`${label}, ålder`}
                          aria-describedby="sjukdom-rutor"
                          placeholder="Ålder"
                          maxLength={50}
                          value={state.diseases[key].alder}
                          onChange={(e) =>
                            edit((s) => ({
                              ...s,
                              diseases: {
                                ...s.diseases,
                                [key]: {
                                  ...s.diseases[key],
                                  alder: e.target.value,
                                },
                              },
                            }))
                          }
                        />
                      </div>
                    ))}
                    {state.defects.map((d, i) => (
                      <div key={i} className={styles.line}>
                        <select
                          className={styles.field}
                          aria-label="Kanin med defekt"
                          value={d.individual_id}
                          onChange={(e) =>
                            edit((s) => ({
                              ...s,
                              defects: s.defects.map((x, j) =>
                                j === i
                                  ? {
                                      ...x,
                                      individual_id: Number(e.target.value),
                                    }
                                  : x,
                              ),
                            }))
                          }
                        >
                          {view.rabbits.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.number} {r.name}
                            </option>
                          ))}
                          {view.sales // sold in the year: off the list, but its defect still counts
                            .filter(
                              (s) =>
                                !view.rabbits.some(
                                  (r) => r.id === s.individual_id,
                                ),
                            )
                            .map((s) => (
                              <option
                                key={s.individual_id}
                                value={s.individual_id}
                              >
                                {s.number}
                              </option>
                            ))}
                        </select>
                        <input
                          className={styles.field}
                          aria-label="Defekt"
                          placeholder="Vilken defekt"
                          maxLength={500}
                          value={d.beskrivning}
                          onChange={(e) =>
                            edit((s) => ({
                              ...s,
                              defects: s.defects.map((x, j) =>
                                j === i
                                  ? { ...x, beskrivning: e.target.value }
                                  : x,
                              ),
                            }))
                          }
                        />
                        <button
                          type="button"
                          className={`sb-btn sb-btn-ghost ${styles.btn}`}
                          onClick={() =>
                            edit((s) => ({
                              ...s,
                              defects: s.defects.filter((_, j) => j !== i),
                            }))
                          }
                        >
                          Ta bort
                        </button>
                      </div>
                    ))}
                    {view.rabbits.length > 0 && (
                      <div>
                        <button
                          type="button"
                          className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                          onClick={() =>
                            edit((s) => ({
                              ...s,
                              defects: [
                                ...s.defects,
                                {
                                  individual_id: view.rabbits[0].id,
                                  beskrivning: "",
                                },
                              ],
                            }))
                          }
                        >
                          Lägg till defekt
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </MbCard>

            <MbCard title="Meddelande">
              <label className={styles.label}>
                Meddelande till genbanksansvarig (frivilligt)
                <textarea
                  className={styles.field}
                  rows={3}
                  maxLength={2000}
                  value={state.message}
                  onChange={(e) =>
                    edit((s) => ({ ...s, message: e.target.value }))
                  }
                />
              </label>
            </MbCard>

            {!isPaper && endCard}

            {!isPaper &&
              (contactSlot ?? (
                <MemberDetails
                  key={
                    view.member_details?.mode === "main" && syncing
                      ? "syncing"
                      : key
                  }
                  details={view.member_details}
                  fields={fields}
                  onChange={setFields}
                  track={(call) => track(key, call)}
                  herd={herd.herd}
                  year={year}
                  env={env}
                  remaining={remainingDetails}
                />
              ))}

            {(isPaper ? needReason : editor) && (
              <MbCard title="Orsak">
                <label className={styles.label}>
                  {isPaper && !view.report
                    ? "Varför kommer blanketten in efter sista dagen?"
                    : "Varför ändras rapporten?"}
                  <textarea
                    id="reason"
                    className={styles.field}
                    rows={2}
                    maxLength={500}
                    value={state.reason}
                    onChange={(e) =>
                      edit((s) => ({ ...s, reason: e.target.value }))
                    }
                  />
                </label>
              </MbCard>
            )}
          </fieldset>
          <div className={styles.sideSend}>
            {lower}
            {sendButton}
          </div>
        </div>
      )}

      {deleteTarget && (
        <ConfirmDialog
          open
          title="Ta bort kullen?"
          body={`Vill du ta bort kullen född ${fmtDate(deleteTarget.birth_date)} efter ${deleteTarget.mother.name || deleteTarget.mother.number}?`}
          confirmLabel="Ta bort"
          confirmColor="error"
          busy={deletingPending}
          onConfirm={() => void removePendingLitter(deleteTarget.id)}
          onClose={() => setDeleteTarget(null)}
        />
      )}
      {canLitter && (
        <>
          <LitterDialog
            open={
              !!litterOpen &&
              !syncing &&
              !buying &&
              rabbitNumber === null &&
              soldFor === null
            }
            draft={litterDraft}
            pending={typeof litterOpen === "object" ? litterOpen : undefined}
            onAddMissing={
              showMissingRabbit
                ? (draft) => {
                    setLitterDraft(draft);
                    setBuying(true);
                  }
                : undefined
            }
            year={year}
            loadMothers={() => actions.getMothers!(herd.herd, year, env, post)}
            loadFathers={(number?: string) =>
              actions.getFathers!(herd.herd, year, env, post, number)
            }
            reportParent={
              !isPaper && actions.reportMissingParent
                ? (body) =>
                    track(
                      key,
                      actions.reportMissingParent!(
                        herd.herd,
                        year,
                        body,
                        env,
                        post,
                      ),
                    )
                : undefined
            }
            litters={litters}
            add={(body) =>
              track(key, actions.addLitter!(herd.herd, year, body, env, post))
            }
            change={(id, body) =>
              track(
                key,
                actions.changeLitter!(herd.herd, year, id, body, env, post),
              )
            }
            onSaved={(l, pending) => {
              setLitterDraft(undefined);
              setLitters(l);
              if (pending) setPendingLitters(pending);
              refreshView(); // a parent from the optional part joins the list (#541)
            }}
            onClose={() => {
              setLitterOpen(false);
              setLitterDraft(undefined);
            }}
          />
          <ConfirmCountDialog
            litter={syncing ? null : confirming}
            change={(id, body) =>
              track(
                key,
                actions.changeLitter!(herd.herd, year, id, body, env, post),
              )
            }
            onSaved={setLitters}
            // a saved answer closes only its own litter; Avbryt and Back name none
            onClose={(id) =>
              setConfirming((open) =>
                id === undefined || open?.id === id ? null : open,
              )
            }
          />
        </>
      )}

      {rabbitNumber !== null && (
        <AddRabbitDialog
          search={searchPurchaseRabbits}
          herd={herd.herd}
          year={year}
          env={link ? undefined : env}
          initialNumber={rabbitNumber}
          onClose={(registered) => {
            setRabbitNumber(null);
            if (!registered.length) return;
            setRabbitSaved(true);
            wrote(key); // registered in the dialog, already answered
            refreshView(); // the list, with the new rabbits
            // "var är kaninen nu" as the row's choice, for those on the list; a sale opens its dialog, as the row's
            // Såld does for every role (a link's sale is a proposal there)
            for (const [rabbit, where] of registered) {
              if (!rabbit.listed || !where) continue;
              if (where === "sald") onSell(rabbit.id);
              else if (where === "dod") {
                const dod = {
                  ar: null, // the member picks the year (Jonas 2026-12-05)
                  manad: null,
                  dag: null,
                  slaktad: false,
                  anteckning: "",
                };
                onRow(rabbit.id, { val: "dod", dod });
              } else onRow(rabbit.id, { val: "kvar" });
            }
          }}
        />
      )}

      {saleDialogs}
      {kitLitter !== null && actions.sendKit && !syncing && (
        <KitDialog
          herd={herd.herd}
          year={year}
          litter={pendingLitters.find((l) => l.id === kitLitter)}
          colors={colors}
          check={checkCertificate}
          upload={(data, purpose) =>
            uploadPhoto(
              herd.herd,
              year,
              data,
              link ? undefined : env,
              purpose,
            ).then(watch)
          }
          send={(body) =>
            safe(
              track(
                key,
                actions.sendKit!(herd.herd, year, kitLitter, body, env),
              ),
            )
          }
          onSent={(list) => {
            setPendingLitters(list);
            setKitLitter((open) => (open === kitLitter ? null : open));
            refreshView();
          }}
          onClose={() => setKitLitter(null)}
        />
      )}
      <PurchaseDialog
        open={buying}
        canNotify={canNotify}
        onRegister={
          canAddRabbit
            ? (number) => {
                setRabbitSaved(false);
                setBuying(false);
                setRabbitNumber(number);
              }
            : undefined
        }
        year={year}
        genebankId={herd.genebank_id}
        colors={colors}
        check={checkCertificate}
        ownHerd={herd.herd}
        loadHerds={actions.getGenebankHerds}
        send={(body) =>
          track(key, actions.reportPurchase(herd.herd, year, body, env))
        }
        sendPhotos={(body) =>
          actions.sendPurchasePhotos(herd.herd, year, body, env)
        }
        find={(number) =>
          actions.findPurchaseRabbit(herd.herd, year, number, env)
        }
        search={searchPurchaseRabbits}
        request={(body) =>
          track(key, actions.requestPurchase(herd.herd, year, body, env))
        }
        upload={(data, purpose) =>
          uploadPhoto(
            herd.herd,
            year,
            data,
            link ? undefined : env,
            purpose,
          ).then(watch)
        }
        onSent={refreshView}
        onClose={() => setBuying(false)}
      />
    </div>
  );
}

function RabbitLabel({
  number,
  name,
}: {
  number: string;
  name?: string | null;
}) {
  return (
    <>
      <span className={styles.num}>{number}</span>
      {name && (
        <>
          {" "}
          <span className={styles.name}>{name}</span>
        </>
      )}
    </>
  );
}

function LitterCell({
  label,
  children,
  className,
  action,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
}) {
  return (
    <td role="cell" data-label={label} className={className}>
      <span className={styles.srOnly}>{label}: </span>
      <span>{children}</span>
      {action && <> {action}</>}
    </td>
  );
}

function LitterAction({
  litter,
  open,
  canLitter,
  onConfirm,
  onFinish,
  onRemove,
  onKit,
}: {
  litter: Litter | PendingLitter;
  open: boolean;
  canLitter: boolean;
  onConfirm: (litter: Litter) => void;
  onFinish: (litter: PendingLitter) => void;
  onRemove?: (litter: PendingLitter) => void;
  onKit?: (litter: PendingLitter) => void;
}) {
  const button = (label: string, onClick: () => void, ariaLabel?: string) => (
    <button
      type="button"
      className="sb-btn sb-btn-secondary sb-btn-sm"
      aria-label={ariaLabel}
      onClick={onClick}
    >
      {label}
    </button>
  );
  if (!("state" in litter)) {
    // the server writes a count only on a litter with a mother
    return (litter.preliminary ||
      litter.litter_size === null ||
      litter.litter_size6w === null) &&
      litter.mother &&
      canLitter
      ? button("Bekräfta antalet", () => onConfirm(litter))
      : null;
  }
  if (!open) return null;
  const born = `kullen född ${fmtDate(litter.birth_date)}`;
  return (
    <>
      {litter.state === "klar" &&
        canLitter &&
        button("Slutför kullen", () => onFinish(litter), `Slutför ${born}`)}
      {litter.state !== "klar" &&
        onRemove &&
        button("Ta bort", () => onRemove(litter), `Ta bort ${born}`)}
      {onKit &&
        button(
          "Lämna en unges intyg",
          () => onKit(litter),
          `Lämna en unges intyg, ${born}`,
        )}
    </>
  );
}

function LitterRow({
  litter,
  action,
}: {
  litter: Litter | PendingLitter;
  action?: React.ReactNode;
}) {
  const pending = "state" in litter;
  const mother = pending
    ? litter.mother
    : { number: litter.mother, name: litter.mother_name };
  const father = pending
    ? litter.father
    : { number: litter.father, name: litter.father_name };
  const preliminary = pending
    ? litter.litter_size6w == null
    : litter.preliminary;
  return (
    <tr role="row">
      <LitterCell
        label="Kull"
        className={pending ? styles.pendingStatus : undefined}
      >
        <LitterStatus litter={litter} />
      </LitterCell>
      <LitterCell label="Född">{fmtDate(litter.birth_date)}</LitterCell>
      <LitterCell label="Mor">
        {mother.number ?? "–"}
        {mother.name && (
          <span className={styles.parentName}>{mother.name}</span>
        )}
      </LitterCell>
      <LitterCell label="Far">
        {father.number ?? "–"}
        {father.name && (
          <span className={styles.parentName}>{father.name}</span>
        )}
      </LitterCell>
      <LitterCell label="Födda">{litter.litter_size ?? "–"}</LitterCell>
      <LitterCell
        label="Levande vid 6 veckor"
        action={action}
        className={pending ? styles.pendingCount : undefined}
      >
        {litter.litter_size6w ?? (pending ? litter.litter_size : "–")}
        {preliminary && (
          <span className={styles.litterNote}> (preliminärt)</span>
        )}
      </LitterCell>
    </tr>
  );
}

// "3 kullar, 12 födda, 10 levande vid 6 veckor"; preliminary while any 6-week count is a guess. A missing count is
// never added as 0 (#858): the sum says how many litters it covers, and the rest are named as missing.
function litterSummary(list: Litter[], pending: PendingLitter[]): string {
  const kullar = (n: number) => `${n} ${wordForm(n, "kull", "kullar")}`;
  const missing: string[] = [];
  const total = (
    name: string,
    f: (l: Litter) => number | null,
    words: (sum: number) => string,
  ) => {
    const known = list.map(f).filter((n): n is number => n !== null);
    const lack = list.length - known.length;
    if (lack) missing.push(`${name} saknas för ${kullar(lack)}`);
    if (!known.length) return "";
    const sum = known.reduce((a, b) => a + b, 0);
    return `${sum} ${words(sum)}${lack ? ` i ${kullar(known.length)}` : ""}`;
  };
  const born = total(
    "Antalet födda",
    (l) => l.litter_size,
    (n) => (n === 1 ? "född" : "födda"),
  );
  const alive = total(
    "Antalet vid 6 veckor",
    (l) => l.litter_size6w,
    () => "levande vid 6 veckor",
  );
  const prelim = list.some((l) => l.preliminary) ? " (preliminärt)" : "";
  const count = (state: PendingLitter["state"]) =>
    pending.filter((litter) => litter.state === state).length;
  const waiting = count("vantar");
  const ready = count("klar");
  const lapsed = count("inaktuell");
  const counts = [
    [kullar(list.length), born].filter(Boolean).join(", "),
    alive && alive + prelim,
  ];
  const registered = list.length
    ? [
        counts.filter(Boolean).join(missing.length ? ". " : ", "),
        ...missing,
      ].join(". ")
    : "Ingen kull är registrerad än";
  const end = missing.length || pending.length ? "." : "";
  if (!pending.length) return registered + end;
  return [
    registered + end,
    waiting &&
      `${waiting} ${wordForm(waiting, "kull", "kullar")} väntar på köpet.`,
    ready && `${ready} ${wordForm(ready, "kull", "kullar")} kan slutföras.`,
    lapsed &&
      `${lapsed} ${wordForm(lapsed, "kull", "kullar")} saknar ett registrerat köp.`,
  ]
    .filter(Boolean)
    .join(" ");
}
