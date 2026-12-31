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
const SIGNED_OUT = "Du är utloggad. Logga in och försök igen.";

/** As long as a code holds; what is written is kept longer, for a new code. */
const CODE_MS = 10 * 60 * 1000;
const KEEP_MS = 60 * 60 * 1000;

/**
 * What is written while a code is awaited, or over a new sign-in: a phone loads the tab again when the reader fetches
 * the code. In the tab only (sessionStorage), per ad and account.
 */
interface Draft {
  body: string;
  email: string;
  step: "form" | "code";
  sent: { messageId: number; replyTo: string };
  until: number;
  codeUntil: number;
}

// storage may be switched off or full: then nothing is kept
function forget(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {}
}
function keep(key: string, draft: Draft) {
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {}
}
function recall(key: string): Draft | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? "null") as Draft;
    if (draft && draft.until > Date.now()) return draft;
  } catch {}
  forget(key);
  return null;
}

/** How the buyer reaches the seller: what may be done is `viewer`'s, decided on the server. */
export function ContactPanel({
  listingId,
  breed,
  audience,
  viewer,
  account,
  sender,
  canChangeEmail,
  rabbits = 1,
  litter,
  kind = "salj",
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
  /** How many the ad has, for the words. */
  rabbits?: number;
  /** A litter's ad: the words are about the kits. */
  litter?: boolean;
  kind?: Listing["kind"];
}) {
  const router = useRouter();
  const wanted = kind === "sok";
  const [Other, other] = wanted
    ? ["Annonsören", "annonsören"]
    : ["Säljaren", "säljaren"];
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
  const [expired, setExpired] = useState(false); // the code, over a reload

  // who may not send has nothing kept, and reads nothing: a guest's address is in the guest's
  const key = viewer.can_message
    ? `marknad:svar:${account}:${listingId}`
    : null;
  const [kept, setKept] = useState<{
    key: string;
    until: number;
    codeUntil: number;
  } | null>(null);
  // Before the recall: in Strict Mode this must not write the empty form over what is kept.
  useEffect(() => {
    // another key: another account is signed in now, which gets nothing of it
    if (!kept || kept.key !== key || step === "sent") return;
    const { until, codeUntil } = kept;
    if (Date.now() < until)
      keep(kept.key, { body, email, step, sent, until, codeUntil });
  }, [kept, key, body, email, step, sent]);
  useEffect(() => {
    try {
      // what has run out goes also for the ads and accounts that are not on the screen
      for (const name of Object.keys(sessionStorage))
        if (name.startsWith("marknad:svar:")) recall(name);
    } catch {}
    const draft = key && recall(key);
    if (!draft) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- storage is only in the browser, after hydration
    setBody(draft.body);
    setEmail(draft.email);
    setSent(draft.sent);
    const over = draft.step === "code" && draft.codeUntil <= Date.now();
    setStep(over ? "form" : draft.step);
    setExpired(over);
    setKept({ key, until: draft.until, codeUntil: draft.codeUntil });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!kept) return;
    const timer = setTimeout(() => forget(kept.key), kept.until - Date.now());
    return () => clearTimeout(timer);
  }, [kept]);

  const keepFromNow = () => {
    const now = Date.now();
    if (key) setKept({ key, until: now + KEEP_MS, codeUntil: now + CODE_MS });
  };
  function drop() {
    if (kept) forget(kept.key);
    setKept(null);
  }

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
    if (answer.status !== 409) return;
    // unanswered: the server's sentence stays
    const now = await currentAccount().catch(() => account);
    if (now === account) return;
    if (now === "ingen") {
      // no refresh: it would give a member the outsider's form
      setRefused({ ...answer, error: SIGNED_OUT });
      // the text gets its hour again, the code does not
      const now = Date.now();
      if (key)
        setKept({
          key,
          until: now + KEEP_MS,
          codeUntil: kept?.codeUntil ?? now + CODE_MS,
        });
      return;
    }
    // only here: a page rendered again for an ad that is gone would take the message with it
    setStep("form");
    router.refresh();
  }

  function act(action: () => Promise<void>) {
    setRefused(null);
    setResent(undefined);
    setExpired(false);
    startTransition(async () => {
      try {
        await action();
      } catch {
        setRefused(offline); // a dropped connection, or a deploy in between
      }
    });
  }

  /** `again`: the button asks for a new code for the same message. */
  const send = (again = false) =>
    act(async () => {
      const answer = await sendReply(listingId, {
        konto: account,
        body,
        email,
        webbplats: trap,
        ...(again && { igen: true }),
      });
      if (!answer.ok) {
        // or a code is not needed any more
        if (
          answer.field === "body" ||
          answer.field === "email" ||
          (again && answer.status === 409)
        )
          setStep("form");
        return refuse(answer);
      }
      setSent({ messageId: answer.message_id, replyTo: answer.reply_to });
      setCode("");
      if (step === "code")
        setResent("Vi har mejlat en ny kod. Den gamla gäller inte längre.");
      if (!answer.code_required) drop();
      else if (again || answer.message_id !== sent.messageId || !kept)
        keepFromNow();
      setStep(answer.code_required ? "code" : "sent");
    });

  const confirm = () =>
    act(async () => {
      const answer = await confirmCode(listingId, sent.messageId, code);
      if (!answer.ok) return refuse(answer);
      drop();
      setStep("sent");
    });

  const errorOf = (field: string) =>
    refused?.field === field ? refused.error : undefined;
  const login = (
    <Link
      href={`/auth/sign-in?return_to=/annonser/${listingId}`}
      className={styles.link}
    >
      Logga in
    </Link>
  );
  // signed in without a sender is only the seller's preview: the page replaces the panel instead
  const needsEmail = sender ? !sender.reply_to : !viewer.signed_in;
  // a refusal is always seen: at its field when that is on the screen, else by the button
  const onScreen =
    step === "code" ? ["code"] : ["body", ...(needsEmail ? ["email"] : [])];
  const byButton = refused && !onScreen.includes(refused.field ?? "") && (
    <>
      <p role="alert" className={styles.error}>
        {refused.error}
      </p>
      {refused.error === SIGNED_OUT && login}
    </>
  );

  // only members answer a wanted ad
  if (!viewer.may_contact && wanted)
    return (
      <section className={`${styles.stack} ${styles.panel}`}>
        <h2 className={styles.h2}>
          Bara medlemmar kan svara på den här annonsen.
        </h2>
        <Link href="/ansok" className={`sb-btn ${styles.button}`}>
          Bli medlem
        </Link>
        {viewer.signed_in ? (
          <>
            <p>Ditt konto hör inte till ett aktivt medlemskap.</p>
            <p>Är du medlem? Mejla stamboken@gotlandskaninen.se.</p>
          </>
        ) : (
          <div className={styles.row}>
            <p>
              Redan medlem? Har du inget konto än skapar du ett när du loggar
              in.
            </p>
            {login}
          </div>
        )}
      </section>
    );

  if (!viewer.may_contact) {
    const herds = audience === "besattning";
    const them = litter ? "ungarna" : rabbits > 1 ? "kaninerna" : "kaninen";
    return (
      <section className={`${styles.stack} ${styles.panel}`}>
        <h2 className={styles.h2}>
          {herds ? "Säljs till genbanksbesättningar" : "Säljs till medlemmar"}
        </h2>
        {herds ? (
          <>
            <p>
              Säljaren vill att {them} kommer till en besättning som föder upp{" "}
              {breed}er åt genbanken.
            </p>
            <p>
              Vill du starta en besättning med {them}? Genbanksansvarig kan
              hjälpa dig att hitta fler.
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
        {/* a member whose account is not linked would else be asked to join again */}
        {viewer.signed_in && !viewer.is_member && (
          <>
            <p>Ditt konto hör inte till ett aktivt medlemskap.</p>
            <p>Är du medlem? Mejla stamboken@gotlandskaninen.se.</p>
          </>
        )}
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
        <p>
          {Other} svarar till {sent.replyTo}.
        </p>
      </section>
    );

  // a code step brought back after the last message was sent in another tab: that code would be refused
  if (step === "code" && !sender?.refused)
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
        <p>Det kan ta någon minut. Titta i skräpposten om den inte kommer.</p>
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
        <button
          type="button"
          className={`sb-btn sb-btn-secondary ${styles.button}`}
          disabled={pending}
          onClick={() => send(true)}
        >
          Skicka koden igen
        </button>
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

  return (
    <section className={`${styles.stack} ${styles.panel}`}>
      <h2 className={styles.h2} id="kontakt-rubrik">
        Kontakta {other}
      </h2>
      {sender?.refused ? (
        <p>{sender.refused}</p>
      ) : viewer.can_message ? (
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
          {expired && (
            <p role="status">
              Koden gäller inte längre. Skicka meddelandet igen.
            </p>
          )}
          <Field
            id="meddelande"
            label="Meddelande"
            multiline
            readOnly={pending}
            value={body}
            onText={setBody}
            error={errorOf("body")}
          />
          {!!sender?.lines.length && (
            <div className={styles.about}>
              <p>
                <b>Det här ser {other} om dig</b>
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
              readOnly={pending}
              type="email"
              autoComplete="email"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              // the note says why an address is asked for, so it is read with the field
              hint={[
                sender?.note,
                `Vi mejlar en kod till dig, så att ${other} vet att adressen stämmer.`,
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
        <p>{Other} vill bli uppringd.</p>
      )}
      <Details listingId={listingId} viewer={viewer} other={Other} />
      {!wanted && (
        <p className={styles.muted}>
          {litter
            ? "Träffa ungarna, och gärna mamman, innan du betalar."
            : rabbits > 1
              ? "Träffa kaninerna innan du betalar. Be att få se intygen."
              : "Träffa kaninen innan du betalar. Be att få se intyget."}
        </p>
      )}
    </section>
  );
}

/** In the panel's place when the server did not say who is signed in. */
export function ContactUnreachable({ wanted }: { wanted?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <section className={`${styles.stack} ${styles.panel}`}>
      <h2 className={styles.h2}>
        Kontakta {wanted ? "annonsören" : "säljaren"}
      </h2>
      <p>Vi kunde inte visa kontaktformuläret.</p>
      <button
        type="button"
        className={`sb-btn sb-btn-secondary ${styles.button}`}
        disabled={pending}
        onClick={() => startTransition(() => router.refresh())}
      >
        Försök igen
      </button>
    </section>
  );
}

/** The advertiser's phone and e-mail, fetched only on the button: the server counts who asks. */
function Details({
  listingId,
  viewer,
  other,
}: {
  listingId: number;
  viewer: Viewer;
  other: string;
}) {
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
      <p className={styles.label}>{other} visar också</p>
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
            <p>{other} visar inte längre några kontaktuppgifter.</p>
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
