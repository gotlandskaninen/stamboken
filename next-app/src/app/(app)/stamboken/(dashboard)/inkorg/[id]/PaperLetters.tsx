"use client";

import {
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { formatDay } from "@/lib/inkorg";
import { useMode } from "@/lib/mode-context";
import type { InboxDetail, InboxDocument, InboxEvent } from "../lib";
import styles from "../inkorg.module.css";
import { askBreeder, type SeenPaper } from "./ask";
import {
  correctIt,
  itWasRight,
  onPaper,
  waitWithIt,
  whatIsRight,
  type PaperLetter,
  type WrongRow,
} from "./letter";
import { lost } from "./MailThread";

/** The letter as a form, which mails it (AskBreeder). */
export type WriteLetter = (
  text: string,
  herd: string | null,
  onDone: () => void,
  letter?: PaperLetter,
) => ReactNode;

type Case = Pick<InboxDetail, "id" | "state" | "events" | "assigned_to"> & {
  documents?: Pick<InboxDocument, "id" | "individual">[];
};

/** #879: what the letters about a waiting certificate are written from: the API refuses them once it has changed. */
export const seenPaper = (
  waits: InboxDocument["paper_waits"],
): SeenPaper | undefined =>
  waits && !waits.settled
    ? {
        event: waits.event,
        rows: Object.fromEntries(
          Object.entries(waits.rows).map(([key, row]) => [
            key,
            row?.registry ?? null,
          ]),
        ),
      }
    : undefined;

/** The rows a letter was about. */
const asOf = (e: InboxEvent) =>
  (e.detail?.seen_paper as SeenPaper | undefined)?.rows ?? {};

/**
 * The latest letter to the herd about one of the photos that may have arrived, and when it was answered. With `rows`
 * only one that was about all of them.
 */
function sent(
  item: Case,
  documentIds: number[],
  herd: string | null | undefined,
  letter?: PaperLetter,
  since = 0,
  rows: string[] = [],
): { event: InboxEvent; answered: string | null } | null {
  const event = item.events.findLast(
    (e) =>
      e.kind === "fraga" &&
      e.id > since &&
      documentIds.includes(e.detail?.new_paper_for as number) &&
      e.detail?.herd === herd &&
      e.detail?.paper_letter === letter &&
      rows.every((key) => key in asOf(e)) &&
      !lost(e.mail),
  );
  const answer =
    event &&
    item.events.findLast(
      (e) => e.kind === "svar" && e.detail?.question === event.id,
    );
  return event ? { event, answered: answer?.at ?? null } : null;
}

/** One letter to a herd's holder: a mail, or for one without an address (#850) on paper and noted in the case. */
export function Letter({
  item,
  documentId,
  herd,
  mail,
  label,
  primary,
  text,
  letter,
  seen,
  write,
}: {
  item: Case;
  documentId: number;
  herd: string;
  mail: boolean;
  /** The button that opens the mail. */
  label: string;
  primary: boolean;
  text: string;
  letter?: PaperLetter;
  seen?: SeenPaper;
  write: WriteLetter;
}) {
  const { t } = useTranslation();
  const env = useMode();
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const paper = onPaper(text, item.assigned_to?.name ?? "");
  // as the handler has it in the form: that is what the case keeps
  const [edited, setEdited] = useState({ of: paper, letter: paper });
  const letterNow = edited.of === paper ? edited.letter : paper;
  const done = () => setWriting(false);
  const button = primary ? "sb-btn" : "sb-btn sb-btn-secondary";
  if (mail)
    return (
      <>
        <button
          type="button"
          className={button}
          aria-expanded={writing}
          onClick={() => setWriting(true)}
        >
          {label}
        </button>
        {writing && write(text, herd, done, letter)}
      </>
    );
  return (
    <>
      <p className={styles.note}>{t("queueDetail.paperWaits.noMail")}</p>
      <div className={styles.row}>
        <button
          type="button"
          className={button}
          aria-expanded={writing}
          onClick={() => setWriting(true)}
        >
          {t("queueDetail.paperWaits.print")}
        </button>
        <button
          type="button"
          className="sb-btn sb-btn-secondary"
          disabled={pending}
          onClick={() => {
            setError(null);
            start(async () => {
              const res = await askBreeder(
                item.id,
                letterNow,
                env,
                null,
                "innehavaren",
                herd,
                null,
                documentId,
                {
                  by_hand: true,
                  ...(letter && { paper_letter: letter }),
                  ...(seen && { seen_paper: seen }),
                },
              ).catch(() => null);
              if (!res) setError(t("queueDetail.paperWaits.noteLost"));
              else if (!res.ok) setError(res.problem.detail);
            });
          }}
        >
          {t("queueDetail.paperWaits.noted")}
        </button>
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {writing && (
        <PrintLetter
          letter={letterNow}
          onEdit={(now) => setEdited({ of: paper, letter: now })}
          onDone={done}
        />
      )}
    </>
  );
}

/** Nothing is printed before the letter says where to answer: whoever gets it has no mail to reply to. */
function PrintLetter({
  letter,
  onEdit,
  onDone,
}: {
  letter: string;
  onEdit: (letter: string) => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [contact, setContact] = useState("");
  const contactField = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<"contact" | "popup" | null>(null);
  const missing = problem === "contact";
  const errorId = useId();
  const print = (e: FormEvent) => {
    e.preventDefault();
    if (!contact.trim()) {
      setProblem("contact");
      contactField.current?.focus();
      return;
    }
    const page = window.open("", "_blank");
    if (!page) return setProblem("popup");
    page.document.title = t("queueDetail.paperWaits.printTitle");
    const body = page.document.createElement("div");
    body.textContent = `${letter}\n${contact.trim()}`;
    // not a style sheet: the page inherits our content security policy
    Object.assign(body.style, {
      whiteSpace: "pre-wrap",
      font: "12pt/1.5 sans-serif",
      maxWidth: "65ch",
      margin: "2cm auto",
    });
    page.document.body.append(body);
    page.print();
  };
  return (
    <form className={styles.ask} onSubmit={print} noValidate>
      <label className="sb-label">
        {t("queueDetail.paperWaits.printText")}
        <textarea
          className="sb-input"
          rows={10}
          value={letter}
          onChange={(e) => onEdit(e.target.value)}
        />
      </label>
      <label className="sb-label">
        {t("queueDetail.paperWaits.contact")}
        <input
          ref={contactField}
          className="sb-input"
          value={contact}
          onChange={(e) => {
            setContact(e.target.value);
            setProblem(null);
          }}
          aria-invalid={missing}
          aria-describedby={missing ? errorId : undefined}
          data-tyck-till="dolj"
        />
      </label>
      {problem && (
        <p id={errorId} role="alert" className={styles.error}>
          {t(`queueDetail.paperWaits.printProblem.${problem}`)}
        </p>
      )}
      <p className={styles.muted}>{t("queueDetail.paperWaits.thenNote")}</p>
      <div className={styles.row}>
        <button type="submit" className="sb-btn">
          {t("queueDetail.paperWaits.printNow")}
        </button>
        <button type="button" className="sb-btn sb-btn-ghost" onClick={onDone}>
          {t("queueDetail.ask.cancel")}
        </button>
      </div>
    </form>
  );
}

/**
 * #879: the rabbit is sold. The breeder, who knows, is asked what is right; the one who has the original is told to
 * wait, and what to correct once the breeder has answered. Neither letter names the other.
 */
export function PaperLetters({
  item,
  doc,
  rows,
  write,
}: {
  item: Case;
  doc: InboxDocument & {
    paper_waits: NonNullable<InboxDocument["paper_waits"]>;
  };
  rows: WrongRow[];
  /** Left out when this handler may not ask now. */
  write?: WriteLetter;
}) {
  const { t, i18n } = useTranslation();
  const say = (key: string, values?: Record<string, unknown>) =>
    t(`queueDetail.paperWaits.${key}`, values);
  const { holder, holder_mail, sold, event: since } = doc.paper_waits;
  if (!sold) return null;
  const number = doc.individual ?? "";
  const seen = seenPaper(doc.paper_waits);
  // the breeder's answer about the first photo holds for a later one of the same certificate
  const photos = [
    doc.id,
    ...(item.documents ?? [])
      .filter((d) => d.individual === doc.individual)
      .map((d) => d.id),
  ];
  const asked = sent(
    item,
    photos,
    holder,
    undefined,
    0,
    Object.keys(doc.paper_waits.rows),
  );
  const told = sent(item, [doc.id], sold.herd, "vanta", since);
  const corrects = sent(item, [doc.id], sold.herd, "ratta", since);
  const day = (e: { at: string }) => ({ date: formatDay(e.at, i18n.language) });
  // the wait is over, by an answer or because the handler has reached them otherwise
  const known =
    !holder ||
    !!corrects ||
    !!asked?.answered ||
    (!!asked && item.state === "tagen");
  const buyer = !sold.outside
    ? "we"
    : sold.herd === holder
      ? "breeder"
      : "seller";
  const note = (text: string | null) =>
    text && <p className={styles.note}>{text}</p>;
  const answered = (at: string) => say("answered", day({ at }));
  return (
    <>
      {holder && (
        <section className={styles.differsNext}>
          <h3 className={styles.cardTitle}>
            {say("breeder.title", { herd: holder })}
          </h3>
          {!asked && <p className={styles.muted}>{say("breeder.why")}</p>}
          {note(
            asked &&
              (asked.answered
                ? answered(asked.answered)
                : say("breeder.asked", day(asked.event))),
          )}
          {write && !asked?.answered && (
            <Letter
              item={item}
              documentId={doc.id}
              herd={holder}
              mail={!!holder_mail}
              label={say("breeder.write")}
              primary={!asked}
              text={whatIsRight(number, rows, buyer)}
              seen={seen}
              write={write}
            />
          )}
        </section>
      )}
      <section className={styles.differsNext}>
        <h3 className={styles.cardTitle}>
          {say(sold.outside || !sold.herd ? "has.outside" : "has.title", {
            herd: sold.herd,
          })}
        </h3>
        {sold.outside ? (
          note(
            say(buyer === "breeder" ? "has.byBreeder" : "has.bySeller", {
              herd: sold.herd,
            }),
          )
        ) : (
          <>
            {!told && !corrects && (
              <p className={styles.muted}>{say("has.why")}</p>
            )}
            {note(
              corrects
                ? corrects.answered
                  ? answered(corrects.answered)
                  : say("has.corrects", day(corrects.event))
                : told &&
                    (told.answered
                      ? answered(told.answered)
                      : say("has.told", day(told.event))),
            )}
            {write &&
              sold.herd &&
              (known ? (
                <Letter
                  key="ratta"
                  item={item}
                  documentId={doc.id}
                  herd={sold.herd}
                  mail={sold.mail}
                  label={say("has.writeCorrect")}
                  primary={!corrects}
                  text={correctIt(number, rows)}
                  letter="ratta"
                  seen={seen}
                  write={write}
                />
              ) : (
                !told && (
                  <Letter
                    key="vanta"
                    item={item}
                    documentId={doc.id}
                    herd={sold.herd}
                    mail={sold.mail}
                    label={say("has.writeWait")}
                    primary={false}
                    text={waitWithIt(number, rows)}
                    letter="vanta"
                    seen={seen}
                    write={write}
                  />
                )
              ))}
          </>
        )}
        <p className={styles.muted}>{say("has.gone")}</p>
      </section>
    </>
  );
}

/** #879: the certificate was right after all, and the one who was told to wait with it does not know. */
export function TellItWasRight({
  item,
  doc,
  write,
}: {
  item: Case;
  doc: InboxDocument;
  write: WriteLetter;
}) {
  const { t, i18n } = useTranslation();
  const told = doc.holder_told;
  if (!told) return null;
  const values = { herd: told.herd, date: formatDay(told.at, i18n.language) };
  return (
    <section className={styles.differsNext}>
      <h3 className={styles.cardTitle}>
        {t("queueDetail.paperWaits.has.title2", values)}
      </h3>
      {told.letter === "klart" ? (
        <p className={styles.note}>
          {t("queueDetail.paperWaits.right.told", values)}
        </p>
      ) : (
        <>
          <p>{t("queueDetail.paperWaits.right.why")}</p>
          <Letter
            item={item}
            documentId={doc.id}
            herd={told.herd}
            mail={told.mail}
            label={t("queueDetail.paperWaits.right.write")}
            primary={false}
            text={itWasRight(doc.individual ?? "", told.letter === "ratta")}
            letter="klart"
            write={write}
          />
        </>
      )}
    </section>
  );
}
