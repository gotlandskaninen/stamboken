"use client";

import { isOutsideGenebankHerd } from "@/utils/saleRules";

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import { formatDay, formatTime } from "@/lib/inkorg";
import { SexCase } from "../SexCase";
import { useMode } from "@/lib/mode-context";
import type { GenebankHerd } from "@/utils/saleRules";
import {
  changeState,
  confirmMask,
  checkReportPhoto,
  findPaper,
  reinterpretDocument,
  removeCopy,
  takeItem,
  updateDocument,
  undoDocument,
  waitForParent,
  type ActionResult,
} from "../actions";
import {
  crops,
  degrees,
  initialFrame,
  initialRects,
  MAX_RECTS,
  paperFrame,
  type Placed,
  placedAt,
  rotateRect,
  straightenBox,
  straightenFrame,
  toApiRects,
  toMaskFrame,
  toMaskRects,
  turn,
  turnedSize,
  UPPER_TWO_THIRDS,
} from "../image";
import {
  askOf,
  ACTION_LABEL,
  canEditDocuments,
  canSave,
  canSell,
  mayAsk,
  CERT_FORMAT_LABEL,
  DIGITAL_FORMATS,
  hasSellerBox,
  UNMASKED_FORMATS,
  checksPass,
  CLOSED_STATES,
  correctedRabbit,
  docStatusLabel,
  DOC_TYPE_LABEL,
  handoverLabel,
  itemActions,
  handlerSent,
  klarLeft,
  klarSteps,
  manages,
  nextOpenDocument,
  namesSender,
  purchaseStep,
  queueStatus,
  senderText,
  shownAssignment,
  STATE_LABEL,
  waited,
  WARNING_LABEL,
  type InboxDetail,
  type InboxDocument,
  type InboxEvent,
  type ItemAction,
  type ItemState,
  type Person,
  type QueueUser,
  type Rect,
  type RowKey,
  undoneKept,
} from "../lib";
import { fmtDate } from "../../arsrapport/lib";
import { getReceiptRegistration } from "../../min-besattning/actions";
import { AccountRef } from "../AccountRef";
import { AssignItem } from "../QueueControls";
import { focusCaseHeading, QueueUndoStatus, useQueueUndo } from "../QueueUndo";
import HelpTooltip from "@/components/genetics/HelpTooltip";
import { type Reading } from "../../inskick/ny/TranscriptionFields";
import { AskBreeder } from "./AskBreeder";
import { MailThread, waitFacts } from "./MailThread";
import { labelOf } from "./ReconcileTable";
import {
  announce,
  EscalatedSaleCard,
  OutcomeHeading,
  SaleRequestFromItem,
} from "./SaleRequestFromItem";
import { ChooseHerd } from "./ChooseHerd";
import { MoveItem } from "./MoveItem";
import { UndoRegistrationDialog } from "@/components/individual/UndoRegistrationDialog";
import type { CorrectionValues } from "@/components/individual/RegistrationBox";
import {
  openRegistrationCorrection,
  type RegistrationCorrection,
} from "@/components/herd/RegisterRabbitDialog";
import { CertificateForm, WrittenList } from "./CertificateForm";
import { HandbookLink, type Routine } from "../HandbookLink";
import {
  ItemMails,
  MailFacts,
  SenderUnconfirmed,
  ForwardedBy,
  RelatedCase,
  SkippedFiles,
} from "./MailFacts";
import { OtherCases } from "./OtherCases";
import { RabbitCards } from "./RabbitCards";
import { seenPaper, TellItWasRight, type WriteLetter } from "./PaperLetters";
import { PaperWaits } from "./PaperWaits";
import { ReportPhotoCheck } from "./ReportPhotoCheck";
import { PhotoViewer } from "./PhotoViewer";
import { AskedToLook } from "../AskedToLook";
import { JustOpened } from "../JustOpened";
import { WriteNote } from "../WriteNote";
import { MoveAnswer } from "../MoveAnswer";
import { OneMoreRabbit, SalePanel } from "./SalePanel";
import { readsMatrikel } from "@/components/individual/BuyerFields";
import styles from "../inkorg.module.css";

const QUESTION_TO: Record<string, string> = {
  avsandaren: "Fråga till avsändaren",
  genbanksansvarig: "Fråga till genbanksansvarig",
};

const EVENT_LABEL: Record<string, string> = {
  inkommen: "Inkommet",
  oppnad: "Öppnat",
  tagen: "Taget", // an event: the item was taken; its state is "Pågår"
  overtagen: "Övertaget",
  tilldelad: "Tilldelat",
  slappt: "Lades tillbaka",
  angrad: "Ändringen ångrad",
  lage: "Nytt läge",
  kanin_rattad: "Registreringen rättad",
  registrering_angrad: "Registreringen ångrad",
  dokument: "Dokument ändrat",
  sparad: "Sparat",
  kopia: "Kopian gjord",
  original_visat: "Originalet visat",
  foralder_inlagd: "Förälder inlagd",
  fraga: "Fråga till uppfödaren",
  svar: "Svar inkommet",
  tolka_igen: "Tolkas igen",
  kontrollerad: "Kontrollerat",
  kon_godkand: "Kön godkänt",
  kon_avslagen: "Kön inte godkänt",
  besattning: "Besättning vald",
  flyttad: "Flyttat",
  svar_flyttat: "Svaret flyttat", // #412
  flytt_angrad: "Flytten av svaret ångrad",
  forsaljning: "Försäljningsbegäran skickad",
  forsaljning_slut: "Försäljningsbegäran avslutad",
  saljaren_svarade: "Säljaren svarade", // #542: a no, or a later event, sends it here
  paminnelse: "Påminnelse", // "Påminn mig" (#743)
  anteckning: "Anteckning skriven", // its text shows in the thread above (#403)
};

/** #602: the confirmation names every bought rabbit whose sale is left out. */
function withoutSaleText(
  rabbits: { number: string; herd: string }[],
  herd: string | null | undefined,
): string {
  const where = rabbits.map((r) => `${r.number} i ${r.herd}`).join(" och ");
  return rabbits.length === 1
    ? `${rabbits[0].number} står kvar i ${rabbits[0].herd}. Ärendet blir klart utan att försäljningen till ${herd} registreras.`
    : `${where} står kvar där. Ärendet blir klart utan att försäljningarna till ${herd} registreras.`;
}

function eventText(e: InboxEvent): string {
  const d = (e.detail ?? {}) as Record<string, string>;
  // #617: the handler let the registry stand for these rows of the table
  // #763: and on some said the paper is wrong: which, and what it says there
  const wrong = (e.detail?.paper_wrong ?? {}) as Record<string, string>;
  const stands = (
    Array.isArray(d.registry_kept) ? (d.registry_kept as string[]) : []
  ).filter((k) => !(k in wrong));
  const said = Object.entries(wrong).map(
    ([k, v]) =>
      `${labelOf(k as RowKey).toLowerCase()} (där står ${k === "sex" ? (v === "female" ? "hona" : "hane") : v})`,
  );
  const kept =
    (stands.length
      ? `. Stamboken gäller för ${stands.map((k) => labelOf(k as RowKey).toLowerCase()).join(" och ")}`
      : "") + (said.length ? `. Intyget är fel: ${said.join(", ")}` : "");
  // #729: what the certificate's save wrote beside the certificate, the name (#701) apart
  const texts = Array.isArray(d.texts_written)
    ? `. Skrivet på kaninen från intyget: ${(d.texts_written as string[]).map((k) => labelOf(k as RowKey).toLowerCase()).join(", ")}`
    : "";
  const died =
    typeof d.marked_dead === "number"
      ? `. ${d.marked_dead === 1 ? "1 unge i kullistan markerades som död" : `${d.marked_dead} ungar i kullistan markerades som döda`}${d.breeder_unreached ? `. Inget mejl till ${d.breeder_unreached}: e-postadress saknas i matrikeln` : ""}`
      : "";
  const renamed = d.name_to ? `. Namnet ändrades till ${d.name_to}` : "";
  const label = EVENT_LABEL[e.kind] ?? e.kind;
  if (e.kind === "lage")
    return `${label}: ${STATE_LABEL[d.from as ItemState] ?? d.from} → ${STATE_LABEL[d.to as ItemState] ?? d.to}${d.without_sale ? `, utan försäljning av ${[d.without_sale].flat().join(" och ")}` : ""}${d.note || d.varfor ? ` (${d.note || d.varfor})` : ""}`;
  if (e.kind === "sparad")
    // attested (#463): the breeder ticked in the registration dialog that the data matches the paper; from the
    // rabbit's page (#532, "pappersintyg") the member ticked that the registry's rows match it
    return `${label}: ${d.individual}${d.action === "overlatelse" ? `, såld till ${d.herd}` : ""}${!d.attested ? "" : d.action === "pappersintyg" ? ". Medlemmen intygade att raderna i Stamboken stämmer med intyget" : ". Den som registrerade kaninen intygade att uppgifterna stämmer med intyget"}${kept}${renamed}${texts}${died}${d.original_gone ? ". Originalet är borta, så en rättad kopia gäller" : ""}`;
  if (e.kind === "paminnelse")
    return d.on ? `${label}: ${formatDay(d.on)}` : "Påminnelsen borttagen";
  if (e.kind === "foralder_inlagd") return `${label}: ${d.individual}`;
  if (e.kind === "besattning") return `${label}: ${d.herd}`;
  if (e.kind === "flyttad")
    return d.letter // by the rabbit's number on the certificates, when it came (#506)
      ? `${label} till ${d.to}, eftersom kaninens nummer på intyget börjar med ${d.letter}`
      : `${label}${d.from ? ` från ${d.from}` : ""} till ${d.to}`;
  if (e.kind === "svar_flyttat") return `${label} till ärende ${d.to_item}`;
  if (e.kind === "flytt_angrad") return `${label} (ärende ${d.other_item})`;
  if (e.kind === "svar" && d.moved_from)
    return `${label}, flyttat från ärende ${d.moved_from}`;
  if (e.kind === "forsaljning")
    return d.direct // registered at once (#450, #734): nothing was sent
      ? `Försäljning registrerad direkt från ${d.seller}: ${d.number}${d.signed ? ". Handläggaren angav att säljaren har undertecknat försäljningen på intyget" : ""}${kept}`
      : `${label} till ${d.seller}: ${d.number}${kept}`;
  if (e.kind === "forsaljning_slut")
    return d.direct && d.note // registered at once: no request was sent to end (Jonas 2026-12-08)
      ? d.note
      : `${label}${d.note ? `: ${d.note}` : ""}`; // a purged item's history has no note
  if (e.kind === "saljaren_svarade")
    return d.why === "avvisad"
      ? "Säljaren avvisade begäran"
      : "Säljaren kunde inte godkänna: kaninen har en händelse på säljdatumet eller senare";
  if (e.kind === "fraga")
    return `${d.paper_letter ? "Brev till den som har kaninen" : (QUESTION_TO[d.to as string] ?? label)}${d.text ? `: ${d.text}` : ""}`;
  if (e.kind === "kontrollerad")
    return `${label}: ${d.outcome === "rattat" ? "Rättat" : "Stämmer"}`;
  // The personal link has no account: the history names it instead (a purchase notice).
  if (e.kind === "inkommen" && d.forwarded) return `${label}, vidarebefordrat`;
  if (e.kind === "inkommen" && d.via) return `${label} via ${d.via}`;
  return label;
}

// A purchase notice (4a Task 5) in the main column: the rabbit, both herds and the date, and the way to register
// the sale, filled in on the rabbit's page (?salj=1&till&datum), or to approve the seller's pending one.
function PurchaseCard({
  item,
  data,
  mayAct,
}: {
  /** A helper neither approves a proposed sale nor writes to a rabbit through a notice. */
  mayAct: boolean;
  item: InboxDetail;
  data: Extract<InboxDetail["ref_data"], { from_herd: string }>;
}) {
  const step = purchaseStep(item, data, useMode());
  return (
    <div className={styles.purchase}>
      <h2 className={styles.cardTitle}>Anmält köp</h2>
      <dl className={styles.purchaseFacts}>
        <dt>Kanin</dt>
        <dd className={styles.number}>{item.rabbit_number ?? data.number}</dd>
        <dt>Säljare</dt>
        <dd>{data.from_herd}</dd>
        <dt>Köpare</dt>
        <dd>{item.herd ?? "–"}</dd>
        <dt>Datum</dt>
        <dd>{fmtDate(data.date)}</dd>
      </dl>
      {!item.rabbit_number ? (
        <p>Kaninen finns inte längre i Stamboken.</p>
      ) : !mayAct || !step ? (
        <p>Genbanksansvarig registrerar eller godkänner försäljningen.</p>
      ) : step.pending ? (
        <p>
          Säljarens försäljning väntar. Godkänn den i årsrapportens statusvy.{" "}
          <Link href={step.href}>Öppna statusvyn</Link>
        </p>
      ) : (
        <Link className="sb-btn" href={step.href}>
          Registrera försäljningen
        </Link>
      )}
    </div>
  );
}

// What the asking actions ask for before they change the state.
const ASK: Partial<Record<ItemAction, string>> = {
  hos_genbanksansvarig: "",
  vantar_foralder: "Förälderns individnummer (två med komma emellan)",
  ofullstandig: "Vad saknas?",
  dubblett: "Dubblett av ärende nummer",
  skrap: "",
  klar_utan_forsaljning: "",
};

// #402: these also ask "Varför?", which may be left empty.
const WHY: ItemAction[] = ["hos_genbanksansvarig", "dubblett", "skrap"];

// What each action does, as the association worded it; the tooltip beside its button says it before it is pressed.
export const ACTION_TIP: Partial<Record<ItemAction, string>> = {
  hos_genbanksansvarig:
    "Ärendet går till genbanksansvarig, som får en notis. Du är inte handläggare längre.",
  vantar_foralder:
    "Ärendet väntar tills modern eller fadern du angett på dokumentet är registrerad. Inget mejl går ut.",
  ofullstandig:
    "Avsändaren får ett mejl med det du skriver om vad som saknas. Ärendet väntar på svaret.",
  dubblett:
    "Ärendet stängs som en kopia av ett annat ärende som du anger. Inget sparas, och avsändaren får inget mejl.",
  skrap:
    "Ärendet stängs utan att något sparas, till exempel reklam eller ett tomt mejl. Avsändaren får inget mejl.",
  oppna:
    "Ärendet öppnas igen och blir ditt. Historiken visar att det öppnades.",
};
// Without an address to mail (an unconfirmed mail's sender, an account without one) nothing goes out (Codex 2026-12-20).
const NO_MAIL_TIP =
  "Ärendet väntar på att avsändaren skickar det som saknas. Inget mejl går ut: avsändaren kan inte nås med mejl.";
// The state actions go under "Fler åtgärder"; take, Klar and Öppna igen stay in view.
const MORE_ACTIONS: ItemAction[] = [
  "hos_genbanksansvarig",
  "vantar_foralder",
  "ofullstandig",
  "dubblett",
  "skrap",
];

/** After "Ta bort kopian": what the rabbit's page shows now. An older copy may be as wrong as the one removed. */
function CopyRemoved({
  rabbit,
  shown,
  itemId,
  onShow,
}: {
  rabbit: string | null | undefined;
  shown: { item_id: number; document_id: number } | null | undefined;
  itemId: number;
  onShow: (documentId: number) => void;
}) {
  return (
    <>
      Kopian är borttagen från {rabbit}.
      {shown === null && " Ingen kopia visas nu på kaninens sida."}
      {shown && (
        <>
          {" Kaninens sida visar nu en äldre kopia. "}
          {shown.item_id === itemId ? (
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              onClick={() => onShow(shown.document_id)}
            >
              Visa dokumentet med den kopian
            </button>
          ) : (
            <Link
              prefetch={false}
              href={`/stamboken/inkorg/${shown.item_id}`}
              target="_blank"
              rel="noopener"
            >
              Öppna ärende {shown.item_id}
            </Link>
          )}
        </>
      )}
    </>
  );
}

export function WorkView({
  item,
  user,
  colors,
  colorsByLetter,
  herds,
  people,
  noRole = false,
  reportYears = [],
}: {
  noRole?: boolean;
  /** The years of the form entry link; none leaves it out. */
  reportYears?: number[];
  item: Omit<InboxDetail, "documents"> & {
    documents: (InboxDocument & {
      registration?: {
        individual_id: number;
        values: CorrectionValues;
        can_correct?: boolean;
      };
    })[];
  };
  user: QueueUser;
  colors: string[];
  /** An item without a genebank: each genebank's colours by its letter (CertificateForm). */
  colorsByLetter?: Record<string, string[]> | null;
  herds: GenebankHerd[];
  people: Person[];
}) {
  const { t, i18n } = useTranslation();
  const mode = useMode();
  const { offerUndo } = useQueueUndo();
  useEffect(() => {
    if (document.activeElement === document.body) focusCaseHeading();
  }, [item.id]);
  // As RegisterRabbitDialog: demo reads from /api-test when it is configured.
  const apiBase =
    mode === "demo" && process.env.NEXT_PUBLIC_API_TEST_URL
      ? process.env.NEXT_PUBLIC_API_TEST_URL
      : "/api";
  const docs = item.documents;
  const [selectedId, setSelectedId] = useState<number | null>(
    () => nextOpenDocument(docs, null) ?? docs[0]?.id ?? null,
  );
  const doc = docs.find((d) => d.id === selectedId) ?? null;
  // No role in the item's genebank: read only (the server refuses the rest anyway).
  const editable = !noRole && canEditDocuments(item, user);
  const saving = !noRole && canSave(item, user);
  const asks = !noRole && mayAsk(item, user);
  const wait = waitFacts(item, { t, lang: i18n.language });
  const backRef = useRef<HTMLButtonElement>(null);
  const frameFor = (form: typeof cropFor) => (on: boolean) => {
    if (on) {
      setCropFor(form);
      setCrop({ x: 0.2, y: 0.2, w: 0.6, h: 0.3 });
    } else if (cropFor === form) setCrop(null); // the other form's frame is not this one's to take off
  };
  const selling = !noRole && canSell(item, user);
  // Köpt kanin: also while the item waits for its requests, for the next certificate (#450).
  const requesting = saving || (editable && !!item.waits_for_sales);
  const allActions = noRole ? [] : itemActions(item, user);
  // #602: "Stäng utan försäljning" was the handler's decision: the closed item does not ask for the sale again
  // #602: "Stäng utan försäljning" was the handler's decision for the rabbits it named, and no other (Codex
  // 2026-12-18): the closed item asks for those no more; an old event names one rabbit as a string
  const excused =
    item.state === "klar"
      ? [
          item.events.filter((e) => e.kind === "lage").at(-1)?.detail
            ?.without_sale ?? [],
        ].flat()
      : [];
  const missing = (item.sale_missing?.rabbits ?? []).find(
    (r) => !excused.includes(r.number),
  );
  // asked and not answered: nothing for the handler to register
  const missingRequest = docs.find((d) => d.id === missing?.document)
    ?.held_elsewhere?.waiting;
  const rabbits = [
    ...new Set(
      item.documents.flatMap((d) => {
        const rabbit = d.individual ?? d.sold_individual;
        return rabbit ? [rabbit] : [];
      }),
    ),
  ];
  const actions = allActions.filter((a) => a !== "tilldela");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<React.ReactNode>(null);
  const [asking, setAsking] = useState<ItemAction | null>(null);
  // Read before anything is saved, so the messages are open: an answer moved in, which can be moved back only until then
  // (#412), and the letter that asked for a new paper (#832). Folded by the reader they open again when there is more.
  const mustRead = [
    ...item.events
      .filter((e) => e.detail?.moved_from !== undefined)
      .map((e) => `event ${e.id}`),
    ...docs.flatMap((d) => (d.new_paper_asked ? [d.new_paper_asked] : [])),
  ].join();
  const [messages, setMessages] = useState({ mustRead: "", open: false });
  const messagesOpen =
    messages.mustRead === mustRead ? messages.open : mustRead !== "";
  const [factsChosen, setFactsOpen] = useState(false);
  // once something is saved the server refuses to choose the herd
  const choosesHerd = !item.herd && !!item.herd_choices?.length;
  const holdsFacts = choosesHerd || asking !== null; // nor is a begun reason folded away
  const factsOpen = factsChosen || holdsFacts;
  const [answer, setAnswer] = useState("");
  const [why, setWhy] = useState("");

  const registration =
    !noRole &&
    item.assigned_to?.id === user.id &&
    (doc?.status === "klar" || doc?.status === "sparad") &&
    doc.doc_type === "intyg"
      ? doc.registration
      : undefined;
  const [correction, setCorrection] = useState<{
    docId: number;
    form: RegistrationCorrection;
  } | null>(null);
  const [undoing, setUndoing] = useState<
    NonNullable<typeof registration> & {
      docId: number;
      needsReason: boolean;
      kitsBack?: number;
    }
  >();
  // a late status must not ask about a rabbit the document has left
  const undoCurrent =
    undoing?.docId === doc?.id &&
    undoing?.individual_id === registration?.individual_id;
  const openUndo = () => {
    if (!registration || !doc) return;
    start(async () => {
      setError(null);
      try {
        const status = await getReceiptRegistration(
          registration.individual_id,
          mode,
        );
        setUndoing({
          ...registration,
          docId: doc.id,
          needsReason: status.needs_reason,
          kitsBack: status.kits_back,
        });
      } catch {
        setError(t("individual.registration.loadFailed"));
      }
    });
  };
  const openCorrection = () => {
    if (!registration || !doc) return;
    const { individual_id, values } = registration;
    start(async () => {
      setError(null);
      try {
        const status = await getReceiptRegistration(individual_id, mode);
        setCorrection({
          docId: doc.id,
          form: await openRegistrationCorrection(
            individual_id,
            values,
            status.needs_reason,
            mode,
          ),
        });
      } catch {
        setError(t("individual.registration.loadFailed"));
      }
    });
  };
  // #870: the certificate that was saved as wrong is compared again, once Stamboken is corrected
  // which one, as the save that it waits since: after another save the card is looked at first
  const [comparing, setComparing] = useState<string | null>(null);
  /** The document whose Spara was refused; the refresh may show that it waits instead. */
  const [refusedSave, setRefusedSave] = useState<number | null>(null);
  const [formRoutine, setFormRoutine] = useState<Routine | null>(null);
  const waitsSince = doc?.paper_waits && `${doc.id}-${doc.paper_waits.event}`;
  // The photo and masking state of the selected document, reset when it or its step changes.
  // "Gör om maskningen": the editor on a finished document that has a copy.
  const [redo, setRedo] = useState(false);
  const masking =
    doc?.doc_type === "intyg" &&
    !doc.paper_waits &&
    (doc.status === "sparad" || (redo && doc.status === "klar"));
  // The handler of an open item, and a manager or admin at any time once a copy exists.
  // The rabbit's genebank decides a copy's redo, as the API does, whatever the item's genebank.
  // "Ta bort kopian" (DELETE …/kopia) too, asked on the page first: never a helper.
  const mayRemoveCopy =
    !!doc?.has_copy &&
    (doc.individual_genebank_id != null
      ? manages(user, doc.individual_genebank_id)
      : !noRole && manages(user, item.genebank_id));
  const mayMask = editable || mayRemoveCopy;
  // #859: the rabbit's page shows another document's copy, also after this one is redone.
  const other = doc?.shown_copy;
  const replaces =
    redo && !other && " Kopian på kaninen ersätts när du bekräftar.";
  const shownElsewhere = other && (
    <p className={styles.note}>
      {other.replaced_on_confirm
        ? `${doc.individual} visar nu en annan kopia på kaninens sida. Bekräftar du maskningen visas den här i stället.`
        : `${doc.individual} har en nyare kopia, och det är den som visas på kaninens sida, också när den här görs om.`}{" "}
      {other.item_id === item.id ? (
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          onClick={() => setSelectedId(other.document_id)}
        >
          Visa dokumentet med den kopian
        </button>
      ) : (
        <Link
          prefetch={false}
          href={`/stamboken/inkorg/${other.item_id}`}
          target="_blank"
          rel="noopener"
        >
          Öppna ärende {other.item_id}
        </Link>
      )}
    </p>
  );
  const [noPersonalData, setNoPersonalData] = useState(false);
  const [removing, setRemoving] = useState(false);
  // "Stämmer med registret": the handler's own tick, every time; the reading only proposes it.
  const [matchedCorrection, setMatchedCorrection] = useState<number | null>();
  const shownCorrection = doc?.seen_correction ?? null;
  const matches = !doc?.paper_wrong && matchedCorrection === shownCorrection;
  // Nothing saved from it yet: its type can change and it can be dismissed.
  const fresh = doc?.status === "ny" || doc?.status === "vantar_foralder";
  // A purchase notice's photo is looked at and dismissed only: never read, so no type, format or Tolka igen.
  const purchase = item.ref_type === "kopanmalan";
  const saleProposal = item.ref_type === "sale_proposal";
  const sexChange = item.ref_type === "kon" ? item.sex_change : null;
  const escalatedSale =
    item.ref_type === "forsaljningsbegaran" ? item.sale_request : null;
  const purchaseData =
    item.ref_data && "from_herd" in item.ref_data ? item.ref_data : null;
  const herdLink = herds.find((h) => h.herd === item.herd)?.herd;
  const purchaseUpload = item.kind === "upload" ? purchaseData : null;
  // #911: where the certificate and Stamboken differ from what the sender wrote
  const stored = item.purchase_holder;
  const certificateSale = purchaseUpload
    ? doc?.proposal?.sale // the certificate on the screen
    : undefined;
  const otherBuyer =
    certificateSale?.buyer_herd?.herd !== item.herd
      ? certificateSale?.buyer_herd?.herd
      : undefined;
  const otherDate =
    certificateSale?.date !== purchaseUpload?.date
      ? certificateSale?.date
      : undefined;
  const otherHolder =
    stored &&
    stored.herd !== item.herd &&
    stored.herd !== purchaseUpload?.from_herd
      ? stored
      : undefined;
  // the paper shows the sale before this one: its buyer and date are Stamboken's holder's
  const earlierSale =
    !!stored &&
    stored.herd !== item.herd &&
    !!stored.since &&
    certificateSale?.buyer_herd?.herd === stored.herd &&
    certificateSale?.date === stored.since;
  const kit =
    item.ref_data && "vantande_unge" in item.ref_data
      ? item.ref_data.vantande_unge
      : null;
  // Also reset when the handler changes: a turn made before the item was taken
  // was never saved, and the masking must start from the stored rotation.
  const step = `${doc?.id}:${doc?.individual_id}:${doc?.status}:${item.assigned_to?.id ?? ""}`;
  const [shownStep, setShownStep] = useState(step);
  const [rotation, setRotation] = useState(doc?.rotation ?? 0);
  const [row, setRow] = useState<RowKey | null>(null); // the form's row being worked on
  // The masking's black boxes and the frame the copy is cropped to, each as it was drawn: where they are on the photo
  // at the turn and angle it has now is counted when they are shown and sent (#854).
  const [drawnRects, setDrawnRects] = useState<Placed[]>(() =>
    doc ? initialRects(doc) : [],
  );
  const [drawnFrame, setDrawnFrame] = useState<Placed | null>(() =>
    doc ? initialFrame(doc) : null,
  );
  // The stored masking they started from: the API replaces no other (another tab may have saved one since)
  const [seenMask, setSeenMask] = useState(doc?.mask_version);
  const [selectedRect, setSelectedRect] = useState<number | null>(null);
  // "Skicka med en del av fotot": the frame on the photo, in the view's rotation.
  const [crop, setCrop] = useState<Rect | null>(null);
  // Which question the frame on the photo goes with: two forms may be open, and only one of them asked for it.
  const [cropFor, setCropFor] = useState<"messages" | "differs">("messages");
  // "Räta upp": unsaved until the handler saves it, and carried into the masking step, which stores it.
  // Reset when the document or the handler changes, as the rotation is.
  const [straighten, setStraighten] = useState(doc?.straighten ?? 0);
  const [angleNote, setAngleNote] = useState<string | null>(null);
  const angleKey = `${doc?.id}:${item.assigned_to?.id ?? ""}`;
  const [shownAngleKey, setShownAngleKey] = useState(angleKey);
  const newAngle = angleKey !== shownAngleKey;
  if (newAngle) {
    setShownAngleKey(angleKey);
    setStraighten(doc?.straighten ?? 0);
    setAngleNote(null);
  }
  const unsavedAngle = !!doc && straighten !== doc.straighten;
  // "Kontrollera igen": the document whose check the handler is redoing from the masking step
  const [recheck, setRecheck] = useState<number | null>(null);
  // The document whose original the viewer has drawn, and its size: the masking is confirmed only on a photo the
  // handler sees, and straightened only then
  const [drawn, setDrawn] = useState<{
    id: number;
    width: number;
    height: number;
  } | null>(null);
  // A registered report photo is compared with its rabbit first; once checked it is masked like any certificate.
  const toCompare =
    doc?.doc_type === "intyg" && (doc.checked == null || recheck === doc.id)
      ? item.registered
      : null;
  const maskStep = masking && !toCompare;
  // Saving puts the shorter masking where the form was, and the browser stays at its foot: go to its top.
  const registrationRef = useRef<HTMLElement>(null);
  const stepBefore = useRef({ doc: doc?.id, maskStep });
  useEffect(() => {
    const before = stepBefore.current;
    stepBefore.current = { doc: doc?.id, maskStep };
    const section = registrationRef.current;
    if (!maskStep || before.maskStep || before.doc !== doc?.id || !section)
      return;
    if (section.getBoundingClientRect().top < 0) section.scrollIntoView();
  }, [doc?.id, maskStep]);
  // undone since: the rabbit lacks its sale again
  const sold = doc?.sale_ended === "godkand" &&
    !item.sale_missing?.rabbits.some((r) => r.document === doc.id) && (
      <p>
        <strong>Försäljningen är registrerad.</strong>
      </p>
    );
  // #931: the breeder is to hear which kits the save marked as dead, and has no address
  const savedLast = item.events.findLast(
    (e) => e.kind === "sparad" && e.detail?.document === doc?.id,
  );
  const unreached = typeof savedLast?.detail?.breeder_unreached === "string" &&
    doc?.individual && (
      <p className={styles.note} role="status">
        {t("markDead.noMail", {
          count: Number(savedLast.detail.marked_dead),
          herd: savedLast.detail.breeder_unreached,
        })}
      </p>
    );
  const saleOnPaper = doc?.status === "sparad" &&
    doc.sale_ended !== "godkand" && (
      <details className={styles.history}>
        <summary>Visar intyget en försäljning?</summary>
        <SalePanel
          key={doc.id}
          itemId={item.id}
          doc={doc}
          herds={herds}
          canSave={selling}
          onDone={() => undefined}
          addressRequired={!manages(user, null)}
        />
      </details>
    );
  const soldPaper = !!doc?.paper_waits?.sold;
  const writeLetter: WriteLetter | undefined =
    asks && doc
      ? (text, herd, onDone, letter) => {
          // the names of the breeder and the buyer may be on the photo, and neither letter goes to both (#879)
          const mayAttach = !letter && !soldPaper;
          return (
            <AskBreeder
              itemId={item.id}
              replyTo={item.reply_to ?? null}
              breederHerd={herd}
              managers={mayAttach && item.can_ask_managers === true}
              documentId={mayAttach && !unsavedAngle ? doc.id : null}
              crop={
                mayAttach && crop && cropFor === "differs"
                  ? toApiRects([
                      rotateRect(crop, (doc.rotation - rotation) / 90),
                    ])[0]
                  : null
              }
              turn={{ rotation: doc.rotation, straighten }}
              onFrame={frameFor("differs")}
              draft={text}
              about="tell"
              // a refusal is said in the letter when nothing else here follows who has the rabbit
              held={
                mayAttach && doc.individual_id != null
                  ? { rabbit: doc.individual_id, onRefused: setError }
                  : null
              }
              newPaperFor={doc.id}
              paperLetter={letter}
              seenPaper={seenPaper(doc.paper_waits)}
              onClose={onDone}
            />
          );
        }
      : undefined;
  // #879: saved as right after all, before the one told to wait with it has heard
  const rightAfterAll = doc?.individual &&
    !doc.paper_wrong &&
    !doc.paper_waits &&
    writeLetter && <TellItWasRight item={item} doc={doc} write={writeLetter} />;
  // The format the masking card names: the stored one until the card changes it, then sent with the copy
  const [formatChoice, setFormatChoice] = useState<string | null | undefined>(
    undefined,
  );
  // A format stored meanwhile (the details' select, "Kontrollera igen") replaces the card's choice
  const [shownFormat, setShownFormat] = useState(doc?.cert_format);
  if (doc?.cert_format !== shownFormat) {
    setShownFormat(doc?.cert_format);
    setFormatChoice(undefined);
  }
  const format =
    formatChoice === undefined ? (doc?.cert_format ?? null) : formatChoice;
  const boughtCard = doc?.doc_type === "intyg" &&
    !purchase &&
    doc.held_elsewhere &&
    (doc.status === "sparad" || doc.status === "klar") && (
      <SaleRequestFromItem
        key={JSON.stringify([doc.id, item.herd, doc.held_elsewhere])}
        itemId={item.id}
        documentId={doc.id}
        held={doc.held_elsewhere}
        read={doc.individual ?? ""}
        buyer={item.herd ?? null}
        canAsk={requesting}
        canRetract={editable}
        signable={hasSellerBox(doc.cert_format) && hasSellerBox(format)}
        search={false}
      />
    );
  // A new certificate is copied whole: no frame, and a black box only for what is not the certificate
  const unmasked = UNMASKED_FORMATS.includes(format ?? "");
  // A digital certificate's photo is never a copy (the API refuses it): it is dismissed
  const digital = DIGITAL_FORMATS.includes(format ?? "");
  const turned = { rotation, straighten };
  const photo = drawn && drawn.id === doc?.id ? drawn : null;
  // #834: where the row's field is, counted by the API for the saved turn and angle only; the frame for a letter is
  // drawn without another beside it
  const corners =
    row &&
    doc &&
    !crop &&
    rotation === doc.rotation &&
    straighten === doc.straighten
      ? doc.field_frames?.[row === "color_note" ? "color" : row] // one field on the paper
      : undefined;
  /** Drawn, moved or resized on the photo as it is turned now. */
  const place = (rect: Rect): Placed => ({ rect, ...turned });
  const boxes = drawnRects.flatMap((p, at) => {
    const rect = placedAt(p, photo, turned, straightenBox);
    return rect ? [{ at, rect }] : []; // none: it is beside the photo at this angle, and hides nothing
  });
  const rects = boxes.map((b) => b.rect);
  const mayFrame = !unmasked && !digital;
  /** The photo's size as it is turned now: what is sent of the masking is counted on it. */
  const size =
    photo && turnedSize(photo.width, photo.height, rotation + straighten);
  const framed =
    mayFrame && drawnFrame
      ? placedAt(drawnFrame, photo, turned, straightenFrame)
      : null;
  const sentFrame = framed && size && toMaskFrame(framed, size);
  const frame = size ? sentFrame && framed : framed;
  // No frame at this angle leaves out all that the drawn one did: nothing is confirmed until another is drawn
  const frameLost = mayFrame && !!drawnFrame && !!photo && !frame;
  const frameWaits = frameLost || (!!frame && !!drawnFrame?.undrawn);
  // Is something hidden? A frame round the whole photo hides nothing, also when an angle has moved its sides in.
  const covers =
    rects.length > 0 ||
    (crops(sentFrame) && crops(drawnFrame && drawnFrame.rect));
  const shift = frame ? 1 : 0;
  const shownBox = boxes.findIndex((b) => b.at === selectedRect);
  // What is where it was counted to be, not where it was drawn
  const off = (p: Placed | null) => p?.straighten !== straighten;
  const boxesMoved = boxes.some(({ at }) => off(drawnRects[at]));
  const moved =
    frame && off(drawnFrame)
      ? boxesMoved
        ? "Ramen och rutorna"
        : "Ramen"
      : boxesMoved && "Rutorna";
  // What a "Hitta pappret" answer is for, and what is shown now (after the render that showed it).
  // A frame or box added, moved, resized or removed meanwhile is the handler's: the answer is dropped too.
  const paperFor = `${doc?.id}:${maskStep}:${rotation}:${straighten}:${JSON.stringify([drawnFrame, drawnRects])}`;
  const shownPaperFor = useRef(paperFor);
  useEffect(() => {
    shownPaperFor.current = paperFor;
  });
  if (step !== shownStep) {
    setShownStep(step);
    setCorrection(null);
    setComparing(null);
    setUndoing(undefined);
    setRotation(doc?.rotation ?? 0);
    setDrawnRects(doc ? initialRects(doc) : []);
    setDrawnFrame(
      doc ? initialFrame(doc, newAngle ? undefined : straighten) : null,
    );
    setSeenMask(doc?.mask_version);
    setSelectedRect(null);
    setCrop(null);
    setRedo(false);
    setNoPersonalData(false);
    setMatchedCorrection(undefined);
    setFormatChoice(undefined);
    setRemoving(false);
    setAngleNote(null);
  }

  const run = <T,>(
    action: () => Promise<ActionResult<T>>,
    then?: (data: T) => void,
    undo?: () => void,
  ) =>
    start(async () => {
      setError(null);
      setNotice(null);
      const res = await action();
      if (res.ok) return then?.(res.data);
      setError(res.problem.detail);
      undo?.();
    });

  /** On to the next document that needs work (the same one while a certificate waits for its masking). */
  const advance = (updated: InboxDocument, skip = false) => {
    const merged = docs.map((d) => (d.id === updated.id ? updated : d));
    const next = nextOpenDocument(merged, updated.id, skip);
    if (next === null)
      setNotice(
        skip ? "Inga fler dokument att lägga in." : "Alla dokument är klara.",
      );
    else setSelectedId(next);
  };

  const turnView = (quarterTurns: number) => {
    setRotation((r) => turn(r, quarterTurns));
    setCrop((c) => c && rotateRect(c, quarterTurns));
  };

  // A part framed for the question is of the photo at the old angle: it goes.
  const straightenView = (value: number) => {
    setStraighten(value);
    setCrop(null);
    setAngleNote(null);
  };

  const saveAngle = () => {
    if (!doc) return;
    run(
      () => updateDocument(item.id, doc.id, { straighten }, mode),
      ({ document }) => {
        setSeenMask(document.mask_version);
        setAngleNote(
          doc.doc_type === "intyg" &&
            // once read, the notice by the photo says it (#726)
            doc.interpretation_status !== "av" &&
            doc.interpretation_status !== "klar" &&
            !purchase
            ? "Vinkeln är sparad. Klicka Tolka igen om fotot ska läsas om med den."
            : "Vinkeln är sparad.",
        );
      },
    );
  };

  // "Hitta pappret": the angle, and in the masking step also the paper at it: the frame goes round its upper two
  // thirds. An answer that comes after another document, step, turn, angle, frame or box is shown is dropped.
  const findPaperOnPhoto = () => {
    if (!doc) return;
    const asked = paperFor;
    const stale = () => shownPaperFor.current !== asked;
    // The paper is in the turn the view shows: the API refuses any other.
    if (maskStep)
      return run(
        async () => {
          const found = await findPaper(item.id, doc.id, rotation, mode);
          // no clear tilt: the angle the handler has stays, and the paper is looked for at it
          return found.ok && !found.data.angle && straighten
            ? findPaper(item.id, doc.id, rotation, mode, straighten)
            : found;
        },
        ({ angle, paper, paper_tight }) => {
          if (stale()) return;
          straightenView(angle);
          if (unmasked) return setAngleNote(`Vinkeln är ${degrees(angle)}.`);
          if (paper && paper_tight) {
            setDrawnFrame({
              rect: paperFrame(paper, paper_tight),
              rotation,
              straighten: angle,
            });
            setAngleNote(
              "Ramen ligger runt pappret utom dess nedre tredjedel.",
            );
          } else if (angle === straighten)
            setAngleNote(
              frame
                ? "Pappret hittades inte, så ramen är kvar."
                : "Pappret hittades inte.",
            );
        },
      );
    run(
      () => findPaper(item.id, doc.id, rotation, mode),
      ({ angle }) => {
        if (stale()) return;
        straightenView(angle);
        setAngleNote(
          angle
            ? `Fotot lutar ${degrees(angle)}, och vinkeln är satt till det.`
            : "Ingen tydlig lutning hittades, så vinkeln är 0°.",
        );
      },
    );
  };

  const rotate = (quarterTurns: number) => {
    if (!doc) return;
    turnView(quarterTurns);
    // The server turns the copy by it. Once the copy exists a new turn would
    // remake it under the old rectangles, so the turn is only for reading then,
    // as it is without the item. A refused turn is turned back.
    if (editable && !doc.has_copy)
      run(
        () =>
          updateDocument(
            item.id,
            doc.id,
            {
              rotation: turn(rotation, quarterTurns),
            },
            mode,
          ),
        ({ document }) => setSeenMask(document.mask_version),
        () => turnView(-quarterTurns),
      );
  };

  const toggleAsk = (action: ItemAction) => {
    setAsking(asking === action ? null : action);
    setAnswer("");
    setWhy("");
  };

  /** `stay`: the form the click was in, which keeps the focus and its place on the screen. */
  const doAction = (action: ItemAction, stay: HTMLElement | null = null) => {
    const id = item.id;
    // A form closes only once its action has gone through: a server error keeps what was typed.
    const close = () => setAsking(null);
    switch (action) {
      case "ta":
      case "arbeta_vidare":
      case "ta_over":
        return run(
          () => takeItem(id, mode, shownAssignment(item), action === "ta_over"),
          ({ undo }) => {
            if (stay) {
              stay.tabIndex = -1;
              stay.focus({ preventScroll: true });
            } else focusCaseHeading();
            offerUndo(
              undo,
              t(
                action === "ta_over"
                  ? "queueAssignment.takenOver"
                  : "queueAssignment.taken",
                { id },
              ),
            );
          },
        );
      case "oppna":
        return run(() => changeState(id, "tagen", mode));
      case "vantar_foralder":
        if (!doc) return setError("Välj dokumentet som väntar.");
        return run(
          () => waitForParent(id, doc.id, answer.split(","), mode),
          close,
        );
      case "ofullstandig":
        return run(
          () => changeState(id, "ofullstandig", mode, { note: answer }),
          close,
        );
      case "hos_genbanksansvarig":
      case "skrap":
        return run(() => changeState(id, action, mode, { note: why }), close);
      case "dubblett":
        return run(
          () =>
            changeState(id, "dubblett", mode, {
              duplicate_of: Number(answer),
              note: why,
            }),
          close,
        );
      case "klar_utan_forsaljning":
        return run(
          () =>
            changeState(id, "klar", mode, {
              without_sale: (item.sale_missing?.rabbits ?? []).map(
                (r) => r.number,
              ),
            }),
          close,
        );
      default:
        return run(() => changeState(id, action, mode));
    }
  };

  const left = klarLeft(item);
  const actionLabel = (a: ItemAction) =>
    // a message a reply brought documents to is finished as any item with documents (Opus 2026-12-20)
    a === "klar" && item.kind === "meddelande" && item.documents.length === 0
      ? "Besvarat"
      : a === "hos_genbanksansvarig"
        ? handoverLabel(item, t)
        : ACTION_LABEL[a];

  const renderAction = (a: ItemAction) => {
    const text = actionLabel(a);
    // #599: Stäng ärendet on an item with documents: disabled, and says what is left, until all is done.
    // Stäng utan försäljning is the handler's own exception (#602): never locked, and it says nothing is left.
    const finish = a === "klar" && !item.ref_type && item.documents.length > 0;
    const blocked = finish && left.length > 0;
    const tip =
      a === "ofullstandig" && !item.reply_to ? NO_MAIL_TIP : ACTION_TIP[a];
    return (
      <div key={a} className={styles.actions}>
        {tip ? (
          <HelpTooltip tooltip={tip} label={`Vad gör ${text}?`}>
            <button
              type="button"
              className={`sb-btn ${a === "ta" || a === "arbeta_vidare" || (finish && !blocked) ? "" : "sb-btn-secondary"}`}
              disabled={pending || blocked}
              aria-expanded={a in ASK ? asking === a : undefined}
              onClick={() => (a in ASK ? toggleAsk(a) : doAction(a))}
            >
              {text}
            </button>
          </HelpTooltip>
        ) : (
          <button
            type="button"
            className={`sb-btn ${a === "ta" || a === "arbeta_vidare" || (finish && !blocked) ? "" : "sb-btn-secondary"}`}
            disabled={pending || blocked}
            aria-expanded={a in ASK ? asking === a : undefined}
            aria-describedby={finish ? "klar-kvar" : undefined}
            onClick={() => (a in ASK ? toggleAsk(a) : doAction(a))}
          >
            {text}
          </button>
        )}
        {finish && (
          <p id="klar-kvar" className={styles.muted}>
            {left.length
              ? `Kvar: ${left.join(", ")}.`
              : "Allt är gjort. När du stänger ärendet får den som skickade in besked, om hen inte redan har fått det."}
          </p>
        )}
        {asking === a && (
          <form
            className={styles.ask}
            onSubmit={(e) => {
              e.preventDefault();
              doAction(a);
            }}
          >
            {ASK[a] ? (
              <label className="sb-label">
                {ASK[a]}
                <input
                  className="sb-input"
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  inputMode={a === "dubblett" ? "numeric" : undefined}
                  required
                  autoFocus
                />
              </label>
            ) : (
              a !== "hos_genbanksansvarig" && (
                <p className={styles.muted}>
                  {a === "klar_utan_forsaljning" && item.sale_missing
                    ? withoutSaleText(item.sale_missing.rabbits, item.herd)
                    : "Ärendet stängs utan att något sparas."}
                </p>
              )
            )}
            {WHY.includes(a) && (
              <>
                <label className="sb-label">
                  Varför? (frivilligt)
                  <textarea
                    className="sb-input"
                    rows={2}
                    maxLength={2000}
                    value={why}
                    onChange={(e) => setWhy(e.target.value)}
                    aria-describedby="why-hint"
                    data-tyck-till="dolj"
                  />
                </label>
                <p id="why-hint" className={styles.muted}>
                  {t("inboxNote.hint")}
                </p>
              </>
            )}
            <div className={styles.row}>
              <button
                type="submit"
                className="sb-btn sb-btn-sm"
                disabled={pending}
              >
                {text}
              </button>
              <button
                type="button"
                className="sb-btn sb-btn-ghost sb-btn-sm"
                onClick={() => setAsking(null)}
              >
                Avbryt
              </button>
            </div>
          </form>
        )}
      </div>
    );
  };

  const takeButtons = actions.filter(
    (a) => a === "ta" || a === "ta_over" || a === "arbeta_vidare",
  );
  // A report photo (4b) is the queue's own to close: taken, compared with its rabbit, closed
  const reportPhoto =
    item.kind === "kontroll" && item.ref_type === "individual";
  const checking =
    reportPhoto &&
    !noRole &&
    item.assigned_to?.id === user.id &&
    item.state === "tagen";

  // Why nothing can be saved, and the step that changes it: above the form, and beside its Spara (#827), where a
  // refusal is said too and the click keeps its place in the form.
  const lockNote = (atSave = false) =>
    doc &&
    !saving &&
    !checking &&
    !noRole &&
    !saleProposal &&
    !purchase && (
      <div className={styles.note}>
        {CLOSED_STATES.includes(item.state)
          ? "Ärendet är stängt."
          : item.ref_type && !reportPhoto
            ? `Ärendet gäller ${item.ref_type} ${item.ref_id ?? ""} och avgörs där, inte i inkorgen.`
            : null}
        {!CLOSED_STATES.includes(item.state) &&
          (!item.ref_type || reportPhoto) && (
            <>
              {wait && (
                // the same as the line at the top of the messages (#758); it may name the sender
                <span data-tyck-till="dolj">{wait.full} </span>
              )}
              {item.assigned_to?.id === user.id ? (
                `${item.waits_for_sales ? "Köpt kanin skickar en begäran för nästa intyg. " : ""}Klicka på Arbeta vidare om du vill fortsätta ändå.`
              ) : item.assigned_to ? (
                <span data-tyck-till={handlerSent(item) ? "dolj" : undefined}>
                  {`${item.assigned_to.name} har ärendet. Ta över det för att spara.`}
                </span>
              ) : (
                "Ta ärendet för att spara."
              )}
            </>
          )}
        {(!item.ref_type || reportPhoto) && takeButtons.length > 0 && (
          <div className={styles.row} style={{ marginTop: 8 }}>
            {takeButtons.map((a) => (
              <button
                key={a}
                type="button"
                className={
                  askOf(item, user.id) // the answer is the step (#409)
                    ? "sb-btn sb-btn-secondary"
                    : "sb-btn"
                }
                disabled={pending}
                onClick={(e) =>
                  doAction(
                    a,
                    atSave
                      ? e.currentTarget.closest<HTMLElement>("form, section")
                      : null,
                  )
                }
              >
                {ACTION_LABEL[a]}
              </button>
            ))}
          </div>
        )}
        {atSave && error && <p className={styles.error}>{error}</p>}
      </div>
    );

  // "Tolka igen", once on the page: in the notice by the photo when it was turned after the reading (#726), else
  // where the certificate's buttons are (a report photo's in ReportPhotoCheck).
  const canReread =
    editable &&
    fresh &&
    !purchase &&
    doc?.doc_type === "intyg" &&
    doc.interpretation_status !== "av";
  const turnedNotice =
    !!doc?.turned_since_reading &&
    (canReread || (!!toCompare && checking && doc.status === "sparad"));
  const reread = () => {
    if (!doc) return;
    run(
      () => reinterpretDocument(item.id, doc.id, mode),
      () => setNotice("Fotot tolkas igen."),
    );
  };
  const reinterpretButton = (
    <button
      type="button"
      className="sb-btn sb-btn-secondary sb-btn-sm"
      disabled={
        pending || doc?.interpretation_status === "vantar" || unsavedAngle
      }
      onClick={reread}
    >
      Tolka igen
    </button>
  );

  // #787: while a certificate or a proof is worked on, the messages and what is known of the item are one line each, so
  // that the photo and the row to settle are in view together. What must be read first is never folded.
  const working =
    saving &&
    !purchase &&
    !sexChange &&
    !item.answer_to &&
    !missing &&
    (doc?.doc_type === "intyg" || doc?.doc_type === "bevis") &&
    (fresh || masking);
  const foldMessages = working && !messagesOpen;
  const foldFacts = working && !factsOpen;

  return (
    <div className={styles.container}>
      {noRole && (
        <p role="status" className={styles.note}>
          Du kan läsa det här ärendet men inte spara: du har inte rollen för den
          här genbanken.
        </p>
      )}
      {error && !undoing && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={styles.muted}>
          {notice} <Link href="/stamboken/inkorg">Till inkorgen</Link>
        </p>
      )}
      <JustOpened item={item} className={styles.opened} />
      <HandbookLink
        routine={
          formRoutine ??
          // the same order as the cards below: a comparison or an undone save is not a masking
          (maskStep &&
          !purchase &&
          doc &&
          !undoneKept(doc) &&
          correction?.docId !== doc.id
            ? "maskera"
            : doc?.paper_waits
              ? "fel"
              : boughtCard &&
                  (!doc?.from_colleague || doc.held_elsewhere?.waiting)
                ? "kopt"
                : "arende")
        }
      />
      <AskedToLook key={`asked-${item.id}`} item={item} userId={user.id} />
      {/* A purchase notice has no form: its photo takes the room of both. */}
      <div
        className={styles.work}
        data-documents={!!doc && !purchase}
        data-working={foldFacts}
        data-registering={working}
      >
        {/* A sex request reads from its top: what is asked, then the questions and answers (#682). */}
        {sexChange && (
          <div className={`sb-card ${styles.card} ${styles.mailThread}`}>
            <SexCase
              key={`${user.id}-${item.id}`}
              item={item}
              userId={user.id}
            />
          </div>
        )}
        <MailThread
          item={item}
          userId={user.id}
          t={t}
          lang={i18n.language}
          folded={foldMessages}
          onFold={
            working
              ? () => setMessages({ mustRead, open: !messagesOpen })
              : undefined
          }
        >
          {(asks || item.note_choices || item.answer_to) && (
            <>
              <MoveAnswer
                key={`move-${item.id}`}
                item={item}
                userId={user.id}
              />
              {asks && (
                <AskBreeder
                  // the managers are another genebank's after a move: the form looks at its draft again
                  key={`ask-${item.genebank_id}`}
                  itemId={item.id}
                  userId={user.id}
                  replyTo={item.reply_to ?? null}
                  breederHerd={
                    doc?.breeder_herd ?? item.waiting_on?.herd ?? null
                  }
                  managers={item.can_ask_managers === true}
                  genebank={item.genebank_id}
                  // A part of the photo at an unsaved angle would be cut at the saved one.
                  documentId={doc && !masking && !unsavedAngle ? doc.id : null}
                  crop={
                    crop && doc && cropFor === "messages"
                      ? toApiRects([
                          rotateRect(crop, (doc.rotation - rotation) / 90),
                        ])[0]
                      : null
                  }
                  turn={doc && { rotation: doc.rotation, straighten }}
                  onFrame={frameFor("messages")}
                  onShowPhoto={() => backRef.current?.focus()}
                />
              )}
              {item.note_choices && (
                <WriteNote
                  key={`note-${user.id}-${item.id}`}
                  itemId={item.id}
                  userId={user.id}
                  choices={item.note_choices}
                  people={item.ask_choices}
                />
              )}
            </>
          )}
        </MailThread>
        {/* Left: documents, the item and its actions */}
        <aside
          className={`sb-card ${styles.card}`}
          aria-label="Ärendet"
          data-folded={foldFacts}
        >
          {docs.length > 0 && (
            <>
              <h2 className={styles.cardTitle}>Dokument</h2>
              <ul className={styles.docList}>
                {docs.map((d, i) => (
                  <li key={d.id}>
                    <button
                      type="button"
                      className={styles.docButton}
                      aria-current={d.id === selectedId}
                      data-status={d.status}
                      onClick={() => setSelectedId(d.id)}
                    >
                      <span>
                        {i + 1}. {DOC_TYPE_LABEL[d.doc_type] ?? d.doc_type}
                        {d.individual ? ` ${d.individual}` : ""}
                      </span>
                      <span className={styles.docMeta}>
                        {docStatusLabel(d)}
                        {d.waiting_for?.length
                          ? ` ${d.waiting_for.join(", ")}`
                          : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {working && !holdsFacts && (
            <button
              type="button"
              className={`sb-btn sb-btn-secondary sb-btn-sm ${styles.foldFacts}`}
              aria-expanded={!foldFacts}
              onClick={() => setFactsOpen((o) => !o)}
            >
              {t(`queueDetail.fold.${foldFacts ? "showFacts" : "hideFacts"}`)}
            </button>
          )}
          {foldFacts &&
            (item.sender_authenticated === false || item.missing_proof) && (
              <p className={styles.foldWarning}>
                <SenderUnconfirmed item={item} />
                {item.missing_proof && <strong> Bevis saknas.</strong>}
              </p>
            )}
          {foldFacts && (
            <dl className={styles.foldWarning}>
              <RelatedCase item={item} newTab />
              <SkippedFiles item={item} />
            </dl>
          )}
          <dl className={styles.facts}>
            <dt>Läge</dt>
            <dd data-tyck-till={namesSender(item) ? "dolj" : undefined}>
              {queueStatus(item, user.id, t)}
            </dd>
            {missing && item.state !== "skrap" && item.state !== "dubblett" && (
              // #602: the item waits for the bought rabbit's sale, where the handler looks for Klar
              <dd className={styles.saleMissing}>
                {missing.number} står i {missing.herd}.{" "}
                {missingRequest
                  ? `Försäljningen till ${item.herd} väntar på svar från ${missingRequest.escalated ? "genbanksansvarig" : missingRequest.herd}.`
                  : item.state === "klar"
                    ? `Försäljningen till ${item.herd} är inte registrerad. Öppna ärendet igen och registrera den.`
                    : `Registrera försäljningen till ${item.herd} innan ärendet blir klart.`}{" "}
                {missing.document !== selectedId && (
                  <button
                    type="button"
                    className="sb-btn sb-btn-secondary sb-btn-sm"
                    onClick={() => setSelectedId(missing.document)}
                  >
                    Visa intyget
                  </button>
                )}
              </dd>
            )}
            <dt>Handläggare</dt>
            <dd data-tyck-till={handlerSent(item) ? "dolj" : undefined}>
              {item.assigned_to ? (
                <AccountRef person={item.assigned_to} user={user} />
              ) : (
                "ingen"
              )}
            </dd>
            <dt>Inskickat av</dt>
            <dd data-tyck-till="dolj">
              {item.sender ? (
                <AccountRef person={item.sender} user={user} />
              ) : (
                (senderText(item) ?? "–")
              )}
              <SenderUnconfirmed item={item} />
              <ForwardedBy item={item} />
            </dd>
            <MailFacts item={item} />
            <dt>Besättning</dt>
            <dd>
              {!noRole &&
              item.state === "tagen" &&
              item.assigned_to?.id === user.id &&
              item.herd_choices?.length ? (
                <ChooseHerd
                  key={item.herd}
                  itemId={item.id}
                  current={item.herd}
                  choices={item.herd_choices}
                />
              ) : herdLink ? null : (
                (item.herd ?? "–")
              )}
              {/* only a herd the reader may open: `herds` are the genebank's, for one with access to it */}
              {herdLink && (
                <>
                  {" "}
                  <Link
                    prefetch={false}
                    href={`/stamboken/min-besattning?herd=${encodeURIComponent(herdLink)}`}
                    target="_blank"
                    rel="noopener"
                    title="Öppnas i ny flik"
                  >
                    {herdLink}
                  </Link>
                </>
              )}
            </dd>
            <dt>Genbank</dt>
            <dd>
              {item.genebank ?? "–"}
              {/* the server's: also one who works only the other genebank */}
              {item.move_to?.map((target) => (
                <MoveItem key={target.id} itemId={item.id} target={target} />
              ))}
            </dd>
            <dt>Inkommet</dt>
            <dd>
              {formatTime(item.received_at)} ({waited(item.received_at)})
            </dd>
            {rabbits.length > 0 && (
              // #602: every rabbit the item's documents are bound to, also when it is closed
              <>
                <dt>{rabbits.length > 1 ? "Kaniner" : "Kanin"}</dt>
                <dd>
                  {rabbits.map((number, i) => (
                    <span key={number}>
                      {i > 0 && ", "}
                      <Link
                        href={`/stamboken/individ/${number}`}
                        target="_blank"
                        rel="noopener"
                      >
                        {number}
                      </Link>
                    </span>
                  ))}
                </dd>
              </>
            )}
            {item.missing_proof && (
              <>
                <dt>Bevis</dt>
                <dd>saknas</dd>
              </>
            )}
            {item.duplicate_of && (
              <>
                <dt>Dubblett av</dt>
                <dd>
                  <Link
                    href={`/stamboken/inkorg/${item.duplicate_of}`}
                    target="_blank"
                    rel="noopener"
                  >
                    Ärende {item.duplicate_of}
                  </Link>
                </dd>
              </>
            )}
          </dl>

          {(actions.includes("klar") ||
            actions.includes("klar_utan_forsaljning")) &&
            item.documents.length > 0 &&
            !item.ref_type && (
              <div className={styles.klartNar}>
                <h3 className={styles.cardTitle}>Klart när</h3>
                <ul>
                  {klarSteps(item).map(({ doc: name, steps }) => (
                    <li key={name}>
                      {name}
                      <ul>
                        {steps.map((st) => (
                          <li key={st.text}>
                            {st.done ? "✓ " : ""}
                            {st.text}
                            <span className={styles.visuallyHidden}>
                              {st.done ? " (gjort)" : " (kvar)"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          {actions.some((a) => !MORE_ACTIONS.includes(a)) && (
            <div className={styles.actions}>
              {actions
                .filter((a) => !MORE_ACTIONS.includes(a))
                .map(renderAction)}
            </div>
          )}
          {actions.some((a) => MORE_ACTIONS.includes(a)) && (
            <details className={styles.moreActions}>
              <summary>Fler åtgärder</summary>
              <div className={styles.actions}>
                {actions
                  .filter((a) => MORE_ACTIONS.includes(a))
                  .map(renderAction)}
              </div>
            </details>
          )}

          <OtherCases item={item} user={user} />
          <RabbitCards
            key={`cards-${doc?.id ?? 0}`}
            doc={doc}
            // the breed's first letter is its herds' (gotlandskanin G, mellerudskanin M)
            letter={item.genebank?.[0]?.toUpperCase()}
          />

          {allActions.includes("tilldela") && (
            <AssignItem item={item} people={people} />
          )}

          <QueueUndoStatus />
          <ItemMails mails={item.mails ?? []} />
          <details className={styles.history}>
            <summary>Historik ({item.events.length})</summary>
            <ol data-tyck-till="dolj">
              {item.events.map((e) => (
                <li key={e.id}>
                  {formatTime(e.at)} · {eventText(e)}
                  {e.user && (
                    <>
                      {" · "}
                      <AccountRef person={e.user} user={user} />
                    </>
                  )}
                </li>
              ))}
            </ol>
          </details>
        </aside>

        {/* Middle: the photo */}
        <section
          className={`sb-card ${styles.card} ${styles.photoCard}`}
          aria-label="Fotot"
          hidden={!doc && !(purchase && item.ref_data)}
        >
          {purchase && purchaseData && (
            <PurchaseCard
              item={item}
              data={purchaseData}
              mayAct={!noRole && manages(user, item.genebank_id)}
            />
          )}
          {/* #756: a notice has no form, so what the member wrote off the certificate is read here */}
          {purchase && doc?.transcription && (
            <WrittenList reading={doc.transcription as Reading} />
          )}
          {doc && (
            <>
              {crop && cropFor === "messages" && (
                <p className={styles.note}>
                  {t("queueDetail.ask.frame")}{" "}
                  <button
                    ref={backRef}
                    type="button"
                    className="sb-btn sb-btn-secondary sb-btn-sm"
                    onClick={() =>
                      document
                        .getElementById(`ask-${item.id}`)
                        ?.querySelector("textarea")
                        ?.focus()
                    }
                  >
                    {t("queueDetail.ask.backToForm")}
                  </button>
                </p>
              )}
              <PhotoViewer
                key={doc.id}
                src={`${apiBase}/v2/inkorg/${item.id}/dokument/${doc.id}/original`}
                rotation={rotation}
                onRotate={rotate}
                straighten={straighten}
                onStraighten={straightenView}
                straightenLocked={maskStep && (digital || !photo)}
                onFindPaper={
                  editable && !(maskStep && digital)
                    ? findPaperOnPhoto
                    : undefined
                }
                busy={pending || (maskStep && !photo)}
                note={
                  turnedNotice && (
                    <p role="status" className={styles.note}>
                      Fotot är vridet efter tolkningen. Tolka igen tar bort den
                      förra tolkningen och läser fotot på nytt.
                      {!toCompare &&
                        " Det du har fyllt i men inte sparat kan försvinna."}
                      <br />
                      {reinterpretButton}
                    </p>
                  )
                }
                onReady={(photo) => setDrawn(photo && { id: doc.id, ...photo })}
                mark={row && { field: row, corners }}
                mask={
                  masking && mayMask && !digital
                    ? {
                        rects: frame ? [frame, ...rects] : rects,
                        frameAt: frame ? 0 : undefined,
                        // selectedRect counts the black boxes only: the frame is never "Ta bort vald ruta"'s
                        selected: shownBox < 0 ? null : shownBox + shift,
                        onSelect: (i) =>
                          setSelectedRect(
                            i < shift ? null : boxes[i - shift].at,
                          ),
                        // a drag keeps the turn and angle it began at, also when an answer changes them meanwhile
                        onChange: (i, r) =>
                          i < shift
                            ? setDrawnFrame(place(r))
                            : setDrawnRects((rs) =>
                                rs.map((x, j) =>
                                  j === boxes[i - shift].at ? place(r) : x,
                                ),
                              ),
                        onRemove: (i) => {
                          if (i < shift) setDrawnFrame(null);
                          else
                            setDrawnRects((rs) =>
                              rs.filter((_, j) => j !== boxes[i - shift].at),
                            );
                          setSelectedRect(null);
                        },
                        // as it was drawn, not as it is counted to be: this is of the moment the drag began
                        onUndo: () => {
                          setDrawnFrame(drawnFrame);
                          setDrawnRects(drawnRects);
                        },
                      }
                    : crop
                      ? {
                          rects: [crop],
                          selected: 0,
                          frame: true,
                          onSelect: () => undefined,
                          onChange: (_, r) => setCrop(r),
                          onRemove: () => setCrop(null),
                          onUndo: () => setCrop(crop),
                        }
                      : undefined
                }
              />
              {maskStep && unsavedAngle
                ? !digital && (
                    <p className={styles.note}>
                      Vinkeln {degrees(straighten)} sparas när du bekräftar
                      maskningen.
                    </p>
                  )
                : unsavedAngle &&
                  editable &&
                  !doc.has_copy && (
                    <p className={styles.note}>
                      Vinkeln {degrees(straighten)} är inte sparad. Kopian,
                      tolkningen och utsnittet till uppfödaren får den först när
                      du sparar den.{" "}
                      <button
                        type="button"
                        className="sb-btn sb-btn-sm"
                        disabled={pending}
                        onClick={saveAngle}
                      >
                        Spara vinkeln
                      </button>
                    </p>
                  )}
              {angleNote && (
                <p role="status" className={styles.muted}>
                  {angleNote}
                </p>
              )}
              {masking && mayMask && !digital && (frameWaits || moved) && (
                <p
                  role="status"
                  className={frameWaits ? styles.note : styles.muted}
                >
                  {frameLost
                    ? "Ramen får inte plats vid den här vinkeln. Ändra vinkeln, eller klicka på Lägg till ram och dra den så att säljare och köpare hamnar utanför. Först då går det att bekräfta."
                    : frameWaits
                      ? "Dra ramen så att säljare och köpare hamnar utanför. Först då går det att bekräfta."
                      : `${moved} följde med. Kontrollera att intyget syns och att säljare och köpare är dolda.`}
                </p>
              )}
              {(doc.warnings.length > 0 || doc.duplicates.length > 0) && (
                <div className={styles.badges}>
                  {doc.warnings.map((w) => (
                    <span key={w} className={`sb-badge ${styles.badgeWarn}`}>
                      {WARNING_LABEL[w] ?? w}
                    </span>
                  ))}
                  {doc.duplicates.map((o) => (
                    <Link
                      key={o.document_id}
                      href={`/stamboken/inkorg/${o.item_id}`}
                      target="_blank"
                      rel="noopener"
                      className="sb-badge"
                    >
                      samma bild i ärende {o.item_id}
                    </Link>
                  ))}
                </div>
              )}
              {editable && (
                <div className={styles.filters}>
                  {!purchase && (
                    <label>
                      Typ
                      <select
                        className="sb-input"
                        value={doc.doc_type}
                        disabled={pending || !fresh}
                        onChange={(e) =>
                          run(() =>
                            updateDocument(
                              item.id,
                              doc.id,
                              {
                                doc_type: e.target.value,
                              },
                              mode,
                            ),
                          )
                        }
                      >
                        {Object.entries(DOC_TYPE_LABEL).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {!purchase && !maskStep && (
                    <label>
                      Format
                      <select
                        className="sb-input"
                        value={doc.cert_format ?? ""}
                        disabled={pending}
                        onChange={(e) =>
                          run(() =>
                            updateDocument(
                              item.id,
                              doc.id,
                              {
                                cert_format: e.target.value || null,
                              },
                              mode,
                            ),
                          )
                        }
                      >
                        <option value="">Inte angivet</option>
                        {Object.entries(CERT_FORMAT_LABEL).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {fresh && (
                    <button
                      type="button"
                      className="sb-btn sb-btn-secondary sb-btn-sm"
                      disabled={pending}
                      onClick={() =>
                        run(
                          () =>
                            updateDocument(
                              item.id,
                              doc.id,
                              {
                                dismissed: true,
                                // a tab that saw another format changes nothing
                                seen_cert_format: doc.cert_format,
                              },
                              mode,
                            ),
                          (d) => advance(d.document, true),
                        )
                      }
                    >
                      Avfärda
                    </button>
                  )}
                  {canReread && !turnedNotice && reinterpretButton}
                  {doc.status === "avfardad" &&
                    !doc.replaced &&
                    // a wrong certificate may wait again, its sale untouched (#870)
                    (doc.sale_ended !== "godkand" || doc.paper_wrong) && (
                      <button
                        type="button"
                        className="sb-btn sb-btn-secondary sb-btn-sm"
                        disabled={pending}
                        onClick={() =>
                          run(() =>
                            updateDocument(
                              item.id,
                              doc.id,
                              { dismissed: false },
                              mode,
                            ),
                          )
                        }
                      >
                        Ångra avfärda
                      </button>
                    )}
                </div>
              )}
            </>
          )}
        </section>

        {/* Right: what the document shows */}
        <section
          ref={registrationRef}
          className={`sb-card ${styles.card} ${doc ? styles.registration : styles.hideEmpty}`}
          aria-label="Registrering"
          hidden={
            purchase ||
            !(doc || saleProposal || purchaseUpload || escalatedSale)
          }
        >
          {saleProposal && (
            <p className={styles.note}>
              Avgörs i årsrapportens statusvy.
              {item.report_year && item.genebank_id && (
                <>
                  {" "}
                  <Link
                    href={`/stamboken/arsrapport/status/${item.report_year}?genebank_id=${item.genebank_id}`}
                  >
                    Öppna statusvyn
                  </Link>
                </>
              )}
            </p>
          )}
          {escalatedSale && <EscalatedSaleCard sale={escalatedSale} />}
          {kit && (
            <p className={styles.note}>
              {kit.number} · Årsrapport {kit.year} ·{" "}
              {kit.answer === "kvar" ? "Finns kvar" : "Såld"}
              {kit.buyer_herd && ` · Köparens besättning: ${kit.buyer_herd}`}
              {kit.sold_on && ` · Såld den ${fmtDate(kit.sold_on)}`}
            </p>
          )}
          {purchaseUpload && (
            // a bought rabbit Stamboken lacks (S7): register it in its birth herd, then transfer it to the buyer
            <div className={styles.note}>
              <div>
                <strong>Insändaren skrev:</strong> {item.herd} köpte{" "}
                {purchaseUpload.number} av{" "}
                {isOutsideGenebankHerd(purchaseUpload.from_herd)
                  ? "en säljare utanför genbanken"
                  : purchaseUpload.from_herd}{" "}
                den {fmtDate(purchaseUpload.date)}.
              </div>
              {(otherHolder || stored?.certificate_number) && (
                <div>
                  <strong>Stamboken:</strong>
                  {otherHolder &&
                    (isOutsideGenebankHerd(otherHolder.herd)
                      ? ` kaninen är såld utanför genbanken${otherHolder.since ? ` sedan ${fmtDate(otherHolder.since)}` : ""}.`
                      : ` ${otherHolder.herd} har kaninen${otherHolder.since ? ` sedan ${fmtDate(otherHolder.since)}` : ""}.`)}
                  {stored?.certificate_number &&
                    ` Numret är intygsnumret. Kaninen är ${stored.number}.`}
                </div>
              )}
              {(earlierSale || otherBuyer || otherDate) && (
                <div>
                  <strong>Intyget:</strong>{" "}
                  {earlierSale
                    ? `visar försäljningen till ${stored?.herd}, inte den till ${item.herd}.`
                    : `bildtolkningen läste ${[otherBuyer && `köpare ${otherBuyer}`, otherDate && `datum ${fmtDate(otherDate)}`].filter(Boolean).join(", ")}. Jämför med fotot.`}
                </div>
              )}
              {otherHolder && (
                <div>
                  <strong>Nästa steg:</strong>{" "}
                  {otherHolder.askable
                    ? `${otherHolder.herd} ska bekräfta försäljningen, inte ${purchaseUpload.from_herd}.`
                    : "genbanksansvarig avgör försäljningen."}
                </div>
              )}
            </div>
          )}
          {lockNote()}

          {registration && !correction && (
            <div className={styles.row}>
              <button
                type="button"
                className="sb-btn sb-btn-secondary"
                disabled={pending}
                onClick={openUndo}
              >
                {t("individual.registration.undo")}
              </button>
              {/* a correction takes the certificate's number, and that one is wrong (#870) */}
              {doc?.registration?.can_correct !== false && (
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  disabled={pending}
                  onClick={openCorrection}
                >
                  {t("individual.registration.correct")}
                </button>
              )}
            </div>
          )}
          {undoing && doc && undoCurrent && (
            <UndoRegistrationDialog
              open
              number={undoing.values.number}
              individualId={undoing.individual_id}
              status={{
                values: undoing.values,
                can_undo: true,
                can_correct: true,
                until: null,
                blocked: null,
                needs_reason: undoing.needsReason,
                kits_back: undoing.kitsBack,
              }}
              busy={pending}
              error={error}
              onClose={() => {
                setUndoing(undefined);
                setError(null);
              }}
              onConfirm={(reason) =>
                start(async () => {
                  const result = await undoDocument(
                    item.id,
                    {
                      id: doc.id,
                      individual_id: undoing.individual_id,
                      number: undoing.values.number,
                      reason,
                    },
                    mode,
                  );
                  if (result.ok) {
                    setUndoing(undefined);
                    setError(null);
                    setNotice(
                      t("individual.registration.undone", {
                        number: undoing.values.number,
                      }),
                    );
                    setSelectedId(doc.id);
                  } else {
                    setError(result.problem.detail);
                  }
                })
              }
            />
          )}
          {doc?.registration_undone && (
            <p className={styles.note} role="status" data-tyck-till="dolj">
              Registreringen ångrades {formatTime(doc.registration_undone.at)}
              {doc.registration_undone.by && (
                <>
                  {" av "}
                  <AccountRef person={doc.registration_undone.by} user={user} />
                </>
              )}
              .{" "}
              {!doc.has_original
                ? "Originalet är gallrat, så kaninen kan inte sparas igen härifrån."
                : !undoneKept(doc)
                  ? "Spara kaninen igen från originalet."
                  : item.kind === "kontroll"
                    ? "Fotot kan inte längre kontrolleras mot kaninen."
                    : "Kaninen kan inte sparas igen härifrån."}
            </p>
          )}
          {/* a purchase notice's photo is looked at; the purchase is registered on the rabbit's page */}
          {shownElsewhere}
          {!doc || purchase ? null : undoneKept(doc) ? (
            <div className={styles.card}>
              <OutcomeHeading
                itemId={item.id}
                documentId={doc.id}
                className={styles.cardTitle}
              >
                {docStatusLabel(doc)}
              </OutcomeHeading>
              <div className={styles.row}>
                {/* one still waiting for its copy is finished by dismissing it */}
                {(saving || checking) && doc.status === "sparad" && (
                  <button
                    type="button"
                    className="sb-btn sb-btn-secondary"
                    disabled={pending}
                    onClick={() =>
                      run(
                        () =>
                          updateDocument(
                            item.id,
                            doc.id,
                            {
                              dismissed: true,
                              seen_cert_format: doc.cert_format,
                            },
                            mode,
                          ),
                        (d) => advance(d.document, true),
                      )
                    }
                  >
                    Avfärda
                  </button>
                )}
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  onClick={() => advance(doc, true)}
                >
                  Nästa dokument
                </button>
              </div>
            </div>
          ) : toCompare ? (
            <ReportPhotoCheck
              doc={doc}
              registered={toCompare}
              canCheck={checking && doc.status === "sparad"}
              pending={pending}
              angleUnsaved={unsavedAngle}
              onCheck={(outcome) =>
                run(
                  () =>
                    checkReportPhoto(
                      item.id,
                      doc.id,
                      outcome,
                      mode,
                      doc.seen_correction,
                      item.ref_id,
                    ),
                  () => {
                    setRecheck(null);
                    // the card's format can still change, so the notice names no step
                    setNotice(
                      DIGITAL_FORMATS.includes(doc.cert_format ?? "")
                        ? "Kontrollerat. Ett digitalt intyg blir ingen kopia: avfärda fotot."
                        : "Kontrollerat. Gör kopian, så hamnar den på kaninen.",
                    );
                  },
                )
              }
              onDismiss={() =>
                run(
                  () =>
                    updateDocument(
                      item.id,
                      doc.id,
                      { dismissed: true, seen_cert_format: doc.cert_format },
                      mode,
                    ),
                  (d) => advance(d.document, true),
                )
              }
              onReinterpret={turnedNotice ? undefined : reread}
            />
          ) : registration && correction?.docId === doc.id ? (
            <CertificateForm
              genebankLetter={item.genebank?.[0]?.toUpperCase()}
              key={doc.id}
              itemId={item.id}
              doc={doc}
              colors={colors}
              colorsByLetter={colorsByLetter}
              canSave
              correct={correction.form}
              optionalReason={manages(user, item.genebank_id)}
              onSkip={() => setCorrection(null)}
              onSaved={(d) => {
                setCorrection(null);
                advance(d);
              }}
            />
          ) : (doc.status === "klar" || doc.status === "avfardad") &&
            !masking ? (
            <div className={styles.card}>
              <OutcomeHeading
                itemId={item.id}
                documentId={doc.id}
                className={styles.cardTitle}
              >
                {docStatusLabel(doc)}
              </OutcomeHeading>
              {doc.status === "klar" && sold}
              {unreached}
              {doc.individual && (
                <p>
                  <Link
                    href={`/stamboken/individ/${encodeURIComponent(doc.individual)}`}
                    target="_blank"
                    rel="noopener"
                  >
                    {doc.individual}
                  </Link>
                  {doc.second_individual && (
                    <>
                      {" och "}
                      <Link
                        href={`/stamboken/individ/${encodeURIComponent(doc.second_individual)}`}
                        target="_blank"
                        rel="noopener"
                      >
                        {doc.second_individual}
                      </Link>
                    </>
                  )}
                  {doc.has_copy &&
                    (doc.shown_copy
                      ? ": kopian är gjord."
                      : ": pappersintyget ligger på kaninen.")}
                  {doc.has_copy &&
                    doc.status === "klar" &&
                    left.length === 0 &&
                    actions.includes("klar") &&
                    " Allt är gjort. Stäng ärendet med knappen under Klart när."}
                </p>
              )}
              {saving && (
                <OneMoreRabbit
                  key={doc.id}
                  itemId={item.id}
                  doc={doc}
                  onDone={(d) => advance(d)}
                />
              )}
              <div className={styles.row}>
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  onClick={() => advance(doc, true)}
                >
                  Nästa dokument
                </button>
                {doc.doc_type === "intyg" && doc.has_copy && mayMask && (
                  <button
                    type="button"
                    className="sb-btn sb-btn-secondary"
                    onClick={() => {
                      // From the stored pair, not from a turn made for reading.
                      setRotation(doc.rotation);
                      setStraighten(doc.straighten);
                      setDrawnRects(initialRects(doc));
                      setDrawnFrame(initialFrame(doc));
                      setSeenMask(doc.mask_version);
                      setSelectedRect(null);
                      setMatchedCorrection(undefined);
                      setNoPersonalData(false);
                      setFormatChoice(undefined);
                      setRemoving(false);
                      setAngleNote(null);
                      setRedo(true);
                    }}
                  >
                    Gör om maskningen
                  </button>
                )}
              </div>
              {rightAfterAll}
            </div>
          ) : masking ? (
            <>
              <div className={styles.card}>
                <OutcomeHeading
                  itemId={item.id}
                  documentId={doc.id}
                  className={styles.cardTitle}
                >
                  {digital
                    ? "Foto av ett digitalt intyg"
                    : unmasked
                      ? other
                        ? "Kopian"
                        : "Kopian på kaninen"
                      : "Dölj säljare och köpare"}
                </OutcomeHeading>
                {sold}
                {unreached}
                {digital ? (
                  <p className={styles.muted}>
                    {doc.individual} är sparad. Ett digitalt intyg finns redan i
                    Stamboken, så ett foto av det blir ingen kopia på kaninen.
                    {!doc.has_copy
                      ? " Avfärda fotot."
                      : mayRemoveCopy
                        ? ` Ta bort kopian${other ? "" : " som redan ligger på kaninen"}.`
                        : ` Be genbanksansvarig ta bort kopian${other ? "" : " som redan ligger på kaninen"}.`}
                  </p>
                ) : unmasked ? (
                  <p className={styles.muted}>
                    {doc.individual} är sparad.
                    {replaces} Ett nytt intyg har inga rutor för säljare och
                    köpare, så kopian blir hela fotot. Täck med en svart ruta
                    bara det som inte hör till intyget. Är det ett äldre intyg,
                    välj dess format.
                  </p>
                ) : (
                  <p className={styles.muted}>
                    {doc.individual} är sparad.{replaces}{" "}
                    {other ? "Kopian" : "Kopian på kaninen"} är det som syns
                    innanför ramen; utan ram är den hela fotot. Dra ramen och
                    dess hörn så att säljarens och köparens uppgifter hamnar
                    utanför. Täck det som ändå syns innanför ramen med svarta
                    rutor. Du kan också välja ramen eller en ruta och använda
                    piltangenterna (Skift ändrar storleken).
                  </p>
                )}
                {checking && doc.checked && doc.status === "sparad" && (
                  <p className={styles.muted}>
                    Kontrollerat:{" "}
                    {doc.checked === "stammer" ? "Stämmer" : "Rättat"}.{" "}
                    <button
                      type="button"
                      className="sb-btn sb-btn-secondary sb-btn-sm"
                      onClick={() => setRecheck(doc.id)}
                    >
                      Kontrollera igen
                    </button>
                  </p>
                )}
                {mayMask ? (
                  <>
                    <label className={styles.row}>
                      Format
                      <select
                        className="sb-input"
                        value={format ?? ""}
                        disabled={pending}
                        onChange={(e) => {
                          const next = e.target.value || null;
                          setFormatChoice(next);
                          // A whole copy kept no frame: an old certificate starts from the usual one
                          if (
                            !UNMASKED_FORMATS.includes(next ?? "") &&
                            !drawnFrame &&
                            drawnRects.length === 0
                          )
                            setDrawnFrame(
                              place(doc.frame_suggestion ?? UPPER_TWO_THIRDS),
                            );
                        }}
                      >
                        <option value="">Inte angivet</option>
                        {Object.entries(CERT_FORMAT_LABEL).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!digital && (
                      <>
                        <div className={styles.row}>
                          {unmasked ? null : frame ? (
                            <button
                              type="button"
                              className="sb-btn sb-btn-secondary sb-btn-sm"
                              onClick={() => setDrawnFrame(null)}
                            >
                              Ta bort ramen
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="sb-btn sb-btn-secondary sb-btn-sm"
                              onClick={() =>
                                setDrawnFrame({
                                  ...place(UPPER_TWO_THIRDS),
                                  undrawn: frameLost,
                                })
                              }
                            >
                              Lägg till ram
                            </button>
                          )}
                          <button
                            type="button"
                            className="sb-btn sb-btn-secondary sb-btn-sm"
                            disabled={drawnRects.length >= MAX_RECTS}
                            onClick={() => {
                              setDrawnRects((rs) => [
                                ...rs,
                                place({ x: 0.35, y: 0.45, w: 0.3, h: 0.1 }),
                              ]);
                              setSelectedRect(drawnRects.length);
                            }}
                          >
                            Lägg till ruta
                          </button>
                          <button
                            type="button"
                            className="sb-btn sb-btn-secondary sb-btn-sm"
                            disabled={shownBox < 0}
                            onClick={() => {
                              setDrawnRects((rs) =>
                                rs.filter((_, j) => j !== selectedRect),
                              );
                              setSelectedRect(null);
                            }}
                          >
                            Ta bort vald ruta
                          </button>
                        </div>
                        {!unmasked && !frameWaits && !covers && (
                          <label className={styles.row}>
                            <input
                              type="checkbox"
                              checked={noPersonalData}
                              onChange={(e) =>
                                setNoPersonalData(e.target.checked)
                              }
                            />
                            Fotot visar inga säljar- eller köparuppgifter
                          </label>
                        )}
                        {doc.paper_wrong ? (
                          <p className={styles.muted}>
                            Intyget är markerat som fel, så det kan inte märkas
                            som kontrollerat.
                          </p>
                        ) : (
                          <>
                            <label className={styles.row}>
                              <input
                                type="checkbox"
                                checked={matches}
                                onChange={(e) =>
                                  setMatchedCorrection(
                                    e.target.checked
                                      ? shownCorrection
                                      : undefined,
                                  )
                                }
                              />
                              Jag har jämfört intyget med registret och de
                              stämmer
                            </label>
                            {checksPass(doc) && (
                              <p className={styles.muted}>
                                Förslag: stämmer. Tolkningen hittade{" "}
                                {doc.individual} och alla kontroller gick
                                igenom.
                              </p>
                            )}
                          </>
                        )}
                      </>
                    )}
                    <div className={styles.row}>
                      {digital ? (
                        !doc.has_copy ? (
                          <button
                            type="button"
                            className="sb-btn"
                            disabled={pending}
                            onClick={() =>
                              run(
                                () =>
                                  updateDocument(
                                    item.id,
                                    doc.id,
                                    // the format with it, so the sender reads why (Mina inskick); a tab that saw another changes nothing
                                    {
                                      cert_format: format,
                                      dismissed: true,
                                      seen_cert_format: doc.cert_format,
                                    },
                                    mode,
                                  ),
                                (d) => advance(d.document, true),
                              )
                            }
                          >
                            Avfärda
                          </button>
                        ) : (
                          mayRemoveCopy &&
                          (removing ? (
                            <>
                              <p className={styles.muted}>
                                {other
                                  ? "Kopian tas bort."
                                  : "Kopian tas bort från kaninsidan."}{" "}
                                Fotot finns kvar i inkorgen, och uppfödaren ser
                                att det är avfärdat.
                              </p>
                              <button
                                type="button"
                                className="sb-btn"
                                disabled={pending}
                                onClick={() =>
                                  run(
                                    () =>
                                      removeCopy(
                                        item.id,
                                        doc.id,
                                        format ?? "",
                                        mode,
                                        doc.cert_format,
                                      ),
                                    ({ now_shown }) => {
                                      setRemoving(false);
                                      setRedo(false);
                                      setNotice(
                                        other &&
                                          now_shown?.document_id ===
                                            other.document_id ? (
                                          "Kopian är borttagen."
                                        ) : (
                                          <CopyRemoved
                                            rabbit={doc.individual}
                                            shown={
                                              doc.doc_type === "intyg"
                                                ? now_shown
                                                : undefined
                                            }
                                            itemId={item.id}
                                            onShow={setSelectedId}
                                          />
                                        ),
                                      );
                                    },
                                  )
                                }
                              >
                                Ja, ta bort kopian
                              </button>
                              <button
                                type="button"
                                className="sb-btn sb-btn-secondary"
                                onClick={() => setRemoving(false)}
                              >
                                Behåll kopian
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="sb-btn"
                              onClick={() => setRemoving(true)}
                            >
                              Ta bort kopian
                            </button>
                          ))
                        )
                      ) : (
                        <button
                          type="button"
                          className="sb-btn"
                          disabled={
                            pending ||
                            !size ||
                            frameWaits ||
                            (!unmasked && !covers && !noPersonalData)
                          }
                          onClick={() =>
                            size &&
                            run(
                              () =>
                                confirmMask(
                                  item.id,
                                  doc.id,
                                  rotation,
                                  straighten,
                                  toMaskRects(rects, size),
                                  sentFrame,
                                  mode,
                                  !unmasked && noPersonalData,
                                  matches,
                                  {
                                    stored: doc.cert_format,
                                    seenCorrection: doc.seen_correction,
                                    seenIndividualId: doc.individual_id,
                                    chosen: formatChoice,
                                    seenMask,
                                  },
                                ),
                              (d) => {
                                setRedo(false);
                                // stays, to say whose copy is shown (#859)
                                if (!d.document.shown_copy) advance(d.document);
                              },
                            )
                          }
                        >
                          {`Bekräfta ${unmasked ? "kopian" : "maskningen"}${doc.shown_copy && !doc.shown_copy.replaced_on_confirm ? "" : " och nästa"}`}
                        </button>
                      )}
                      {redo && (
                        <button
                          type="button"
                          className="sb-btn sb-btn-ghost"
                          onClick={() => {
                            // the copy is as it was, and so is the photo
                            setRedo(false);
                            setRotation(doc.rotation);
                            setStraighten(doc.straighten);
                            setAngleNote(null);
                          }}
                        >
                          Avbryt
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <p className={styles.muted}>
                    {digital
                      ? "Ta ärendet för att avfärda fotot."
                      : "Ta ärendet för att maskera."}
                  </p>
                )}
              </div>
              {rightAfterAll}
              {saleOnPaper}
            </>
          ) : doc.paper_waits && comparing !== waitsSince ? (
            <PaperWaits
              key={doc.id}
              item={item}
              doc={{ ...doc, paper_waits: doc.paper_waits }}
              asked={doc.new_paper_asked != null}
              ask={writeLetter}
              refused={refusedSave === doc.id}
              onCompare={
                saving
                  ? () => {
                      setComparing(waitsSince ?? null);
                      setRefusedSave(null);
                    }
                  : undefined
              }
              onDismiss={
                saving
                  ? () =>
                      run(
                        () =>
                          updateDocument(
                            item.id,
                            doc.id,
                            {
                              dismissed: true,
                              seen_cert_format: doc.cert_format,
                              seen_wrong: doc.paper_waits?.event,
                            },
                            mode,
                          ),
                        (d) => advance(d.document, true),
                      )
                  : undefined
              }
              onNext={
                nextOpenDocument(docs, doc.id, true) !== null
                  ? () => advance(doc, true)
                  : undefined
              }
              pending={pending}
            >
              {unreached}
              {saleOnPaper}
            </PaperWaits>
          ) : doc.doc_type === "intyg" ? (
            <CertificateForm
              genebankLetter={item.genebank?.[0]?.toUpperCase()}
              key={waitsSince ?? doc.id}
              onRow={setRow}
              onRoutine={setFormRoutine}
              onRefused={() => setRefusedSave(doc.id)}
              savedOn={(doc.paper_waits && doc.individual) || undefined}
              corrects={correctedRabbit(item, doc)}
              itemId={item.id}
              doc={doc}
              colors={colors}
              colorsByLetter={colorsByLetter}
              canSave={saving}
              lockNote={lockNote(true)}
              canAsk={requesting}
              canRetract={editable}
              askBreeder={
                asks
                  ? (
                      text,
                      herd,
                      onDone,
                      blocked,
                      about,
                      onOwn,
                      held,
                      newPaper,
                    ) => (
                      <AskBreeder
                        itemId={item.id}
                        replyTo={item.reply_to ?? null}
                        // the breeder of the rabbit compared, never of the one the reading saw
                        breederHerd={herd}
                        managers={item.can_ask_managers === true}
                        documentId={!masking && !unsavedAngle ? doc.id : null}
                        crop={
                          crop && cropFor === "differs"
                            ? toApiRects([
                                rotateRect(
                                  crop,
                                  (doc.rotation - rotation) / 90,
                                ),
                              ])[0]
                            : null
                        }
                        turn={{ rotation: doc.rotation, straighten }}
                        onFrame={frameFor("differs")}
                        draft={text}
                        blocked={blocked}
                        about={about}
                        held={held}
                        newPaperFor={newPaper ? doc.id : null}
                        onOwn={onOwn}
                        onClose={onDone}
                      />
                    )
                  : undefined
              }
              buyer={item.herd ?? null}
              canBuy={
                item.genebank_id != null &&
                !item.ref_type &&
                !item.documents.some((d) => d.doc_type === "arsblankett")
              }
              onSaved={(d) => {
                setComparing(null);
                setRefusedSave(null);
                if (d.paper_waits) announce(mode, item.id, d.id, "sparad");
                advance(d);
              }}
              onSkip={() => {
                setRefusedSave(null);
                if (doc.paper_waits) setComparing(null);
                else advance(doc, true);
              }}
              leavesOnSkip={nextOpenDocument(docs, doc.id, true) !== null}
            />
          ) : doc.doc_type === "bevis" ? (
            <SalePanel
              key={doc.id}
              itemId={item.id}
              doc={doc}
              herds={herds}
              canSave={saving}
              lockNote={lockNote(true)}
              onDone={(d) => advance(d)}
              addressRequired={!manages(user, null)}
              memberLookup={
                item.genebank_id != null
                  ? {
                      genebankId: item.genebank_id,
                      reader: readsMatrikel(user),
                    }
                  : undefined
              }
            />
          ) : doc.doc_type === "arsblankett" &&
            saving &&
            item.herd &&
            reportYears.length > 0 ? (
            <div className={styles.card}>
              <p className={styles.muted}>
                Årsblanketten matas in på en egen sida, med fotot bredvid.
                {reportYears.length > 1 && " Välj året som står på blanketten."}
              </p>
              <div className={styles.row}>
                {reportYears.map((year) => (
                  <Link
                    key={year}
                    className="sb-btn"
                    href={`/stamboken/arsrapport/${item.herd}/${year}?post=${item.id}`}
                  >
                    {reportYears.length > 1
                      ? `Mata in årsrapporten ${year}`
                      : "Mata in årsrapporten"}
                  </Link>
                ))}
              </div>
            </div>
          ) : (
            <div className={styles.card}>
              <p className={styles.muted}>
                {DOC_TYPE_LABEL[doc.doc_type]} läggs inte in härifrån. Byt typ
                om det är ett intyg eller ett bevis, annars avfärda dokumentet.
              </p>
              <button
                type="button"
                className="sb-btn sb-btn-secondary"
                onClick={() => advance(doc, true)}
              >
                Hoppa över
              </button>
            </div>
          )}
          {/* A saved certificate of a rabbit in another herd still asks for the sale (#374). */}
          {boughtCard &&
            (!doc?.from_colleague || doc.held_elsewhere?.waiting ? (
              <div className={styles.card}>
                <h2 className={styles.cardTitle}>Köpt kanin</h2>
                {boughtCard}
              </div>
            ) : (
              // #701: nothing bought is assumed of a colleague's item, so the box is closed. A certificate that is
              // wrong was saved before the sale could be asked for (#870).
              doc.paper_wrong && (
                <div className={styles.card}>
                  <details className={styles.history}>
                    <summary>Är kaninen köpt?</summary>
                    {boughtCard}
                  </details>
                </div>
              )
            ))}
        </section>
      </div>
    </div>
  );
}
