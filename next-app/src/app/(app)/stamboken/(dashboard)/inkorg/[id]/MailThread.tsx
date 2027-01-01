import CallReceivedOutlined from "@mui/icons-material/CallReceivedOutlined";
import SendOutlined from "@mui/icons-material/SendOutlined";
import StickyNote2Outlined from "@mui/icons-material/StickyNote2Outlined";
import type { TFunction } from "i18next";
import Link from "next/link";
import type { ReactNode } from "react";
import { formatDay, formatDayTime } from "@/lib/inkorg";
import {
  answerMovedTo,
  stateLabel,
  senderText,
  type InboxDetail,
  type InboxEvent,
} from "../lib";
import { UndoMove } from "../MoveAnswer";
import styles from "../inkorg.module.css";

type Reader = { t: TFunction; lang: string };

/** The mail never reached anyone: nobody has the question. */
const LOST = ["bounced", "failed", "cancelled", "blocked"];
export const lost = (mail: InboxEvent["mail"]) =>
  !!mail && LOST.includes(mail.status) && !mail.reached;
/** #879: the one who has a sold rabbit is only told to wait, or that the certificate was right. */
const wantsAnswer = (e: InboxEvent) =>
  !["vanta", "klart"].includes(e.detail?.paper_letter as string);
/** "Något saknas": what the sender was asked to send is their message too. */
const askedForRest = (e: InboxEvent) =>
  e.kind === "lage" &&
  e.detail?.to === "ofullstandig" &&
  typeof e.detail.note === "string";
const ICON = {
  in: CallReceivedOutlined,
  out: SendOutlined,
  note: StickyNote2Outlined,
};

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Whom a question went to, by role: the sender, genbanksansvarig, or the holder of the herd asked. */
function askedRole(item: InboxDetail, e: InboxEvent, t: TFunction) {
  if (e.detail?.to === "avsandaren") return t("queueDetail.toSender");
  if (e.detail?.to === "genbanksansvarig") return t("queueDetail.toManagers");
  const herd = e.detail?.herd ?? e.mail?.herd;
  if (!herd) return t("queueDetail.toHolder");
  const breeder = item.documents?.some((d) => d.breeder_herd === herd);
  return t(`queueDetail.${breeder ? "toBreederOf" : "toHolderOf"}`, { herd });
}

/** Whom a question went to, by name where the mail or the case has it. */
const askedName = (item: InboxDetail, e: InboxEvent) =>
  e.mail?.name ??
  (e.detail?.to === "avsandaren" ? (item.sender?.name ?? null) : null);

/**
 * What a waiting case waits for (#758): `badge` in short, `who` and since when, or a `note` when no question has
 * reached anyone. `full` is the same in one sentence. Null when it does not wait.
 */
export function waitFacts(item: InboxDetail, { t, lang }: Reader) {
  const facts = (
    kind: string,
    who: string | null,
    {
      role,
      note,
      from = item.state_changed_at,
    }: { role?: string; note?: string; from?: string } = {},
    since = formatDay(from, lang),
  ) => ({
    badge: t(`queueDetail.wait.${kind}.badge`),
    who,
    role: role ?? null,
    since,
    note: note ?? null,
    full: note
      ? `${t(`queueDetail.wait.${kind}.bare`, { since })} ${note}`
      : t(`queueDetail.wait.${kind}.${who ? "full" : "bare"}`, {
          who: role ? `${who} (${role})` : who,
          since,
        }),
  });
  if (item.state === "vantar_foralder") return facts("parent", null);
  if (item.state === "hos_genbanksansvarig")
    return facts("manager", item.genebank_managers?.join(", ") || null);
  if (item.state === "ofullstandig") {
    const asked = item.events.findLast(
      (e) => e.kind === "lage" && e.detail?.to === "ofullstandig",
    );
    const told = item.mails?.some(
      (m) => m.event === asked?.id && !LOST.includes(m.status),
    );
    return told
      ? facts("rest", senderText(item) ?? t("queueDetail.toSender"))
      : facts("rest", null, { note: t("queueDetail.wait.notTold") });
  }
  if (item.state !== "vantar_uppfodare") return null;
  if (item.waits_for_sales || item.waiting_on?.to === "saljaren")
    return facts(
      "sale",
      item.waiting_on?.to === "genbanksansvarig"
        ? t("queueDetail.toManagers")
        : item.waiting_on?.herd
          ? t("queueDetail.sellerOf", { herd: item.waiting_on.herd })
          : null,
    );
  // the question that began the wait, and those sent since
  const asked = item.events.filter((e) => e.kind === "fraga" && wantsAnswer(e));
  const began = asked.findLastIndex((e) => !e.detail?.further);
  const waits = asked.slice(Math.max(began, 0));
  const first = waits.find((e) => !lost(e.mail));
  if (!first)
    return facts("answer", null, {
      note: t(`queueDetail.wait.${waits.length ? "lost" : "notAsked"}`),
    });
  const name = askedName(item, first);
  const role = askedRole(item, first, t);
  // one asked later has not had it since the wait began
  const from = first === waits[0] ? undefined : first.at;
  return name
    ? facts("answer", name, { role, from })
    : facts("answer", role, { from });
}

type Message = {
  id: number;
  way: "in" | "out" | "note";
  title: string;
  at: string | null;
  /** The role, and what else the line under the title says. */
  about: (string | null)[];
  subject?: unknown;
  text?: unknown;
  badge?: { tone: "done" | "waits" | "lost"; text: string; why?: string };
  /** An answer moved in from a case of its own (#412), whose text is still there to move back. */
  moved?: boolean;
  movedFrom?: number;
  /** Nobody has checked who wrote it. */
  unverified?: boolean;
};

function messagesOf(
  item: InboxDetail,
  userId: number,
  { t, lang }: Reader,
): Message[] {
  const say = (key: string, values?: Record<string, unknown>) =>
    t(`queueDetail.message.${key}`, values);
  const arrived = item.events.find((e) => e.kind === "inkommen");
  const exchange = item.events.filter(
    (e) => ["fraga", "svar", "anteckning"].includes(e.kind) || askedForRest(e),
  );
  const questions = exchange.filter((e) => e.kind === "fraga");
  const sender = senderText(item);
  const by = (e: InboxEvent) =>
    e.user?.id === userId ? say("you") : (e.user?.name ?? say("someone"));

  // Answered: a reply to this question's mail, or, for a question to the sender (or one from before #377, without
  // `to`), a reply found by the case number alone (no `question` at all) before the next question, or the sender's own
  // text (`uploader`) before the next question to them: the sender has the case number from the receipt, the breeder
  // and the managers answer the question's mail.
  const answers = (e: InboxEvent) => {
    const next = exchange.slice(exchange.indexOf(e) + 1);
    const end = next.findIndex((n) => n.kind === "fraga");
    const again = next.findIndex((n) => n.detail?.to === "avsandaren");
    const own = again < 0 ? next : next.slice(0, again);
    return (
      exchange.some((n) => n.kind === "svar" && n.detail?.question === e.id) ||
      (!["innehavaren", "genbanksansvarig"].includes(e.detail?.to as string) &&
        ((end < 0 ? next : next.slice(0, end)).some(
          (n) => n.kind === "svar" && n.detail?.question === undefined,
        ) ||
          // a sex request keeps waiting for the answer to its question itself (_unanswered_sex)
          (item.ref_type !== "kon" &&
            own.some((n) => n.detail?.uploader && !n.detail.question))))
    );
  };
  const badge = (e: InboxEvent): Message["badge"] => {
    const status = e.mail?.reached ?? e.mail?.status;
    const why =
      e.mail?.reached && LOST.includes(e.mail.status)
        ? say("partly")
        : undefined;
    if (answers(e)) return { tone: "done", text: say("answered") };
    if (lost(e.mail))
      return {
        tone: "lost",
        text: say("notSent"),
        why: say(`why.${status}`),
      };
    if (e.detail?.by_hand && !wantsAnswer(e)) return undefined;
    if (status === "queued" || status === "sending")
      return { tone: "waits", text: say("soon"), why };
    if (status === "logged") return { tone: "waits", text: say("logged"), why };
    if (!wantsAnswer(e)) return { tone: "waits", text: say("wasSent"), why };
    return {
      tone: "waits",
      text: say(status ? "noAnswer" : "noAnswerYet"),
      why,
    };
  };

  const first: Message = {
    id: 0,
    way: "in",
    title: sender ? say("arrived", { name: sender }) : say("arrivedUnknown"),
    at: arrived?.at || item.received_at || null,
    about: [sender && capital(t("queueDetail.toSender"))],
    // the pane beside the list has the subject as its heading
    subject: arrived?.detail?.subject,
    text: item.message,
  };
  const rest = exchange.map((e): Message => {
    if (e.kind === "anteckning") {
      const about = e.detail?.about;
      return {
        id: e.id,
        way: "note",
        // a question to a colleague (#409) says whom, not "a note"
        title: say(
          e.detail?.answers
            ? "colleagueAnswer"
            : e.to
              ? "askedColleague"
              : "note",
          { name: by(e), to: e.to },
        ),
        at: e.at,
        about: [
          say("private"),
          about === "avsandaren" || about === "innehavaren"
            ? t(`inboxNote.concerns.${about}`, { herd: e.detail?.herd })
            : null,
        ],
        text: e.detail?.anteckning,
      };
    }
    if (e.kind === "svar") {
      const asked = questions.find((q) => q.id === e.detail?.question);
      // Moved in by a handler (#412): nobody has checked that the one asked wrote it.
      const moved = e.detail?.moved_from !== undefined;
      const name =
        (e.detail?.unverified ? null : e.from) ??
        (!moved &&
          asked &&
          (askedName(item, asked) ?? capital(askedRole(item, asked, t))));
      const to =
        asked?.user && (asked.user.id === userId ? say("me") : asked.user.name);
      return {
        id: e.id,
        way: "in",
        title: !name
          ? say("answerUnknown")
          : to
            ? say("answer", { name, to })
            : say("arrived", { name }),
        // moved in: when it was written, not when it was moved
        at:
          typeof e.detail?.received_at === "string"
            ? e.detail.received_at
            : e.at,
        about: [
          !moved && asked && (e.from || askedName(item, asked))
            ? capital(askedRole(item, asked, t))
            : null,
          // which question, when there is more than one to choose between
          asked && questions.length > 1
            ? say("toQuestion", { date: formatDay(asked.at, lang) })
            : null,
          moved && e.detail?.unknown_sender
            ? t("queueDetail.move.unknown")
            : null,
          moved && e.detail?.unverified ? t("queueDetail.unverified") : null,
          moved && e.detail?.forwarded ? t("queueDetail.forwarded") : null,
        ],
        moved: moved && typeof e.detail?.text === "string",
        unverified: moved && Boolean(e.detail?.unverified),
        movedFrom: e.detail?.moved_from as number | undefined,
        subject: e.detail?.subject,
        text: e.detail?.text,
      };
    }
    if (askedForRest(e)) {
      const status = item.mails?.find((m) => m.event === e.id)?.status;
      // an old mail's row is purged before the note: then nothing is known of it
      const missed = status
        ? LOST.includes(status)
        : item.state === "ofullstandig";
      return {
        id: e.id,
        way: "out",
        title: say("sent", {
          name: by(e),
          to: sender ?? t("queueDetail.toSender"),
        }),
        at: e.at,
        about: [capital(t("queueDetail.toSender")), say("rest")],
        text: e.detail?.note,
        badge: missed
          ? {
              tone: "lost",
              text: say("notSent"),
              why: say(`why.${status ?? "nobody"}`),
            }
          : status
            ? {
                tone: "waits",
                text: say(
                  ["queued", "sending"].includes(status) ? "soon" : "wasSent",
                ),
              }
            : undefined,
      };
    }
    const name = askedName(item, e);
    const role = askedRole(item, e, t);
    return {
      id: e.id,
      way: "out",
      title: say(e.detail?.by_hand ? "byHand" : "sent", {
        name: by(e),
        to: name ?? role,
      }),
      at: e.at,
      about: [name && capital(role), e.detail?.crop ? say("part") : null],
      text: e.detail?.text ?? "", // a purged question keeps its place without the text
      badge: badge(e),
    };
  });
  return [
    // A sex request's message is its reason, shown as "Varför?" (#682).
    ...(item.ref_type !== "kon" && (first.subject || first.text)
      ? [first]
      : []),
    ...rest,
  ];
}

/** #406: the replies that could not be put on this case, beside what it waits for: read them before asking again. */
function MaybeReplies({ item, t }: { item: InboxDetail; t: TFunction }) {
  return item.maybe_replies?.map((r) => (
    <p key={r.id} data-keep={r.unverified || undefined}>
      <strong>{t("queueDetail.maybeReply")}:</strong>{" "}
      <Link
        prefetch={false}
        href={`/stamboken/inkorg/${r.id}`}
        className="sb-link"
      >
        {t("queueDetail.move.case", { id: r.id })}
      </Link>
      {` · ${stateLabel(r.state, t)}`}
      {r.unverified && ` · ${t("queueDetail.unverified")}`}
    </p>
  ));
}

/**
 * Who has written what to whom, and what the case waits for (#758); `children`, the buttons to write more, stand under
 * the last message.
 */
export function MailThread({
  item,
  userId,
  t,
  lang,
  pane,
  folded,
  onFold,
  children,
}: {
  item: InboxDetail;
  userId: number;
  /** In the pane beside the list, whose heading is the subject. */
  pane?: boolean;
  /** #787: while the certificate is worked on the latest message is one line, and `onFold` shows them all. */
  folded?: boolean;
  onFold?: () => void;
  children?: ReactNode;
} & Reader) {
  const messages = messagesOf(item, userId, { t, lang });
  const wait = waitFacts(item, { t, lang });
  const movedTo = answerMovedTo(item);
  const replies = item.maybe_replies?.length ? item.maybe_replies : null;
  if (!messages.length && !wait && !children && !replies && movedTo === null)
    return null;
  const Heading = pane ? "h3" : "h2";
  const latest = messages.at(-1);
  const lostMail = messages.findLast((m) => m.badge?.tone === "lost");
  return (
    <section
      aria-label={t("queueDetail.messages")}
      data-folded={folded}
      className={`${styles.thread} ${pane ? styles.caseMail : `sb-card ${styles.card} ${styles.mailThread}`}`}
    >
      {wait && (
        <p className={styles.waitLine} data-keep={!!wait.note || undefined}>
          <span className="sb-badge" data-tone="waits">
            {wait.badge}
          </span>{" "}
          <span data-tyck-till="dolj">
            {wait.who && <strong>{capital(wait.who)}</strong>}
            {wait.role && <span className={styles.muted}> ({wait.role})</span>}
            {wait.who && ", "}
            {t(`queueDetail.wait.${wait.who ? "since" : "sinceFirst"}`, {
              since: wait.since,
            })}
            {wait.note && `. ${wait.note}`}
          </span>
        </p>
      )}
      <MaybeReplies item={item} t={t} />
      {onFold && (
        <div className={styles.foldLine}>
          {folded &&
            (latest ? (
              <p data-tyck-till="dolj">
                <strong>{latest.title}</strong>{" "}
                {
                  [latest.text, latest.subject].find(
                    (said) => typeof said === "string" && said,
                  ) as string | undefined
                }
              </p>
            ) : (
              <p>{t("queueDetail.noMessages")}</p>
            ))}
          {folded && lostMail && (
            <span data-tyck-till="dolj">
              {lostMail !== latest && `${lostMail.title}: `}
              <span className="sb-badge" data-tone="lost">
                {lostMail.badge?.text}
              </span>
            </span>
          )}
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            aria-expanded={!folded}
            onClick={onFold}
          >
            {t(`queueDetail.fold.${folded ? "showMessages" : "hideMessages"}`)}
          </button>
        </div>
      )}
      {/* #868: in the pane it is the messages that are cut, not the buttons under them */}
      <div
        className={styles.messages}
        data-cuts={pane && !item.answer_to ? "latest" : undefined}
      >
        {(folded ? [] : messages).map((m) => {
          const Icon = ICON[m.way];
          return (
            <article key={m.id} data-way={m.way} data-tyck-till="dolj">
              <Heading className={styles.messageTitle}>
                <Icon aria-hidden="true" fontSize="small" />
                {m.title}
              </Heading>
              <p
                className={styles.messageAbout}
                data-keep={m.unverified || undefined}
              >
                {m.movedFrom !== undefined && (
                  <>
                    {t("queueDetail.move.movedFrom")}{" "}
                    <Link
                      prefetch={false}
                      href={`/stamboken/inkorg/${m.movedFrom}`}
                      className="sb-link"
                    >
                      {t("queueDetail.move.case", { id: m.movedFrom })}
                    </Link>
                    {" · "}
                  </>
                )}
                {[...m.about, m.at && formatDayTime(m.at, lang)]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {!(pane && m.id === 0) && typeof m.subject === "string" && (
                <p>
                  {t("queueDetail.subject")}: {m.subject}
                </p>
              )}
              {typeof m.text === "string" && m.text && (
                <p className={styles.messageText}>{m.text}</p>
              )}
              {m.badge && (
                <p
                  className={styles.messageState}
                  data-keep={
                    m.badge.tone === "lost" || !!m.badge.why || undefined
                  }
                >
                  <span className="sb-badge" data-tone={m.badge.tone}>
                    {m.badge.text}
                  </span>{" "}
                  {m.badge.why}
                </p>
              )}
              {m.moved && item.note_choices && (
                <p className={styles.messageState} data-keep>
                  <UndoMove itemId={item.id} eventId={m.id} />
                </p>
              )}
            </article>
          );
        })}
      </div>
      {movedTo !== null && (
        <p>
          {t(
            `queueDetail.move.${item.kind === "upload" ? "photoMoved" : "moved"}`,
          )}{" "}
          <Link
            prefetch={false}
            href={`/stamboken/inkorg/${movedTo}`}
            className="sb-link"
          >
            {t("queueDetail.move.case", { id: movedTo })}
          </Link>
          . {t("queueDetail.move.undoThere")}
        </p>
      )}
      {!messages.length && !folded && movedTo === null && (
        <p className={styles.muted}>{t("queueDetail.noMessages")}</p>
      )}
      {children && (
        <div className={styles.messageActions} data-keep>
          {children}
        </div>
      )}
    </section>
  );
}
