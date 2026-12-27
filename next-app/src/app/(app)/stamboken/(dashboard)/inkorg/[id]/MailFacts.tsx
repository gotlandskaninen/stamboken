import Link from "next/link";
import type { TFunction } from "i18next";
import { formatTime } from "@/lib/inkorg";
import {
  answerMovedTo,
  stateLabel,
  type InboxDetail,
  type InboxEvent,
  type ItemMail,
} from "../lib";
import styles from "../inkorg.module.css";

type MailProps = { item: InboxDetail; paneT?: TFunction };

const MAIL_STATUS: Record<string, string> = {
  queued: "väntar i mejlkön",
  sending: "skickas",
  sent: "skickat",
  bounced: "studsade",
  failed: "kunde inte skickas",
  cancelled: "stoppades",
  logged: "loggat, inte skickat",
  blocked: "spärrat",
};

// What each mail Stamboken sends about an item tells (#450); a sale's answer by how the request ended.
const MAIL_KIND: Record<string, string> = {
  "inlasning.kvitto": "Kvitto på inskicket",
  "inlasning.klar": "Inskicket är klart",
  "inlasning.ofullstandig": "Något saknas i inskicket",
  "inlasning.paminnelse": "Påminnelse om det som saknas",
  "inlasning.kon": "Svar om könet",
  "forsaljning.skickad": "Försäljningsbegäran är skickad",
};

function mailText({ kind, sale }: ItemMail): string {
  if (kind === "forsaljning.svar")
    return sale === "avvisad"
      ? "Försäljningen är avvisad"
      : "Kaninen är registrerad i besättningen";
  return MAIL_KIND[kind] ?? kind;
}

/** The mails Stamboken sent about the item (#450): what, when and how far it got, never to whom. */
export function ItemMails({ mails }: { mails: ItemMail[] }) {
  if (!mails.length) return null;
  return (
    <section aria-label="Mejl från Stamboken" className={styles.history}>
      <h3 className="sb-h5">Mejl från Stamboken</h3>
      <ol>
        {mails.map((m, i) => (
          <li key={i}>
            {formatTime(m.at)} · {mailText(m)} · till{" "}
            {m.to === "sender" ? "avsändaren" : "köparen"} ·{" "}
            {MAIL_STATUS[m.status] ?? m.status}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Under the sender of a mail that someone who works in the queue forwarded (#601): who did. */
export function ForwardedBy({ item, paneT }: MailProps) {
  const arrived = item.events.find((e) => e.kind === "inkommen");
  if (!arrived?.detail?.forwarded) return null;
  // A deleted account leaves the event without a name.
  const name = arrived.user?.name;
  return (
    <>
      <br />
      <span className="sb-meta">
        {name
          ? (paneT?.("queueDetail.forwardedBy", { name }) ??
            `Vidarebefordrat av ${name}`)
          : (paneT?.("queueDetail.forwarded") ?? "Vidarebefordrat")}
      </span>
    </>
  );
}

/** Beside the sender address of a mail whose sender could not be confirmed. */
export function SenderUnconfirmed({ item, paneT }: MailProps) {
  if (item.sender_authenticated !== false) return null;
  return (
    <>
      {" "}
      <strong>
        {paneT?.("queueDetail.unverified") ?? "Avsändaren är inte bekräftad"}
      </strong>
      <br />
      <span className="sb-meta">
        {paneT?.("queueDetail.noEmail") ?? "Inget mejl skickas till adressen."}
      </span>
    </>
  );
}

/** Files omitted from one incoming email, including older events that only kept names. */
export function skippedFiles({ kind, detail }: InboxEvent): string[] {
  if (kind !== "inkommen" && kind !== "svar") return [];
  if (Array.isArray(detail?.not_saved_reasons))
    return detail.not_saved_reasons.map(
      ({ name, reason }) => `${name} – ${reason}`,
    );
  return Array.isArray(detail?.not_saved) ? detail.not_saved : [];
}

/** `newTab` where a form may be half typed: following a link in the same tab would drop it. */
export function RabbitLinks({
  numbers,
  newTab,
}: {
  numbers: string[];
  newTab?: boolean;
}) {
  return numbers.map((number) => (
    <div key={number}>
      <Link
        href={`/stamboken/individ/${encodeURIComponent(number)}`}
        {...(newTab && { target: "_blank", rel: "noopener" })}
      >
        {number}
      </Link>
    </div>
  ));
}

export function RelatedCase({
  item,
  paneT,
  newTab,
}: MailProps & { newTab?: boolean }) {
  const maybe = item.events.find((e) => e.kind === "inkommen")?.detail
    ?.maybe_item;
  // the messages say it, with the button that moves the answer there (#412)
  return typeof maybe === "number" &&
    !item.answer_to &&
    answerMovedTo(item) === null ? (
    <>
      <dt>{paneT?.("queueDetail.related") ?? "Gäller kanske"}</dt>
      <dd>
        <Link
          prefetch={false}
          href={`/stamboken/inkorg/${maybe}`}
          {...(newTab && { target: "_blank", rel: "noopener" })}
        >
          {paneT?.("queueDetail.caseNumber", { id: maybe }) ??
            `Ärende ${maybe}`}
        </Link>
      </dd>
    </>
  ) : null;
}

/** #406: the replies that could not be put on this case: read them before asking again. */
export function MaybeReplies({
  item,
  paneT,
  newTab,
}: MailProps & { newTab?: boolean }) {
  const replies = item.maybe_replies ?? [];
  if (!replies.length) return null;
  return (
    <>
      <dt>{paneT?.("queueDetail.maybeReply") ?? "Kanske ett svar"}</dt>
      <dd>
        {replies.map((r) => (
          <div key={r.id}>
            <Link
              prefetch={false}
              href={`/stamboken/inkorg/${r.id}`}
              {...(newTab && { target: "_blank", rel: "noopener" })}
            >
              {paneT?.("queueDetail.caseNumber", { id: r.id }) ??
                `Ärende ${r.id}`}
            </Link>
            {` · ${stateLabel(r.state, paneT)}`}
            {r.unverified &&
              ` · ${paneT?.("queueDetail.unverified") ?? "Avsändaren är inte bekräftad"}`}
          </div>
        ))}
      </dd>
    </>
  );
}

export function MailFacts({ item }: { item: InboxDetail }) {
  const mentioned = item.mentioned_individuals ?? [];
  const notSaved = item.events.flatMap(skippedFiles);
  return (
    <>
      {mentioned.length > 0 && (
        <>
          <dt>Nämnda kaniner</dt>
          <dd>
            <RabbitLinks numbers={mentioned} newTab />
          </dd>
        </>
      )}
      <RelatedCase item={item} newTab />
      <MaybeReplies item={item} newTab />
      {notSaved.length > 0 && (
        <>
          <dt>Sparades inte</dt>
          <dd>
            {notSaved.map((file, index) => (
              <div key={index} data-tyck-till="dolj">
                {file}
              </div>
            ))}
          </dd>
        </>
      )}
    </>
  );
}
