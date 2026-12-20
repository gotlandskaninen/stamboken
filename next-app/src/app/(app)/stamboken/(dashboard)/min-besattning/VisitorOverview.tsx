"use client";

import React from "react";
import { useRouter } from "next/navigation";

import { formatAddress } from "@/components/herd-contact/contactTypes";
import type { Individual } from "@/redux/api/apiSlice";
import {
  MbCard,
  MbRabbitRow,
  MbStat,
  rabbitStatus,
  type TabValue,
} from "./min-besattning-ui";
import contactStyles from "@/components/herd-contact/herd-contact.module.css";
import styles from "./min-besattning.module.css";

/* Flat herd fields: the server sends only those this member may read. */
const ROWS = [
  ["name", "Kontaktperson"],
  ["email", "E-post"],
  ["mobile_phone", "Mobil"],
  ["wire_phone", "Fast telefon"],
  ["physical_address", "Adress"],
  ["location", "Ort"],
  ["www", "Hemsida"],
] as const;

function value(key: string, text: string) {
  if (key === "email")
    return (
      <a className={`sb-link ${contactStyles.value}`} href={`mailto:${text}`}>
        {text}
      </a>
    );
  if (key === "www")
    return (
      <a
        className={`sb-link ${contactStyles.value}`}
        href={text.startsWith("http") ? text : `https://${text}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        {text}
      </a>
    );
  return (
    <span className={contactStyles.value}>
      {key === "physical_address"
        ? formatAddress(text).filter(Boolean).join(", ")
        : text}
    </span>
  );
}

/** Översikt of another member's herd (#594): read only, no matings or to-dos. */
export default function VisitorOverview({
  herd,
  onGoTab,
}: {
  herd: any;
  onGoTab: (tab: TabValue) => void;
}) {
  const router = useRouter();
  const individuals: Individual[] = herd.individuals || [];
  const active = individuals.filter((i) => rabbitStatus(i) === "Aktiv");
  const recent = [...active]
    .sort(
      (a, b) =>
        (b.birth_date || "").localeCompare(a.birth_date || "") ||
        (b.id ?? 0) - (a.id ?? 0),
    )
    .slice(0, 5);
  const rows = ROWS.filter(([key]) => herd[key]);

  return (
    <div>
      <div className={`sb-card ${styles["mb-stats"]}`}>
        <MbStat
          num={active.length}
          label="Aktiva kaniner"
          hint="Registrerade och årsrapporterade inom 13 månader"
        />
        <MbStat
          num={
            individuals.filter((i) => i.certificate || i.digital_certificate)
              .length
          }
          label="Utfärdade intyg"
        />
      </div>
      <div className={styles["mb-two-col"]}>
        <div className={styles["mb-col-main"]}>
          <MbCard
            title="Senaste kaninerna"
            pad={false}
            action={
              <button
                type="button"
                className="sb-btn sb-btn-ghost sb-btn-sm"
                onClick={() => onGoTab("individuals")}
              >
                Alla kaniner →
              </button>
            }
          >
            <div className={styles["mb-list"]}>
              {recent.length === 0 && (
                <p className="sb-meta" style={{ margin: 16 }}>
                  Inga aktiva kaniner just nu.
                </p>
              )}
              {recent.map((ind) => (
                <MbRabbitRow
                  key={ind.number}
                  ind={ind}
                  onClick={() =>
                    router.push(
                      `/stamboken/individ/${encodeURIComponent(ind.number || "")}`,
                    )
                  }
                />
              ))}
            </div>
          </MbCard>
        </div>
        <div className={styles["mb-col-side"]}>
          <MbCard title="Besättningen">
            {rows.length === 0 ? (
              <p className="sb-meta" style={{ margin: 0 }}>
                Inga uppgifter om besättningen visas.
              </p>
            ) : (
              <dl className={contactStyles.rows}>
                {rows.map(([key, label]) => (
                  <div key={key} className={contactStyles.row}>
                    <dt>{label}</dt>
                    <dd>{value(key, String(herd[key]))}</dd>
                  </div>
                ))}
              </dl>
            )}
          </MbCard>
        </div>
      </div>
    </div>
  );
}
