import Link from "next/link";
import type { TFunction } from "i18next";
import { formatTime } from "@/lib/inkorg";
import {
  STATE_LABEL,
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

/** A question's line: who it went to, by whom, how far the mail got, and whether an answer came. */
function questionMeta(
  e: InboxEvent,
  answered: boolean,
  paneT?: TFunction,
): { to: string; meta: string } {
  const sent = e.mail;
  const name = sent?.name ?? null;
  // The sender and the managers are named by their role; the holder by the herd asked.
  const role =
    e.detail?.to === "avsandaren"
      ? (paneT?.("queueDetail.toSender") ?? "avsändaren")
      : e.detail?.to === "genbanksansvarig"
        ? (paneT?.("queueDetail.toManagers") ?? "genbanksansvarig")
        : null;
  const to = role
    ? [role, name].filter(Boolean).join(", ")
    : `${name ?? paneT?.("queueDetail.toHolder") ?? "innehavaren"}${sent?.herd ? ` (${sent.herd})` : ""}`;
  const status = sent
    ? (paneT?.(`queueDetail.mailStatus.${sent.status}`) ??
      MAIL_STATUS[sent.status] ??
      sent.status)
    : null;
  const meta = [
    e.user?.name,
    status,
    answered ? null : (paneT?.("queueDetail.noAnswer") ?? "inget svar ännu"),
  ]
    .filter(Boolean)
    .join(" · ");
  return { to, meta };
}

export function MailThread({ item, paneT }: MailProps) {
  const arrived = item.events.find((e) => e.kind === "inkommen");
  const mail = item.kind === "mail" || item.kind === "meddelande";
  const exchange = item.events.filter(
    (e) => e.kind === "fraga" || e.kind === "svar" || e.kind === "anteckning",
  );
  const messages = [
    {
      id: 0,
      label: mail
        ? (paneT?.("queueDetail.mail") ?? "Mejl")
        : (paneT?.("queue.kinds.meddelande") ?? "Meddelande"),
      subject: paneT ? null : arrived?.detail?.subject,
      text: item.message,
      meta: null as string | null,
    },
    ...exchange.map((e, i) => {
      const date = formatTime(e.at);
      if (e.kind === "anteckning") {
        const about = e.detail?.about as string;
        const concerns =
          about === "innehavaren"
            ? `innehavaren av ${e.detail?.herd}`
            : about === "avsandaren"
              ? "avsändaren"
              : null;
        return {
          id: e.id,
          note: true,
          label:
            paneT?.("inboxNote.heading", { date }) ?? `Anteckning · ${date}`,
          subject: undefined,
          text: e.detail?.anteckning,
          meta:
            [
              e.user?.name,
              concerns &&
                (paneT?.(`inboxNote.concerns.${about}`, {
                  herd: e.detail?.herd,
                }) ??
                  `Gäller ${concerns}`),
            ]
              .filter(Boolean)
              .join(" · ") || null,
        };
      }
      if (e.kind === "svar")
        return {
          id: e.id,
          label: e.from
            ? (paneT?.("queueDetail.replyFrom", { name: e.from, date }) ??
              `Svar från ${e.from} · ${date}`)
            : (paneT?.("queueDetail.reply", { date }) ?? `Svar · ${date}`),
          subject: e.detail?.subject,
          text: e.detail?.text,
          meta: null,
        };
      // Answered: a reply to this question's mail, or, for a question to the
      // sender (or one from before #377, without `to`), a reply found by the
      // case number alone (no `question` at all) before the next question: the
      // sender has the case number from the receipt, the breeder and the
      // managers answer the question's mail.
      const next = exchange.slice(i + 1);
      const end = next.findIndex((n) => n.kind === "fraga");
      const answered =
        exchange.some(
          (n) => n.kind === "svar" && n.detail?.question === e.id,
        ) ||
        (!["innehavaren", "genbanksansvarig"].includes(
          e.detail?.to as string,
        ) &&
          (end < 0 ? next : next.slice(0, end)).some(
            (n) => n.kind === "svar" && n.detail?.question === undefined,
          ));
      const { to, meta } = questionMeta(e, answered, paneT);
      return {
        id: e.id,
        label:
          paneT?.("queueDetail.question", { to, date }) ??
          `Till ${to} · ${date}`,
        subject: undefined,
        // A purged question keeps its line without the text.
        text: e.detail?.text ?? "",
        meta,
      };
    }),
  ]
    // A sex request's message is its reason, shown as "Varför?" (#682).
    .filter((m) => !(m.id === 0 && item.ref_type === "kon"))
    .filter((m) => m.subject || m.text || m.meta);
  if (!messages.length) return null;
  const Heading = paneT ? "h3" : "h2";
  return (
    <section
      aria-label={paneT?.("queue.kinds.meddelande") ?? "Meddelande"}
      className={
        paneT ? styles.caseMail : `sb-card ${styles.card} ${styles.mailThread}`
      }
    >
      {messages.map(({ id, label, subject, text, meta, ...m }) => (
        <article
          key={id}
          data-tyck-till="dolj"
          className={"note" in m ? styles.note : undefined}
        >
          <Heading className={paneT ? undefined : styles.cardTitle}>
            {label}
          </Heading>
          {meta && <p className="sb-meta">{meta}</p>}
          {typeof subject === "string" && (
            <dl>
              <dt className="sb-meta">
                {paneT?.("queueDetail.subject") ?? "Ämne"}
              </dt>
              <dd className="sb-h5">{subject}</dd>
            </dl>
          )}
          {typeof text === "string" && <p>{text}</p>}
        </article>
      ))}
    </section>
  );
}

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
  return typeof maybe === "number" ? (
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
            {` · ${paneT?.(`queue.states.${r.state}`) ?? STATE_LABEL[r.state]}`}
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
