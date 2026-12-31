"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useMode } from "@/lib/mode-context";

import { useSnackbar } from "@/components/SnackbarProvider";
import { useNotifications } from "@/contexts/NotificationContext";
import { statusLabel } from "@/lib/membershipStatus";
import ds from "@/styles/ds-admin.module.css";
import styles from "../../medlem.module.css";
import { createMembershipHerd, linkMembershipHerd } from "../actions";
import type {
  HerdAccount,
  HerdCandidate,
  HerdLinkConfirmation,
  HerdLinkPreview,
} from "../types";
import { BackDialog } from "@/components/BackDialog";

function membershipLabel(number: number | null) {
  return number === null ? "medlemskap utan nummer" : `medlemskap nr ${number}`;
}

function accountLabel(account: HerdAccount) {
  return account.username ?? `nr ${account.id}`;
}

function ownerEffect(access: NonNullable<HerdLinkPreview["new_access"]>) {
  let rabbitRights = "Kontot får ändra, sälja och flytta kaniner.";
  if (access.already_manages) {
    rabbitRights =
      "Kontot får redan ändra, sälja och flytta kaniner genom sin roll.";
  } else if (access.already_edits) {
    rabbitRights =
      "Kontot får redan ändra, sälja och flytta kaniner genom sin åtkomst.";
  }
  return `${rabbitRights} Som innehavare får kontot ge hushållet tillgång och utfärda intyg för kaniner med besättningen som ursprung. Kontot får också se och ändra besättningens utbetalningskonto.`;
}

function herdState(herd: HerdLinkPreview["herd"]) {
  if (herd.id === null) return "Ny besättning";
  return herd.is_active ? "Aktiv besättning" : "Inaktiv besättning";
}

function Preview({ preview }: { preview: HerdLinkPreview }) {
  const {
    herd,
    membership,
    new_access,
    inactive_main_account,
    new_readers,
    legacy_owners,
    grant_holders,
    contact_rows,
  } = preview;
  const gainsGrants = legacy_owners.find((u) => u.gains_household_grants);
  return (
    <div aria-live="polite">
      <h3 className="sb-h6">
        {herd.herd}
        {herd.herd_name && ` — ${herd.herd_name}`}
      </h3>
      <p>
        {herd.genebank_name} · {herdState(herd)}
        {herd.start_date && ` · startdatum ${herd.start_date}`}
      </p>
      <p>
        Kopplas till {membershipLabel(membership.member_number)} ·{" "}
        {statusLabel(membership.membership_status)}
      </p>
      <h3 className="sb-h6">Åtkomst som tillkommer</h3>
      {inactive_main_account && (
        <p>
          Huvudmedlemmens konto {accountLabel(inactive_main_account)} är
          inaktivt.
        </p>
      )}
      {membership.membership_status !== "active" ? (
        <p>
          {new_access &&
            "Huvudmedlemmen kan genast ge hushållet skötartillstånd. "}
          Åtkomsten börjar när medlemskapet blir aktivt.
        </p>
      ) : (
        <>
          {new_access && (
            <p>
              Huvudmedlemmens konto {accountLabel(new_access)} blir
              besättningens innehavare. {ownerEffect(new_access)}
            </p>
          )}
          {!new_access && gainsGrants && (
            <p>
              Huvudmedlemmens konto {accountLabel(gainsGrants)} kan nu ge
              hushållet tillgång till besättningen.
            </p>
          )}
          {new_readers.length > 0 && (
            <ul>
              {new_readers.map((u) => (
                <li key={u.id}>
                  {accountLabel(u)} får läsa matrikelns kontaktuppgifter för
                  besättningen.
                </li>
              ))}
            </ul>
          )}
          {!new_access && !gainsGrants && !new_readers.length && (
            <p>Inget konto får ny åtkomst.</p>
          )}
        </>
      )}
      <h3 className="sb-h6">Åtkomst som finns kvar</h3>
      {legacy_owners.length === 0 && grant_holders.length === 0 ? (
        <p>
          Inget konto har en gammal ägarroll eller ett aktivt skötartillstånd på
          besättningen.
        </p>
      ) : (
        <ul>
          {legacy_owners.map((u) => (
            <li key={`owner-${u.id}`}>
              {accountLabel(u)} · gammal ägarroll
              {!u.in_membership && " · saknar aktiv person i medlemskapet"}
            </li>
          ))}
          {grant_holders.map((u) => (
            <li key={`grant-${u.id}`}>
              {accountLabel(u)} · aktivt skötartillstånd
            </li>
          ))}
        </ul>
      )}
      <h3 className="sb-h6">Kontaktuppgifter</h3>
      {contact_rows ? (
        <ul>
          {contact_rows.map((row) => (
            <li key={row.field}>
              <strong>{row.label}</strong> · {row.effect}
            </li>
          ))}
        </ul>
      ) : (
        <p>Kontaktuppgifterna jämförs när medlemskapet blir aktivt.</p>
      )}
    </div>
  );
}

/** The genebanks the reader may use: null for every genebank. */
type Genebanks = number[] | null;

export function KopplaBesattningButton({
  membershipId,
  linkGenebanks = null,
  createGenebanks = [],
}: {
  membershipId: number;
  linkGenebanks?: Genebanks;
  createGenebanks?: Genebanks;
}) {
  const [open, setOpen] = useState<"link" | "create" | null>(null);
  return (
    <span className={styles.badgeRow}>
      <button
        type="button"
        className="sb-btn sb-btn-secondary sb-btn-sm"
        onClick={() => setOpen("link")}
      >
        Koppla besättning
      </button>
      {(createGenebanks === null || createGenebanks.length > 0) && (
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          onClick={() => setOpen("create")}
        >
          Ny besättning
        </button>
      )}
      {open && (
        <KopplaBesattningDialog
          membershipId={membershipId}
          create={open === "create"}
          genebanks={open === "create" ? createGenebanks : linkGenebanks}
          onClose={() => setOpen(null)}
        />
      )}
    </span>
  );
}

const HERD_NUMBER = /^[1-9][0-9]{0,8}$/; // as the server: no leading zero

export function KopplaBesattningDialog({
  membershipId,
  create = false,
  genebanks = null,
  onClose,
}: {
  membershipId: number;
  /** A new herd for the membership instead of an existing one. */
  create?: boolean;
  genebanks?: Genebanks;
  onClose: () => void;
}) {
  const env = useMode();
  const [banks, setBanks] = useState<{ id: number; name: string }[] | null>(
    null,
  );
  const [bank, setBank] = useState("");
  const [round, setRound] = useState(0); // a new choice fetches again, also of the same genebank
  const [herds, setHerds] = useState<HerdCandidate[] | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<HerdCandidate | null>(null);
  const [number, setNumber] = useState("");
  const [herdName, setHerdName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [confirmation, setConfirmation] = useState<
    (HerdLinkConfirmation & { changed: boolean }) | null
  >(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const { showSnackbar } = useSnackbar();
  const { addNotification } = useNotifications();

  useEffect(() => {
    if (confirmation) title.current?.focus();
  }, [confirmation]);

  const shownBanks = banks?.filter(
    (g) => genebanks === null || genebanks.includes(g.id),
  );
  // A manager of one genebank does not choose it.
  const chosen =
    bank || (shownBanks?.length === 1 ? String(shownBanks[0].id) : "");
  const letter =
    shownBanks?.find((g) => String(g.id) === chosen)?.name[0].toUpperCase() ??
    "";

  useEffect(() => {
    if (chosen && create) return; // a new herd needs no candidates
    const ctrl = new AbortController();
    const base =
      (env === "demo" && // the tab's environment, where the herd is linked
        process.env.NEXT_PUBLIC_API_TEST_URL) ||
      "/api";
    const path = chosen
      ? `/v2/memberships/${membershipId}/herd-candidates?genebank_id=${chosen}`
      : "/v2/genebanks/public";
    async function load() {
      try {
        const response = await fetch(base + path, {
          credentials: "include",
          cache: "no-store",
          signal: ctrl.signal,
        });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (ctrl.signal.aborted) return;
        if (chosen) setHerds(data.herds);
        else setBanks(data.genebanks);
      } catch {
        if (!ctrl.signal.aborted)
          setError(
            chosen
              ? "Kunde inte hämta besättningarna."
              : "Kunde inte hämta genbankerna.",
          );
      }
    }
    void load();
    return () => ctrl.abort();
  }, [membershipId, chosen, create, env, round]);

  const chooseBank = (value: string) => {
    setBank(value);
    setRound((r) => r + 1);
    setHerds(null);
    setQuery("");
    setSelected(null);
    setError("");
  };

  const ready = create ? !!chosen && HERD_NUMBER.test(number) : !!selected;
  const badNumber = number !== "" && !HERD_NUMBER.test(number); // say why the button stays grey
  const confirmLabel = create ? "Skapa och koppla" : "Koppla";
  const submit = () => {
    if (!ready) return;
    start(async () => {
      setError("");
      let result;
      try {
        result = create
          ? await createMembershipHerd(
              membershipId,
              {
                genebank_id: Number(chosen),
                herd_number: number,
                herd_name: herdName.trim() || null,
                start_date: startDate || null,
              },
              env,
              confirmation?.confirm_token,
            )
          : await linkMembershipHerd(
              membershipId,
              selected!.id,
              env,
              confirmation?.confirm_token,
            );
      } catch {
        setError("Kunde inte nå servern. Försök igen.");
        return;
      }
      if (result.ok) {
        const done = create ? "Besättning skapad" : "Besättning kopplad";
        const code = confirmation?.preview.herd.herd ?? selected?.herd;
        showSnackbar(done, "success");
        addNotification({
          title: done,
          message: create
            ? `${code} har skapats och kopplats till medlemskapet.`
            : `${code} har kopplats till medlemskapet.`,
          type: "success",
        });
        onClose();
      } else if ("confirmRequired" in result) {
        setConfirmation({
          ...result.confirmRequired,
          changed: confirmation !== null,
        });
      } else {
        if (create) {
          setConfirmation(null); // back to the form: nothing was saved
        } else if (result.resetSelection) {
          chooseBank("");
          setConfirmation(null);
        }
        setError(result.error);
      }
    });
  };

  // Every word must match the number or the name, in any order (#467).
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = herds?.filter((h) => {
    const text = `${h.herd} ${h.herd_name ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  return (
    <BackDialog
      open
      busy={pending}
      dirty={
        !!selected ||
        [query, number, herdName, startDate].some((v) => v.trim() !== "")
      }
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      aria-labelledby="herd-link-title"
    >
      <div className={styles.herdLinkBody}>
        <h2 className="sb-h5" id="herd-link-title" tabIndex={-1} ref={title}>
          {create ? "Ny besättning" : "Koppla besättning"}
        </h2>
        {error && (
          <p role="alert" className={ds["ad-field-error"]}>
            {error}
          </p>
        )}
        {confirmation ? (
          <>
            {confirmation.changed && (
              <p
                role="alert"
                className={`${ds["ad-banner"]} ${ds["ad-banner-warning"]}`}
              >
                Underlaget har ändrats. Granska den nya förhandsvisningen innan
                du kopplar.
              </p>
            )}
            <Preview preview={confirmation.preview} />
          </>
        ) : (
          <>
            <div>
              <label className="sb-label" htmlFor="herd-link-bank">
                Genbank
              </label>
              <select
                className="sb-input"
                id="herd-link-bank"
                value={chosen}
                disabled={pending || !shownBanks?.length}
                onChange={(e) => chooseBank(e.target.value)}
              >
                <option value="" disabled>
                  {shownBanks?.length === 0
                    ? "Inga genbanker hittades"
                    : "Välj genbank"}
                </option>
                {shownBanks?.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
            {chosen && create && (
              <>
                <div>
                  <label className="sb-label" htmlFor="herd-new-number">
                    Besättningsnummer
                  </label>
                  <div className={styles.herdNumber}>
                    <span aria-hidden="true">{letter}</span>
                    <input
                      className={`sb-input ${badNumber ? ds["ad-input-error"] : ""}`}
                      id="herd-new-number"
                      inputMode="numeric"
                      aria-invalid={badNumber}
                      aria-describedby="herd-new-number-hint"
                      value={number}
                      disabled={pending}
                      onChange={(e) => setNumber(e.target.value.trim())}
                    />
                  </div>
                  <p
                    id="herd-new-number-hint"
                    className={
                      badNumber ? ds["ad-field-error"] : ds["ad-field-hint"]
                    }
                  >
                    {badNumber
                      ? `Skriv bara siffror, högst nio och utan nolla först. Bokstaven ${letter} läggs till automatiskt.`
                      : `Bara siffrorna. Bokstaven ${letter} läggs till automatiskt.`}
                  </p>
                </div>
                <div>
                  <label className="sb-label" htmlFor="herd-new-name">
                    Besättningsnamn
                  </label>
                  <input
                    className="sb-input"
                    id="herd-new-name"
                    value={herdName}
                    disabled={pending}
                    onChange={(e) => setHerdName(e.target.value)}
                  />
                </div>
                <div>
                  <label className="sb-label" htmlFor="herd-new-start">
                    Startdatum
                  </label>
                  <input
                    className="sb-input"
                    id="herd-new-start"
                    type="date"
                    value={startDate}
                    disabled={pending}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </div>
                <p>
                  Besättningen blir aktiv. Kontaktuppgifterna hämtas från
                  matrikeln.
                </p>
              </>
            )}
            {chosen && !create && (
              <>
                <div>
                  <label className="sb-label" htmlFor="herd-link-filter">
                    Sök besättningsnummer eller namn
                  </label>
                  <input
                    className="sb-input"
                    id="herd-link-filter"
                    value={query}
                    disabled={pending}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setSelected(null);
                    }}
                  />
                </div>
                {filtered?.length ? (
                  <div
                    role="radiogroup"
                    aria-label="Besättningar"
                    className={styles.herdChoices}
                  >
                    {filtered.map((h) => (
                      <label key={h.id}>
                        <input
                          type="radio"
                          name="herd"
                          checked={h.id === selected?.id}
                          disabled={
                            pending ||
                            h.link !== "ingen" ||
                            !!h.unavailable_reason
                          }
                          onChange={() => setSelected(h)}
                        />
                        <span>
                          {h.herd}
                          {h.herd_name && ` — ${h.herd_name}`}
                          {!h.is_active && " · Inaktiv"}
                          {h.unavailable_reason && ` · ${h.unavailable_reason}`}
                          {h.link === "annat" &&
                            ` · Kopplad till ${membershipLabel(h.member_number)}`}
                          {h.link === "detta" &&
                            " · Kopplad till detta medlemskap"}
                        </span>
                      </label>
                    ))}
                  </div>
                ) : (
                  !error && (
                    <p role="status">
                      {herds
                        ? "Inga besättningar hittades."
                        : "Hämtar besättningar…"}
                    </p>
                  )
                )}
              </>
            )}
          </>
        )}
        <div className={ds["ad-form-actions"]}>
          <button
            type="button"
            className="sb-btn sb-btn-ghost"
            onClick={onClose}
            disabled={pending}
          >
            Avbryt
          </button>
          <button
            type="button"
            className="sb-btn"
            onClick={submit}
            disabled={pending || !ready}
          >
            {confirmation ? confirmLabel : "Visa vad kopplingen ger"}
          </button>
        </div>
      </div>
    </BackDialog>
  );
}
