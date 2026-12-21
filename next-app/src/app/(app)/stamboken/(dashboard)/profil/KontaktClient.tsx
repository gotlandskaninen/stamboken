"use client";

import { useState, useTransition } from "react";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useNotifications } from "@/contexts/NotificationContext";
import { useMode } from "@/lib/mode-context";
import { formatPostalCode, isValidPostalCode } from "@/lib/postal";
import { cancelEmailCode, updateContact, verifyEmailCode } from "./actions";
import styles from "./profil.module.css";
import type { Contact } from "./types";

const FIELDS = ["phone", "email", "address", "postal_code", "city"] as const;

export function KontaktClient({
  addressReadOnly = false,
  initial,
}: {
  // The address is the household's: only the main member changes it. The phone
  // and the e-mail are the person's own.
  addressReadOnly?: boolean;
  initial: Contact;
}) {
  const [contact, setContact] = useState(initial);
  // What the server last acknowledged for THIS tab, as in PubliceringClient: a
  // field the member has not touched is never sent, so an old tab cannot write
  // back a value someone else has changed since.
  const [baseline, setBaseline] = useState(initial);
  // "code": a code went to the new address; "done": the address is changed and the session has ended.
  const [emailStep, setEmailStep] = useState<"none" | "code" | "done">("none");
  const [code, setCode] = useState("");
  // The address the code went to, as the request sent it: the field may not have it any more.
  const [sentTo, setSentTo] = useState("");
  const waiting = emailStep === "code";
  const [pending, start] = useTransition();
  const { showSnackbar } = useSnackbar();
  const { addNotification } = useNotifications();
  const env = useMode();
  const postalOk = addressReadOnly || isValidPostalCode(contact.postal_code);
  const set =
    (key: keyof Contact) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setContact({ ...contact, [key]: e.target.value });

  const save = () =>
    start(async () => {
      const sent = { ...contact, email: contact.email.trim() };
      const patch: Partial<Contact> = Object.fromEntries(
        FIELDS.filter((k) => sent[k] !== baseline[k]).map((k) => [k, sent[k]]),
      );
      // The API refuses a blank `email`, and the other fields with it.
      // While a code waits the address is locked: sending it again would ask
      // for another code and spend one of the day's five.
      if (!patch.email || waiting) delete patch.email;
      if (Object.keys(patch).length === 0) {
        setContact((c) => ({
          ...c,
          email: waiting ? c.email : baseline.email,
        }));
        showSnackbar("Kontaktuppgifter sparade", "success");
        return;
      }
      const result = await updateContact(patch, env);
      if (result.ok) {
        const saved = result.contact;
        setBaseline(saved);
        // Each field shows what was saved, except one typed in meanwhile and
        // the new address a code waits for.
        setContact((c) => {
          const next = { ...c };
          for (const k of FIELDS) {
            const keep = k === "email" && (waiting || result.codeSent);
            if (!keep && c[k] === contact[k]) next[k] = saved[k];
          }
          return next;
        });
        showSnackbar(
          result.codeSent
            ? "Sparat. Skriv koden för att byta e-postadress."
            : "Kontaktuppgifter sparade",
          "success",
        );
        if (result.emailRefused) showSnackbar(result.emailRefused, "warning");
        if (result.codeSent) {
          setSentTo(patch.email ?? "");
          setCode("");
          setEmailStep("code");
        }
      } else {
        showSnackbar(result.error, "error");
        addNotification({
          title: "Kunde inte spara kontaktuppgifterna",
          message: result.error,
          type: "error",
        });
      }
    });

  const cancel = () =>
    start(async () => {
      const result = await cancelEmailCode(env);
      if (!result.ok) {
        showSnackbar(result.error, "error");
        return;
      }
      setContact((c) => ({ ...c, email: baseline.email }));
      setCode("");
      setEmailStep("none");
    });

  const verify = () =>
    start(async () => {
      const result = await verifyEmailCode(code, env);
      if (result.ok) {
        setEmailStep("done");
      } else {
        showSnackbar(result.error, "error");
      }
    });

  return (
    <section className="sb-card">
      <div className={styles.cardHead}>
        <h3 className={`sb-h6 ${styles.cardTitle}`}>Kontaktuppgifter</h3>
      </div>
      <div className={styles.cardBody}>
        <p className={styles.note}>
          Uppgifterna används i medlemsmatrikeln och för föreningens utskick.
          {!addressReadOnly &&
            " Vad som trycks i Koharen styr du under Publicering i Koharen."}
        </p>
        <div className={styles.form}>
          <div className={styles.field}>
            <label className="sb-label" htmlFor="kontakt-phone">
              Telefon
            </label>
            <input
              id="kontakt-phone"
              className="sb-input"
              value={contact.phone}
              onChange={set("phone")}
            />
          </div>
          <div className={styles.field}>
            <label className="sb-label" htmlFor="kontakt-email">
              E-post
            </label>
            <input
              id="kontakt-email"
              className="sb-input"
              type="email"
              disabled={pending || waiting || emailStep === "done"}
              value={contact.email}
              onChange={set("email")}
            />
          </div>
          {addressReadOnly && (
            <p className={styles.note} style={{ margin: 0 }}>
              Adressen gäller hela hushållet och ändras av huvudmedlemmen.
            </p>
          )}
          <div className={styles.field}>
            <label className="sb-label" htmlFor="kontakt-address">
              Gatuadress
            </label>
            <input
              id="kontakt-address"
              className="sb-input"
              disabled={addressReadOnly}
              value={contact.address}
              onChange={set("address")}
            />
          </div>
          <div className={styles.formRow}>
            <div className={styles.field}>
              <label className="sb-label" htmlFor="kontakt-postal-code">
                Postnummer
              </label>
              <input
                id="kontakt-postal-code"
                className={`sb-input ${styles.mono}`}
                inputMode="numeric"
                maxLength={6}
                disabled={addressReadOnly}
                value={contact.postal_code}
                onChange={set("postal_code")}
                onBlur={() =>
                  setContact((c) => ({
                    ...c,
                    postal_code: formatPostalCode(c.postal_code),
                  }))
                }
                aria-invalid={!postalOk}
              />
              {!addressReadOnly && (
                <p className={postalOk ? styles.hint : styles.error}>
                  {postalOk ? "5 siffror" : "Postnummer ska vara fem siffror"}
                </p>
              )}
            </div>
            <div className={styles.field}>
              <label className="sb-label" htmlFor="kontakt-city">
                Postort
              </label>
              <input
                id="kontakt-city"
                className="sb-input"
                maxLength={100}
                disabled={addressReadOnly}
                value={contact.city}
                onChange={set("city")}
              />
            </div>
          </div>
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className="sb-btn"
            disabled={pending || !postalOk || emailStep === "done"}
            onClick={save}
          >
            {pending ? "Sparar..." : "Spara"}
          </button>
        </div>
        {waiting && (
          <div className={styles.form} style={{ marginTop: 16 }}>
            <p className={styles.note}>
              Vi har skickat en kod till <strong>{sentTo}</strong>. Skriv in den
              här. Koden gäller i tio minuter. Sedan byts din adress.
            </p>
            <div className={styles.field}>
              <label className="sb-label" htmlFor="kontakt-kod">
                Kod
              </label>
              <input
                id="kontakt-kod"
                className={`sb-input ${styles.mono}`}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={9}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <div className={styles.actions}>
              <button
                type="button"
                className="sb-btn"
                disabled={pending || !code.trim()}
                onClick={verify}
              >
                Byt adress
              </button>
              <button
                type="button"
                className="sb-btn sb-btn-ghost"
                disabled={pending}
                onClick={cancel}
              >
                Avbryt
              </button>
            </div>
          </div>
        )}
        {emailStep === "done" && (
          <div
            className={`${styles.banner} ${styles.bannerInfo}`}
            role="status"
            style={{ marginTop: 16 }}
          >
            Nu är adressen bytt. Du är utloggad och får logga in igen.{" "}
            {/* A full load: the session ended, so nothing cached may remain */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/auth/sign-in?return_to=/stamboken/profil">Logga in</a>
          </div>
        )}
      </div>
    </section>
  );
}
