"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { FormControlLabel, Switch } from "@mui/material";
import { useSnackbar } from "@/components/SnackbarProvider";
import type { BevisProfile } from "@/redux/api/apiSlice";
import { setContactOnBevis, setFamilyContactOnBevis } from "./actions";
import styles from "./profil.module.css";

/* Whose contact the sales certificates a person prints carry (Jonas 2026-12-07): an organisation's always; a family
   member's household's by the main member's choice, else by hand; anyone else's own by their own choice, which the
   print dialog asks for until it is made (null). */
export function BevisKontaktClient({ profile }: { profile: BevisProfile }) {
  return (
    <section className="sb-card">
      <div className={styles.cardHead}>
        <h3 className={`sb-h6 ${styles.cardTitle}`}>Försäljningsbevis</h3>
      </div>
      <div className={styles.cardBody}>
        {profile.organisation ? (
          <p className={styles.note}>
            Organisationens kontaktuppgifter står alltid med på
            försäljningsbevis för organisationens besättningar.
          </p>
        ) : profile.roll === "familjemedlem" ? (
          <>
            <p className={styles.note}>
              Huvudmedlemmen bestämmer om besättningens kontaktuppgifter står
              med när du skriver ut ett försäljningsbevis.{" "}
              {profile.familj ? (
                <strong>Huvudmedlemmen har tillåtit det.</strong>
              ) : (
                <>
                  <strong>Tills huvudmedlemmen har tillåtit det</strong> fyller
                  du i dem för hand. Fråga huvudmedlemmen om du vill att de står
                  med.
                </>
              )}
            </p>
            <p className={styles.note}>
              Säljer du från en besättning utanför hushållet gäller ditt eget
              val:
            </p>
            <OwnChoice profile={profile} />
          </>
        ) : (
          <>
            <OwnChoice profile={profile} />
            {profile.roll === "huvudmedlem" && profile.har_familj && (
              <FamilyChoice profile={profile} />
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** A yes/no choice: two buttons while it is not made, then a switch. */
/** The choice the user touched last: when two saves overlap, only its control takes focus back. */
let lastChoice: string | null = null;

function Choice({
  initial,
  save,
  label,
  undecided,
  no,
  yes,
}: {
  initial: boolean | null;
  save: (next: boolean) => Promise<{ ok: true } | { ok: false; error: string }>;
  label: string;
  /** For a choice that can be unmade (null): what the two buttons say until it is made. */
  undecided?: React.ReactNode;
  no?: string;
  yes?: string;
}) {
  const [value, setValue] = useState(initial);
  const [pending, start] = useTransition();
  const { showSnackbar } = useSnackbar();
  // the switch is disabled while a choice is saved, and the first choice swaps the buttons for it: either way the
  // control in hand is gone, so focus goes back when the save is done instead of to the page
  const id = useId();
  const toggle = useRef<HTMLInputElement>(null);
  const origin = useRef<HTMLElement | null>(null); // the button or switch the choice was made with
  const focusBack = useRef(false);
  useEffect(() => {
    // after the save: the switch is disabled while it runs, and a disabled input takes no focus
    if (!focusBack.current || pending) return;
    focusBack.current = false;
    // only focus that was lost, and only for the choice touched last: a user who moved on keeps their place
    const lost =
      !document.activeElement || document.activeElement === document.body;
    if (!lost || lastChoice !== id) return;
    // the switch once it is there; a refused first choice leaves the buttons, and focus goes back to the one used
    (
      toggle.current ?? (origin.current?.isConnected ? origin.current : null)
    )?.focus();
  }, [value, pending, id]);
  // the control itself, not document.activeElement: a click in Safari does not focus a button
  const change = (next: boolean, from: HTMLElement) => {
    focusBack.current = true;
    origin.current = from;
    lastChoice = id;
    start(async () => {
      const res = await save(next);
      if (res.ok) {
        setValue(next);
        showSnackbar("Valet är sparat", "success");
      } else {
        showSnackbar(res.error, "error");
      }
    });
  };
  return value === null ? (
    <>
      <p className={styles.note}>{undecided}</p>
      <div className={styles.actions}>
        <button
          type="button"
          className="sb-btn sb-btn-ghost"
          disabled={pending}
          onClick={(e) => change(false, e.currentTarget)}
        >
          {no}
        </button>
        <button
          type="button"
          className="sb-btn"
          disabled={pending}
          onClick={(e) => change(true, e.currentTarget)}
        >
          {yes}
        </button>
      </div>
    </>
  ) : (
    <FormControlLabel
      className={styles.switchRow}
      /* ADR-0010 touch target */
      sx={{ minHeight: 44 }}
      labelPlacement="start"
      label={label}
      control={
        <Switch
          slotProps={{ input: { ref: toggle } }}
          checked={value}
          disabled={pending}
          onChange={(e) => change(e.target.checked, e.target)}
        />
      }
    />
  );
}

function OwnChoice({ profile }: { profile: BevisProfile }) {
  const { kontakt } = profile;
  const lines = [kontakt.phone, kontakt.email, kontakt.address].filter(Boolean);
  return (
    <>
      <p className={styles.note}>
        På ett försäljningsbevis som du skriver ut i Stamboken står ditt namn
        och besättningsnumret alltid. Dina kontaktuppgifter kan också stå med,
        så att köparen kan nå dig:{" "}
        {lines.length ? (
          <strong>{lines.join(", ")}</strong>
        ) : (
          "du har inga kontaktuppgifter ifyllda än."
        )}{" "}
        Valet gäller dina riktiga bevis, också när du provar Stamboken i
        testmiljön.
      </p>
      <Choice
        initial={profile.show}
        save={async (next) => setContactOnBevis(next, profile.saljare)}
        label="Mina kontaktuppgifter står med på försäljningsbevis"
        undecided={
          <>
            <strong>Du har inte valt än.</strong> Då frågar Stamboken varje gång
            du skriver ut ett bevis.
          </>
        }
        no="Aldrig med"
        yes="Alltid med"
      />
    </>
  );
}

function FamilyChoice({ profile }: { profile: BevisProfile }) {
  return (
    <>
      <p className={styles.note}>
        Familjemedlemmar som skriver ut ett försäljningsbevis kan få
        besättningens kontaktuppgifter med: hushållets adress och din telefon
        och e-post. Utan ditt ja fyller de i dem för hand. Valet gäller era
        riktiga bevis, också när du provar Stamboken i testmiljön.
      </p>
      {/* No undecided state: without a yes the family writes by hand, which is what a no prints too */}
      <Choice
        initial={profile.familj}
        save={(next) => setFamilyContactOnBevis(next, profile.saljare)}
        label="Familjemedlemmar får skriva ut besättningens kontaktuppgifter"
      />
    </>
  );
}
