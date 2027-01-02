"use client";

import React from "react";
import { AskHelpDialog } from "@/components/herd/AskHelpDialog";
import type { ActionResult } from "@/app/(app)/stamboken/(dashboard)/inkorg/actions";

interface Props {
  /** What the form holds about the rabbit; a line without a value is left out */
  facts: [label: string, value: string | null | undefined][];
  /** The report's personal link has the blank form in the report, an account under Resurser */
  linked?: boolean;
  send: (text: string) => Promise<ActionResult<{ id: number }>>;
}

// #939: a certificate that cannot be photographed is sent by post; the genebank is told through "Få hjälp"'s case.
export function PostCertificate({ facts, linked, send }: Props) {
  const [open, setOpen] = React.useState(false);
  const where = linked
    ? "Blanketten på papper i rapporten"
    : "Resurser > Blanketter";
  return (
    <>
      <button
        type="button"
        className="sb-btn sb-btn-secondary sb-btn-sm"
        style={{ marginTop: 8, marginBottom: 8 }}
        onClick={() => setOpen(true)}
      >
        Jag skickar intyget med post
      </button>
      <AskHelpDialog
        open={open}
        onClose={() => setOpen(false)}
        send={send}
        intro={
          <p>
            Genbanksansvarig får veta att intyget kommer. Kaninen registreras
            inte nu, utan när intyget har kommit. Adressen står på sida 1 på
            pappersblanketten, under {where}.
          </p>
        }
        words={{
          title: "Intyg kommer med post",
          label: "Meddelande",
          initial: [
            "Jag skickar intyget med post.",
            ...facts.flatMap(([label, value]) =>
              value ? [`${label}: ${value}`] : [],
            ),
          ].join("\n"),
          sent: (id) => (
            <>
              Tack! Genbanksansvarig vet att intyget kommer med post (ärende{" "}
              {id}). Skicka det till adressen på sida 1 på pappersblanketten.
              Kaninen registreras när intyget har kommit.
            </>
          ),
        }}
        failed={(status) =>
          `Meddelandet kunde inte skickas. Det du skrev finns kvar. Försök igen om en stund (felkod ${status ?? "ÅR-01"}).`
        }
      />
    </>
  );
}
