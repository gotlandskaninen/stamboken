"use client";

import React from "react";
import { TyckTillLink } from "@/components/tyck-till/TyckTillDialog.client";
import { AskHelpDialog } from "@/components/herd/AskHelpDialog";
import type { ActionResult } from "../inkorg/actions";

interface Props {
  open: boolean;
  link: boolean;
  send: (text: string) => Promise<ActionResult<{ id: number }>>;
  onClose: () => void;
}

// "Få hjälp" (#473, texts Jonas 2026-12-16) on the yearly report: the dialog itself is shared with the registration.
export function HelpDialog({ link, ...rest }: Props) {
  return (
    <AskHelpDialog
      {...rest}
      intro={
        <p>
          Har du en fråga om din rapport eller dina kaniner? Skriv den här.
          Genbanksansvarig läser den och svarar dig via mejl.
        </p>
      }
      failed={(status) => (
        <>
          Frågan kunde inte skickas på grund av ett fel hos oss. Det du skrev
          finns kvar. Försök igen om en stund, eller{" "}
          {link ? (
            "svara på mejlet med länken"
          ) : (
            <>
              rapportera felet via <TyckTillLink />
            </>
          )}{" "}
          (felkod {status ?? "ÅR-01"}).
        </>
      )}
    />
  );
}
