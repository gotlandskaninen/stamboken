"use client";

import Link from "next/link";
import { useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatTime } from "@/lib/inkorg";
import { AccountRef } from "./AccountRef";
import { AskedToLook } from "./AskedToLook";
import { FollowUp } from "./FollowUp";
import { JustOpened } from "./JustOpened";
import { ItemControls } from "./ItemControls";
import { AskForAttachment } from "./[id]/AskForAttachment";
import {
  RabbitLinks,
  RelatedCase,
  SenderUnconfirmed,
  ForwardedBy,
  skippedFiles,
} from "./[id]/MailFacts";
import { AskBreeder } from "./[id]/AskBreeder";
import { MailThread } from "./[id]/MailThread";
import { OtherCases } from "./[id]/OtherCases";
import { CasePhotos } from "./[id]/PhotoViewer";
import {
  CLOSED_STATES,
  handlerSent,
  itemActions,
  kindLabel,
  lacksRole,
  mayAsk,
  namesSender,
  queueStatus,
  askOf,
  lastAnswer,
  caseSort,
  queueSubject,
  queueWait,
  senderText,
  type InboxDetail,
  type QueueUser,
} from "./lib";
import styles from "./inkorg.module.css";
import { CaseView } from "./caseView";
import { SexCase } from "./SexCase";
import { CaseTask } from "./CaseTask";
import { HandbookLink } from "./HandbookLink";
import { WriteNote } from "./WriteNote";
import { MoveAnswer } from "./MoveAnswer";

/** A way to another case, disabled when there is none. */
function Step({ href, label }: { href: string | null; label: string }) {
  return href ? (
    <Link
      href={href}
      scroll={false}
      prefetch={false}
      className="sb-btn sb-btn-secondary"
    >
      {label}
    </Link>
  ) : (
    <button type="button" className="sb-btn sb-btn-secondary" disabled>
      {label}
    </button>
  );
}

export function CasePane({
  item,
  user,
  myGenebanks,
  backHref,
  nextHref,
  freeHref,
  now,
}: {
  item: InboxDetail;
  user: QueueUser;
  myGenebanks: number[] | null;
  backHref: string;
  nextHref: string | null;
  freeHref: string | null;
  now: number;
}) {
  const { t, i18n } = useTranslation();
  const view = useContext(CaseView);
  const [trips, setTrips] = useState(0); // back from the whole case
  const arrivalSubject = item.events.find((e) => e.kind === "inkommen")?.detail
    ?.subject;
  const subject = queueSubject(
    {
      kind: item.kind,
      sex_change: item.sex_change,
      ref_type: item.ref_type,
      rabbit_number: item.rabbit_number,
      herd: item.herd,
      documents: item.documents,
      subject:
        item.subject?.trim() ||
        (typeof arrivalSubject === "string" ? arrivalSubject : null),
    },
    t,
  );
  const skipped = item.events
    .map((event) => ({ event, files: skippedFiles(event) }))
    .filter(({ files }) => files.length > 0);
  const ask = askOf(item, user.id);
  const mentioned = item.mentioned_individuals ?? [];
  const noRole = lacksRole(user, item.genebank_id, myGenebanks);
  const asks = !noRole && mayAsk(item, user);
  // the breeder is filled in only when every photo that names one names the same, else the herd already asked
  const breeders = [
    ...new Set(item.documents.flatMap((d) => d.breeder_herd ?? [])),
  ];
  const canAsk =
    !noRole &&
    itemActions(item, user, myGenebanks).includes("ofullstandig") &&
    Boolean(item.sender || (item.sender_address && item.sender_authenticated));

  const thread = (
    <MailThread item={item} userId={user.id} t={t} lang={i18n.language} pane>
      {(asks || item.note_choices || item.answer_to) && (
        <>
          <MoveAnswer key={`move-${item.id}`} item={item} userId={user.id} />
          {asks && (
            <AskBreeder
              key={`ask-${item.id}-${item.genebank_id}`}
              itemId={item.id}
              userId={user.id}
              replyTo={item.reply_to ?? null}
              breederHerd={
                (breeders.length === 1 ? breeders[0] : null) ??
                item.waiting_on?.herd ??
                null
              }
              managers={item.can_ask_managers === true}
              genebank={item.genebank_id}
              // a part of the photo is framed where the photo is worked on
              documentId={null}
              crop={null}
              turn={null}
              onFrame={() => {}}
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
  );

  return (
    <article
      className={`sb-card ${styles.casePane}`}
      aria-labelledby="case-subject"
    >
      <Link
        href={backHref}
        scroll={false}
        prefetch={false}
        className={`sb-btn sb-btn-secondary ${styles.caseBack}`}
        onClick={(event) => {
          if (!view?.back()) return;
          event.preventDefault();
          setTrips((n) => n + 1);
        }}
      >
        {t("queueDetail.back")}
      </Link>
      <h2 id="case-subject">
        <span className={styles.caseNumber}>#{item.id}</span>{" "}
        {/* a mail's own subject may name a buyer */}
        <span
          data-tyck-till={
            item.subject?.trim() || arrivalSubject ? "dolj" : undefined
          }
        >
          {subject}
        </span>
      </h2>
      <div className={styles.caseStatus}>
        <span
          className={`sb-badge ${styles.stateBadge}`}
          data-state={item.state}
          data-waiting={item.waiting_on?.to}
          data-tyck-till={namesSender(item) ? "dolj" : undefined}
        >
          {queueStatus(item, user.id, t)}
        </span>
        {item.assigned_to ? (
          // Always a span: the "·" separators (.caseStatus span + span) count spans only.
          <span data-tyck-till={handlerSent(item) ? "dolj" : undefined}>
            {user.is_admin ? (
              <Link
                href={`/stamboken/admin/anvandare/${item.assigned_to.id}`}
                className="sb-link"
              >
                {t("queue.handler", { name: item.assigned_to.name })}
              </Link>
            ) : (
              t("queue.handler", { name: item.assigned_to.name })
            )}
          </span>
        ) : null}
        <span>
          {item.herd
            ? t("queueDetail.herd", { herd: item.herd })
            : t("queue.unknownHerd")}
        </span>
        <span>
          {t("queueDetail.elapsed", {
            age: queueWait(item.received_at, now, t),
          })}
        </span>
      </div>
      {item.sender_authenticated === false && (
        <p className={styles.opened}>
          <SenderUnconfirmed item={item} paneT={t} />
        </p>
      )}
      <JustOpened item={item} className={styles.opened} />
      <AskedToLook key={`asked-${item.id}`} item={item} userId={user.id} />
      <CaseTask item={item} user={user} myGenebanks={myGenebanks} />
      <div className={styles.caseActions}>
        <ItemControls
          item={item}
          user={user}
          myGenebanks={myGenebanks}
          // the answer is the step, and after it nothing is
          plain={ask !== null || lastAnswer(item, user.id)?.by === null}
        />
        {!CLOSED_STATES.includes(item.state) && (
          <FollowUp
            key={`remind-${item.id}`}
            item={item}
            mine={
              item.assigned_to?.id === user.id && Boolean(item.note_choices)
            }
          />
        )}
        <div className={styles.caseSteps}>
          <Step href={nextHref} label={t("queueDetail.next")} />
          <Step href={freeHref} label={t("queueDetail.nextFree")} />
        </div>
        <HandbookLink
          routine={item.documents.some((d) => d.paper_waits) ? "fel" : "arende"}
        />
      </div>
      {/* maybe an answer to another case (#412): what it says and where it belongs come before its photos */}
      {item.answer_to && thread}
      {/* #868: from 1100 px the photo stands beside the text, which is cut where the window ends */}
      <div
        className={styles.caseBody}
        data-photo={item.documents.length > 0 || undefined}
      >
        {item.documents.length > 0 && (
          <CasePhotos
            itemId={item.id}
            documents={item.documents}
            onOpen={view?.open}
            trips={trips}
          />
        )}
        <div className={styles.caseText} data-case-text>
          {skipped.map(({ event, files }) => (
            <section key={event.id} className={styles.caseSkipped} data-keep>
              <h3>
                {event.kind === "svar"
                  ? t("queueDetail.skippedReply", {
                      date: formatTime(event.at),
                    })
                  : t("queueDetail.skipped")}
              </h3>
              {files.map((file, i) => (
                <p key={i} data-tyck-till="dolj">
                  {file}
                </p>
              ))}
              {event.kind === "inkommen" && canAsk && (
                <AskForAttachment
                  key={`${user.id}-${item.id}`}
                  itemId={item.id}
                  userId={user.id}
                />
              )}
            </section>
          ))}
          <SexCase key={`${user.id}-${item.id}`} item={item} userId={user.id} />
          {!item.answer_to && thread}
          {mentioned.length > 0 && (
            <section className={styles.caseSection} data-cuts>
              <h3>{t("queueDetail.mentioned")}</h3>
              <RabbitLinks numbers={mentioned} newTab />
            </section>
          )}
          <section className={styles.caseSection} data-cuts>
            <h3>{t("queueDetail.about")}</h3>
            <dl className={styles.caseFacts}>
              <dt>{t("queueDetail.sender")}</dt>
              <dd data-tyck-till="dolj">
                {/* senderText shows item.sender's name first. */}
                {item.sender ? (
                  <AccountRef person={item.sender} user={user} />
                ) : (
                  senderText(item) || t("queue.unknownSender")
                )}
                <ForwardedBy item={item} paneT={t} />
              </dd>
              <dt>{t("queueDetail.kind")}</dt>
              <dd>
                {item.sex_change
                  ? t("sexCase.kind")
                  : caseSort(item)
                    ? t(`queue.cases.${item.ref_type}.kind`)
                    : t(`queue.kinds.${item.kind}`, {
                        defaultValue: kindLabel(item.kind),
                      })}
              </dd>
              <dt>{t("queueDetail.received")}</dt>
              <dd>{formatTime(item.received_at)}</dd>
              <RelatedCase item={item} paneT={t} newTab />
            </dl>
            <OtherCases item={item} user={user} paneT={t} />
            <Link href={`/stamboken/inkorg/${item.id}`} prefetch={false}>
              {t("queueDetail.registration")}
            </Link>
          </section>
        </div>
        {view && (
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.wholeCase}`}
            onClick={() => view.open()}
          >
            {t("queueDetail.wholeCase")}
          </button>
        )}
      </div>
    </article>
  );
}
