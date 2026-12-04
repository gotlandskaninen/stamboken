"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormControlLabel, Switch } from "@mui/material";
import ds from "@/styles/ds-admin.module.css";
import ContactView from "@/components/herd-contact/ContactView";
import ContactEditor from "@/components/herd-contact/ContactEditor";
import {
  CONFLICT_TEXT,
  isReader,
  type OnSave,
} from "@/components/herd-contact/contactTypes";
import styles from "../../admin.module.css";
import { saveHerdContact, updateHerd, type UpdateHerdFields } from "../actions";
import type { HerdDetail } from "./page";

const fields = (herd: HerdDetail) => ({
  wire_phone: herd.wire_phone ?? "",
  www: herd.www ?? "",
  is_active: herd.is_active,
});

export function HerdEditClient({ herd }: { herd: HerdDetail }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState(false);
  // Focus goes back to Redigera when the editor closes, not to <body>.
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !editing) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  const [start, setStart] = useState(() => fields(herd));
  const [form, setForm] = useState(start);
  const change = (patch: Partial<typeof form>) => {
    setSaved(false);
    setForm({ ...form, ...patch });
  };
  const dirty = (Object.keys(start) as (keyof typeof start)[]).some(
    (k) => form[k] !== start[k],
  );
  // After a 409 the next herd to arrive replaces the form: `after` is the herd at that moment.
  const [after, setAfter] = useState<HerdDetail | null>(null);
  const latest = useRef(herd);
  useEffect(() => {
    latest.current = herd;
  });
  const [seen, setSeen] = useState(herd);
  if (herd !== seen) {
    setSeen(herd);
    const fresh = fields(herd);
    if (after && herd !== after) {
      setAfter(null);
      setStart(fresh);
      setForm(fresh);
    } else if (!after) {
      // A reloaded herd (after a save or a contact answer): untouched fields follow it,
      // a draft the server already holds is no longer a change, another draft stays.
      const keys = Object.keys(fresh) as (keyof typeof fresh)[];
      const untouched = (k: keyof typeof form) => form[k] === start[k];
      setStart(
        Object.fromEntries(
          keys.map((k) => [
            k,
            untouched(k) || form[k] === fresh[k] ? fresh[k] : start[k],
          ]),
        ) as typeof start,
      );
      setForm(
        Object.fromEntries(
          keys.map((k) => [k, untouched(k) ? fresh[k] : form[k]]),
        ) as typeof form,
      );
    }
  }
  const contact = herd.contact;
  // no contact person: mode ingen, or a compared herd whose membership has no active person left
  const missing =
    isReader(contact) &&
    (contact.mode === "ingen" ||
      (contact.mode !== "ej_jamford" && contact.persons?.length === 0));
  // one save at a time: an answer in the view locks the page save, and the page save locks the contact
  const [answering, setAnswering] = useState(false);
  const onSave: OnSave = async (patch) => {
    setAnswering(true);
    try {
      return await saveHerdContact(herd.herd, patch);
    } finally {
      setAnswering(false);
    }
  };
  const save = () =>
    startTransition(async () => {
      setError(null);
      setSaved(false);
      // Only what the admin changed: a stale start value must not overwrite a newer one.
      // Contact fields go through the contact editor below, never this PATCH.
      const patch: UpdateHerdFields = {};
      const shown: NonNullable<UpdateHerdFields["place_shown"]> = {};
      const sent: Partial<typeof form> = {};
      for (const key of ["wire_phone", "www"] as const)
        if (form[key] !== start[key]) {
          patch[key] = form[key] || null;
          shown[key] = { value: start[key] || null }; // the server saves only against it
          sent[key] = form[key];
        }
      if (form.is_active !== start.is_active)
        patch.is_active = sent.is_active = form.is_active;
      if (Object.keys(shown).length) patch.place_shown = shown;
      const result = await updateHerd(herd.herd, patch);
      if (result?.status === 409 && result.type === "contact-changed") {
        // the form was out of date: fetch the herd again, and the form follows it
        setAfter(latest.current);
        setError(CONFLICT_TEXT);
        router.refresh();
      } else if (result?.error) setError(result.error);
      else {
        // only the sent fields: a reloaded herd may already have moved the others
        setStart((s) => ({ ...s, ...sent }));
        setSaved(true);
        // a reload after the answer is surely after the write: the sent fields follow it
        router.refresh();
      }
    });

  return (
    <div className={ds["ad-detail-grid"]}>
      <div className={ds["ad-col"]}>
        <section className="sb-card">
          <div className={ds["ad-card-head"]}>
            <h3 className={`sb-h6 ${ds["ad-card-title"]}`}>
              Kontakt för besättningen
            </h3>
            {!editing && (
              <button
                ref={editButton}
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                aria-label="Redigera kontakt"
                disabled={pending || answering}
                onClick={() => setEditing(true)}
              >
                Redigera
              </button>
            )}
          </div>
          <div className={ds["ad-card-body"]}>
            {missing && <p className="sb-meta">Kontakt saknas</p>}
            {editing ? (
              <ContactEditor
                herd={herd}
                contact={contact}
                onSave={onSave}
                onReload={() => router.refresh()}
                onDone={() => {
                  setEditing(false);
                  router.refresh();
                }}
                onCancel={() => setEditing(false)}
              />
            ) : (
              <ContactView
                herd={herd}
                contact={contact}
                onSave={onSave}
                onReload={() => router.refresh()}
                locked={pending}
                admin
              />
            )}
          </div>
        </section>

        <section className="sb-card">
          <div className={ds["ad-card-head"]}>
            <h3 className={`sb-h6 ${ds["ad-card-title"]}`}>Besättningen</h3>
          </div>
          <div className={`${ds["ad-card-body"]} ${ds["ad-form-stack"]}`}>
            {(
              [
                ["wire_phone", "Fast telefonnummer"],
                ["www", "Hemsida"],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <label className="sb-label" htmlFor={`herd-${key}`}>
                  {label}
                </label>
                <input
                  id={`herd-${key}`}
                  className="sb-input"
                  value={form[key]}
                  disabled={pending}
                  onChange={(e) => change({ [key]: e.target.value })}
                />
              </div>
            ))}
            <FormControlLabel
              control={
                <Switch
                  checked={form.is_active}
                  disabled={pending}
                  onChange={(e) => change({ is_active: e.target.checked })}
                />
              }
              label="Besättningen är aktiv"
            />
            <p className={ds["ad-note"]}>
              Om du inaktiverar besättningen visas den inte längre när en ägare
              väljs. All historik finns kvar. Besättningen kan inte tas bort
              permanent.
            </p>
            {error && (
              <div
                className={`${ds["ad-banner"]} ${ds["ad-banner-danger"]}`}
                role="alert"
              >
                {error}
              </div>
            )}
            {/* a field typed during the save is not saved: no receipt for it */}
            {saved && !dirty && (
              <div
                className={`${ds["ad-banner"]} ${ds["ad-banner-success"]}`}
                role="status"
              >
                Ändringen är sparad.
              </div>
            )}
            <div className={ds["ad-form-actions"]}>
              <button
                type="button"
                className="sb-btn"
                disabled={pending || editing || answering || !dirty}
                onClick={save}
              >
                Spara
              </button>
            </div>
          </div>
        </section>
      </div>

      <div className={ds["ad-col"]}>
        <section className="sb-card">
          <div className={ds["ad-card-head"]}>
            <h3 className={`sb-h6 ${ds["ad-card-title"]}`}>
              Ägare{" "}
              {herd.owners.length > 1 && (
                <span className={ds["ad-count"]}>{herd.owners.length}</span>
              )}
            </h3>
          </div>
          <div className={ds["ad-card-body"]}>
            <ul className={styles["ad-role-list"]}>
              {herd.owners.map((o) => (
                <li key={o.id} className={styles["ad-role-row"]}>
                  <Link
                    href={`/stamboken/admin/anvandare/${o.id}`}
                    className={ds["ad-cell-link"]}
                  >
                    {o.fullname || o.username}
                  </Link>
                  {o.fullname && <span className="sb-meta">{o.username}</span>}
                </li>
              ))}
              {herd.owners.length === 0 && (
                <li className={styles["ad-role-row"]}>
                  Besättningen har ingen ägare.
                </li>
              )}
            </ul>
            <p className={ds["ad-note"]}>
              En besättning kan ha flera ägare: huvudmedlemmen i medlemskapet
              som besättningen hör till, och konton med rollen Ägare för
              besättningen. Huvudmedlemmen ändras i matrikeln. Rollen Ägare
              läggs till och tas bort på användarsidan: öppna användaren ovan
              (eller via Alla användare).
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
