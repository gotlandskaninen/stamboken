"use client";

import { type ReactNode, type Ref, useState } from "react";
import { useTranslation } from "react-i18next";
import { dayText, type Preview } from "@/lib/marknad";
import type { Mode } from "@/lib/mode";
import { ContactPanel } from "./ContactPanel.client";
import { ListingView } from "./ListingView";
import styles from "./marknad.module.css";

/** The ad as each reader would get it, before it is published or the changes are saved. */
export function ListingPreview({
  answers,
  headingRef,
  host,
  published,
  mails,
  wanted,
  pending,
  refusal,
  onFinish,
  onBack,
}: {
  answers: Preview;
  headingRef: Ref<HTMLHeadingElement>;
  host: Mode;
  published: boolean;
  /** The seller has an e-mail in the register: without one no reminder comes. */
  mails: boolean;
  wanted: boolean;
  pending: boolean;
  refusal: ReactNode;
  onFinish: () => void;
  onBack: () => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === "sv" ? "sv-SE" : i18n.language;
  const [reader, setReader] = useState<keyof Preview>("utan_konto");
  // A reader is offered only when the server's answer to them shows something the one before does not
  const shows = ({ viewer, ...view }: Preview[keyof Preview]) =>
    JSON.stringify([
      view,
      viewer.may_contact,
      viewer.can_message,
      viewer.has_phone,
      viewer.has_email,
    ]);
  const readers = (["utan_konto", "medlem", "besattning"] as const).filter(
    (name, i, all) =>
      i === 0 || shows(answers[name]) !== shows(answers[all[i - 1]]),
  );
  const view = answers[reader];
  const expired = !!view.expires_at && new Date(view.expires_at) < new Date();
  return (
    <div className={styles.stack}>
      <h1 ref={headingRef} tabIndex={-1} className={styles.title}>
        {t("ads.preview.title")}
      </h1>
      <p>{t(published ? "ads.preview.unsaved" : "ads.preview.unseen")}</p>
      {readers.length > 1 && (
        <div>
          <p id="visa-for" className={styles.label}>
            {t("ads.preview.readers")}
          </p>
          <div
            role="group"
            aria-labelledby="visa-for"
            className={styles.filter}
          >
            {readers.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={name === reader}
                onClick={() => setReader(name)}
              >
                {t(`ads.preview.${name}`)}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className={styles.frame}>
        <ListingView
          key={reader}
          listing={view}
          onTestHost={host === "demo"}
          preview
          // shown as the reader gets it, but nothing in it answers
          contact={
            <div inert>
              <ContactPanel
                listingId={view.id}
                kind={wanted ? "sok" : "salj"}
                breed={view.breed}
                audience={view.audience}
                viewer={view.viewer}
                rabbits={view.rabbits.length}
                litter={!!view.litter}
                account="forhandsvisning"
                sender={null}
                canChangeEmail={false}
              />
            </div>
          }
        />
      </div>
      {view.expires_at && (
        <p>
          {t(
            expired
              ? "ads.preview.expired"
              : mails
                ? "ads.preview.lasts"
                : "ads.preview.lastsNoMail",
            { date: dayText(view.expires_at, locale) },
          )}
        </p>
      )}
      {refusal}
      <div className={styles.row}>
        <button
          type="button"
          className={`sb-btn ${styles.button}`}
          disabled={pending}
          onClick={onFinish}
        >
          {t(published ? "ads.form.save" : "ads.form.publish")}
        </button>
        <button
          type="button"
          className={`sb-btn sb-btn-secondary ${styles.button}`}
          disabled={pending}
          onClick={onBack}
        >
          {t("ads.form.back")}
        </button>
      </div>
    </div>
  );
}
