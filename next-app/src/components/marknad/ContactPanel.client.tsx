"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  confirmCode,
  contactDetails,
  currentAccount,
  sendReply,
} from "@/app/(app)/(public)/annonser/actions";
import {
  type Answer,
  type Listing,
  NOT_SENT,
  type Sender,
  type Viewer,
} from "@/lib/marknad";
import { Field, Trap } from "./Field";
import styles from "./marknad.module.css";

type Refusal = Extract<Answer, { ok: false }>;
const offline: Refusal = { ok: false, status: 0, error: NOT_SENT };

/** How the buyer reaches the seller: what may be done is `viewer`'s, decided on the server. */
export function ContactPanel({
  listingId,
  breed,
  audience,
  viewer,
  account,
  sender,
  canChangeEmail,
}: {
  listingId: number;
  breed: string;
  audience: Listing["audience"];
  viewer: Viewer;
  /** The account this form is shown to, sent along with the message. */
  account: string;
  /** Only for who is signed in. */
  sender: Sender | null;
  canChangeEmail: boolean;
}) {
  const router = useRouter();
  // here, not in the steps: what is written survives every step and refusal
  const [body, setBody] = useState("");
  const [email, setEmail] = useState("");
  const [trap, setTrap] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"form" | "code" | "sent">("form");
  const [sent, setSent] = useState({ messageId: 0, replyTo: "" });
  const [refused, setRefused] = useState<Refusal | null>(null);
  const [resent, setResent] = useState<string>(); // what to say after "igen"
  const [pending, startTransition] = useTransition();

  const stepStart = useRef<HTMLElement>(null);
  const shown = useRef({ step, resent });
  useEffect(() => {
    const before = shown.current;
    shown.current = { step, resent };
    if (before.step === step && (before.resent === resent || !resent)) return;
    if (refused) return; // the field in error takes focus, or the alert is read
    const start = stepStart.current;
    (start?.querySelector<HTMLElement>("input, textarea") ?? start)?.focus();
  }, [step, resent, refused]);

  async function refuse(answer: Refusal) {
    setRefused(answer);
    // only then: a page rendered again for an ad that is gone would take the message with it
    if (
      answer.status === 409 &&
      // unanswered: the server's sentence stays
      (await currentAccount().catch(() => account)) !== account
    ) {
      setStep("form");
      router.refresh();
    }
  }

  function act(action: () => Promise<void>) {
    setRefused(null);
    setResent(undefined);
    startTransition(async () => {
      try {
        await action();
      } catch {
        setRefused(offline); // a dropped connection, or a deploy in between
      }
    });
  }

  const send = () =>
    act(async () => {
      const answer = await sendReply(listingId, {
        konto: account,
        body,
        email,
        webbplats: trap,
      });
      if (!answer.ok) {
        if (answer.field === "body" || answer.field === "email")
          setStep("form");
        return refuse(answer);
      }
      setSent({ messageId: answer.message_id, replyTo: answer.reply_to });
      setCode("");
      // a dead or expired code gives a new message and a new mail; a live one is answered with the same
      if (step === "code")
        setResent(
          answer.message_id === sent.messageId
            ? "Koden i mejlet gäller fortfarande."
            : "Vi har mejlat en ny kod. Den gamla gäller inte längre.",
        );
      setStep(answer.code_required ? "code" : "sent");
    });

  const confirm = () =>
    act(async () => {
      const answer = await confirmCode(listingId, sent.messageId, code);
      if (!answer.ok) return refuse(answer);
      setStep("sent");
    });

  const errorOf = (field: string) =>
    refused?.field === field ? refused.error : undefined;
  const byButton = refused &&
    !["body", "email", "code"].includes(refused.field ?? "") && (
      <p role="alert" className={styles.error}>
        {refused.error}
      </p>
    );

  if (!viewer.may_contact) {
    const herds = audience === "besattning";
    const login = (
      <Link
        href={`/auth/sign-in?return_to=/annonser/${listingId}`}
        className={styles.link}
      >
        Logga in
      </Link>
    );
    const inactive = viewer.signed_in && !viewer.is_member && (
      <p>Ditt medlemskap är inte aktivt.</p>
    );
    return (
      <section className={`${styles.stack} ${styles.panel}`}>
        <h2 className={styles.h2}>
          {herds ? "Säljs till genbanksbesättningar" : "Säljs till medlemmar"}
        </h2>
        {herds ? (
          <>
            <p>
              Säljaren vill att kaninen kommer till en besättning som föder upp{" "}
              {breed}er åt genbanken.
            </p>
            <p>
              Vill du starta en besättning? Genbanksansvarig hjälper dig att
              hitta kaniner.
            </p>
          </>
        ) : (
          <p>
            Som medlem kan du kontakta säljaren. Du får också tidningen Koharen
            och hjälp av andra uppfödare.
          </p>
        )}
        <Link
          href={herds ? "/bli-genbanksbesattning" : "/ansok"}
          className={`sb-btn ${styles.button}`}
        >
          {herds ? "Så blir du en besättning" : "Bli medlem"}
        </Link>
        {!viewer.signed_in && (
          <div className={styles.row}>
            <p>{herds ? "Har du redan en besättning?" : "Redan medlem?"}</p>
            {login}
          </div>
        )}
        {inactive}
      </section>
    );
  }

  if (step === "sent")
    return (
      <section className={`${styles.stack} ${styles.receipt}`}>
        <h2
          className={styles.h2}
          tabIndex={-1}
          ref={(node) => {
            stepStart.current = node;
          }}
        >
          Meddelandet är skickat
        </h2>
        <p>Säljaren svarar till {sent.replyTo}.</p>
      </section>
    );

  if (step === "code")
    return (
      <form
        className={`${styles.stack} ${styles.panel}`}
        aria-labelledby="kod-rubrik"
        noValidate
        ref={(node) => {
          stepStart.current = node;
        }}
        onSubmit={(event) => {
          event.preventDefault();
          confirm();
        }}
      >
        <h2 className={styles.h2} id="kod-rubrik">
          Skriv koden
        </h2>
        <p>
          Vi har mejlat en kod till <b>{sent.replyTo}</b>. Meddelandet skickas
          när du har skrivit koden.
        </p>
        <Field
          id="kod"
          label="Kod"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onText={setCode}
          hint={resent}
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          error={errorOf("code")}
        />
        {byButton}
        <button
          type="submit"
          className={`sb-btn ${styles.button}`}
          disabled={pending}
        >
          Skicka meddelandet
        </button>
        {errorOf("code") && (
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.button}`}
            disabled={pending}
            onClick={send}
          >
            Skicka meddelandet igen
          </button>
        )}
        <button
          type="button"
          className={`sb-btn sb-btn-ghost ${styles.button}`}
          disabled={pending}
          onClick={() => {
            setRefused(null);
            setStep("form");
          }}
        >
          Ändra e-post eller meddelande
        </button>
      </form>
    );

  const needsEmail = !sender?.reply_to;
  return (
    <section className={`${styles.stack} ${styles.panel}`}>
      <h2 className={styles.h2} id="kontakt-rubrik">
        Kontakta säljaren
      </h2>
      {viewer.can_message ? (
        <form
          className={styles.stack}
          aria-labelledby="kontakt-rubrik"
          noValidate
          ref={(node) => {
            stepStart.current = node;
          }}
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <Field
            id="meddelande"
            label="Meddelande"
            multiline
            value={body}
            onText={setBody}
            error={errorOf("body")}
          />
          {sender && (
            <div className={styles.about}>
              <p>
                <b>Det här ser säljaren om dig</b>
              </p>
              {sender.lines.map((line) => (
                <p key={line}>{line}</p>
              ))}
              {sender.reply_to && (
                <>
                  <p>
                    Svaret kommer till {sender.reply_to}, din e-post i
                    medlemsregistret.
                  </p>
                  {canChangeEmail ? (
                    // a new tab: the written message stays in this one
                    <a
                      href="/stamboken/profil"
                      target="_blank"
                      rel="noopener"
                      className={styles.link}
                    >
                      Byt e-post
                    </a>
                  ) : (
                    <p>Fel adress? Mejla stamboken@gotlandskaninen.se.</p>
                  )}
                </>
              )}
            </div>
          )}
          {needsEmail && (
            <Field
              id="din-epost"
              label="Din e-post"
              type="email"
              autoComplete="email"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              // the note is about the register's address, so it is read with the field
              hint={[
                sender?.note,
                "Vi mejlar en kod till dig, så att säljaren vet att adressen stämmer.",
              ]
                .filter(Boolean)
                .join(" ")}
              value={email}
              onText={setEmail}
              error={errorOf("email")}
            />
          )}
          <Trap value={trap} onText={setTrap} />
          {byButton}
          <button
            type="submit"
            className={`sb-btn ${styles.button}`}
            disabled={pending}
          >
            {needsEmail ? "Fortsätt" : "Skicka"}
          </button>
        </form>
      ) : (
        <p>Säljaren vill bli uppringd.</p>
      )}
      <Details listingId={listingId} viewer={viewer} />
      <p className={styles.muted}>
        Träffa kaninen innan du betalar. Be att få se intyget.
      </p>
    </section>
  );
}

/** The seller's phone and e-mail, fetched only on the button: the server counts who asks. */
function Details({ listingId, viewer }: { listingId: number; viewer: Viewer }) {
  const [shown, setShown] = useState<{
    phone: string | null;
    email: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (shown) list.current?.focus();
  }, [shown]);
  const { has_phone: phone, has_email: email } = viewer;
  if (!phone && !email) return null;
  const what =
    phone && email ? "telefon och e-post" : phone ? "telefonnummer" : "e-post";
  return (
    <div className={`${styles.stack} ${styles.section}`}>
      <p className={styles.label}>Säljaren visar också</p>
      {shown ? (
        <div ref={list} tabIndex={-1}>
          {shown.phone && (
            <p>
              Telefon:{" "}
              <a href={`tel:${shown.phone}`} className={styles.link}>
                {shown.phone}
              </a>
            </p>
          )}
          {shown.email && (
            <p>
              E-post:{" "}
              <a href={`mailto:${shown.email}`} className={styles.link}>
                {shown.email}
              </a>
            </p>
          )}
          {!shown.phone && !shown.email && (
            <p>Säljaren visar inte längre några kontaktuppgifter.</p>
          )}
        </div>
      ) : (
        <>
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.button}`}
            disabled={pending}
            onClick={() => {
              setError(null);
              startTransition(async () => {
                try {
                  const answer = await contactDetails(listingId);
                  if (answer.ok) setShown(answer);
                  else setError(answer.error);
                } catch {
                  setError(NOT_SENT);
                }
              });
            }}
          >
            Visa {what}
          </button>
        </>
      )}
    </div>
  );
}
