"use client";

import { useState, useTransition } from "react";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useNotifications } from "@/contexts/NotificationContext";
import { useMode } from "@/lib/mode-context";
import { formatPostalCode, isValidPostalCode } from "@/lib/postal";
import { cancelEmailCode, updateContact, verifyEmailCode } from "./actions";
import styles from "./profil.module.css";
import type { Contact } from "./types";

const ADDRESS = ["address", "postal_code", "city"] as const;
const FIELDS = ["phone", "email", ...ADDRESS] as const;
const addressOf = ({ address, postal_code, city }: Contact) => ({
  address,
  postal_code,
  city,
});
const EMAIL_KEPT =
  "E-postadressen går att byta men inte att ta bort. Den gamla står kvar.";

export function KontaktClient({
  personId,
  addressReadOnly = false,
  initial,
}: {
  personId: number;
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
  // Sent in a save whose answer was lost: it may be stored, so the next save
  // sends the field again, also when it is back at `baseline`. Not after a
  // refusal: that would write back a value someone else has corrected since.
  const [unsure, setUnsure] = useState<string[]>([]);
  // "code": a code went to the new address; "done": the address is changed and the session has ended.
  const [emailStep, setEmailStep] = useState<"none" | "code" | "done">("none");
  const [code, setCode] = useState("");
  // The address the code went to, as the request sent it: the field may not have it any more.
  const [sentTo, setSentTo] = useState("");
  const waiting = emailStep === "code";
  const [pending, start] = useTransition();
  // Also while a save runs: its answer may carry an address someone else has
  // saved, and a part typed meanwhile would mix with it.
  const addressLocked = addressReadOnly || pending;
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
      const dirty = (k: keyof Contact) =>
        sent[k] !== baseline[k] || unsure.includes(k);
      const patch: Partial<Contact> = {};
      if (dirty("phone")) patch.phone = sent.phone;
      // The API refuses a blank `email`, and the other fields with it.
      // While a code waits the address is locked: sending it again would ask
      // for another code and spend one of the day's five.
      if (sent.email && !waiting && dirty("email")) patch.email = sent.email;
      // One address: a corrected street number never lands on another town.
      const addressDirty = !addressReadOnly && ADDRESS.some(dirty);
      if (addressDirty) Object.assign(patch, addressOf(sent));
      const emailEmptied = !sent.email && baseline.email !== "";
      if (Object.keys(patch).length === 0) {
        setContact((c) => ({
          ...c,
          email: waiting ? c.email : baseline.email,
        }));
        if (emailEmptied) showSnackbar(EMAIL_KEPT, "warning");
        else showSnackbar("Inga ändringar att spara.", "info");
        return;
      }
      const result = await updateContact(
        {
          ...patch,
          person_id: personId,
          ...(addressDirty && { shown_address: addressOf(baseline) }),
        },
        env,
        // The answer never came: the save may have reached the server or not.
      ).catch(() => ({
        ok: false as const,
        error: "Kunde inte nå servern. Försök igen.",
        nothingSaved: false,
      }));
      if (result.ok) {
        const saved = result.contact;
        setBaseline(saved);
        setUnsure([]);
        // Each field shows what was saved, except a phone typed in meanwhile and
        // the new e-mail a code waits for.
        setContact((c) => {
          const next = { ...c };
          for (const k of FIELDS) {
            const keep = k === "email" && (waiting || result.codeSent);
            if (!keep && c[k] === contact[k]) next[k] = saved[k];
          }
          return next;
        });
        if (emailEmptied) showSnackbar(`Sparat. ${EMAIL_KEPT}`, "warning");
        else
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
        if (!result.nothingSaved)
          setUnsure((u) => [...u, ...Object.keys(patch)]);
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
    <section id="kontaktuppgifter" className={`sb-card ${styles.linkTarget}`}>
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
              Postadressen gäller hela hushållet och ändras av huvudmedlemmen.
            </p>
          )}
          <div className={styles.field}>
            <label className="sb-label" htmlFor="kontakt-address">
              Gatuadress
            </label>
            <input
              id="kontakt-address"
              className="sb-input"
              disabled={addressLocked}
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
                disabled={addressLocked}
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
                disabled={addressLocked}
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
