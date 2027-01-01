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
import { askBreeder } from "./ask";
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

type Case = Pick<InboxDetail, "id" | "state" | "events" | "assigned_to">;

/** The latest letter about the certificate that may have arrived, and when it was answered. */
function sent(
  item: Case,
  documentId: number,
  letter?: PaperLetter,
  since = 0,
): { event: InboxEvent; answered: string | null } | null {
  const event = item.events.findLast(
    (e) =>
      e.kind === "fraga" &&
      e.id > since &&
      e.detail?.new_paper_for === documentId &&
      e.detail.paper_letter === letter &&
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
  write: WriteLetter;
}) {
  const { t } = useTranslation();
  const env = useMode();
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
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
                text,
                env,
                null,
                "innehavaren",
                herd,
                null,
                documentId,
                { by_hand: true, ...(letter && { paper_letter: letter }) },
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
          key={text} // the rows are compared again: another letter
          text={onPaper(text, item.assigned_to?.name ?? "")}
          onDone={done}
        />
      )}
    </>
  );
}

/** Nothing is printed before the letter says where to answer: whoever gets it has no mail to reply to. */
function PrintLetter({ text, onDone }: { text: string; onDone: () => void }) {
  const { t } = useTranslation();
  const [letter, setLetter] = useState(text);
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
          onChange={(e) => setLetter(e.target.value)}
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
  const asked = sent(item, doc.id);
  const told = sent(item, doc.id, "vanta", since);
  const corrects = sent(item, doc.id, "ratta", since);
  const day = (e: { at: string }) => ({ date: formatDay(e.at, i18n.language) });
  // the wait is over, by an answer or because the handler has reached them otherwise
  const known =
    !holder || !!asked?.answered || (!!asked && item.state === "tagen");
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
  const last = (["vanta", "ratta", "klart"] as const)
    .map((letter) => sent(item, doc.id, letter)?.event)
    .filter((e) => !!e)
    .sort((a, b) => b.id - a.id)[0];
  const herd = last?.detail?.herd;
  if (!last || typeof herd !== "string") return null;
  const values = { herd, date: formatDay(last.at, i18n.language) };
  return (
    <section className={styles.differsNext}>
      <h3 className={styles.cardTitle}>
        {t("queueDetail.paperWaits.has.title2", values)}
      </h3>
      {last.detail?.paper_letter === "klart" ? (
        <p className={styles.note}>
          {t("queueDetail.paperWaits.right.told", values)}
        </p>
      ) : (
        <>
          <p>{t("queueDetail.paperWaits.right.why")}</p>
          <Letter
            item={item}
            documentId={doc.id}
            herd={herd}
            mail={!last.detail?.by_hand}
            label={t("queueDetail.paperWaits.right.write")}
            primary={false}
            text={itWasRight(doc.individual ?? "")}
            letter="klart"
            write={write}
          />
        </>
      )}
    </section>
  );
}
