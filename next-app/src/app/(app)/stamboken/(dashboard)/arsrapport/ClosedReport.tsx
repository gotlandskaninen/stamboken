import React from "react";
import type { ReportView } from "./lib";
import { Receipt } from "./Receipt";
import { ReportStatus } from "./ReportStatus";
import styles from "./arsrapport.module.css";

// The personal link after the round closed (#303): the receipt, or that no report came in. The form is not mounted,
// so nothing is edited or saved.
export function ClosedReport({
  view,
  contact,
}: {
  view: ReportView;
  contact?: React.ReactNode;
}) {
  const { herd, year, report } = view;
  return (
    <div className={`${styles.root} ${styles.receiptRoot}`}>
      <header>
        <h1 className={styles.title}>Årsrapport {year}</h1>
        <p className={styles.herdLine}>
          Besättning {herd.herd}
          {herd.name ? ` · ${herd.name}` : ""}
        </p>
      </header>
      {report ? (
        <Receipt view={view} receipt={null} contact={contact} />
      ) : (
        <>
          <ReportStatus status={{ kind: "readonly", submitted: false }} />
          {contact}
        </>
      )}
    </div>
  );
}
