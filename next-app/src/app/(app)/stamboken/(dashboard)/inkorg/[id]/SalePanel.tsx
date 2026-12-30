"use client";

import { useEffect, useState, useTransition } from "react";
import { useMode } from "@/lib/mode-context";
import {
  Autocomplete,
  Checkbox,
  FormControlLabel,
  TextField,
} from "@mui/material";
import type { GenebankHerd } from "@/utils/saleRules";
import {
  BuyerFields,
  EMPTY_BUYER,
  buyerComplete,
  buyerMode,
  buyerModes,
  buyerPayload,
  saleYear,
  type BuyerDraft,
  type MemberLookupAccess,
} from "@/components/individual/BuyerFields";
import { splitAddress } from "@/lib/buyerAddress";
import {
  BuyerMemberPicker,
  type BuyerMember,
} from "@/components/individual/BuyerMemberPicker";
import { SaleDatePicker } from "@/components/individual/SaleDatePicker";
import { ProposalChecks } from "@/components/register/RegisterFromCertificate";
import { rabbitSales, registerSale, type RegistrySale } from "../actions";
import {
  buildSalePayload,
  outsideHerd,
  problemField,
  provenSale,
  shownProposal,
  type InboxDocument,
  type SaleForm,
} from "../lib";
import styles from "../inkorg.module.css";

/** The rabbit is looked up once typing pauses, not on every key. */
export const LOOKUP_DELAY_MS = 300;

/** A rabbit's registered sales, looked up once typing pauses; `rows` null when the lookup failed. */
function useRabbitSales(enabled: boolean, itemId: number, number: string) {
  const [sales, setSales] = useState<{
    number: string;
    rows: RegistrySale[] | null;
  }>({ number: "", rows: [] });
  useEffect(() => {
    if (!enabled || !number) return;
    let current = true;
    const timer = setTimeout(() => {
      rabbitSales(itemId, number).then((res) => {
        if (current) setSales({ number, rows: res.ok ? res.data.sales : null });
      });
    }, LOOKUP_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [enabled, itemId, number]);
  const lookedUp = enabled && !!number && sales.number === number;
  return {
    lookedUp,
    failed: lookedUp && sales.rows === null,
    rows: sales.rows,
  };
}

/** A sale the document shows, saved with …/overlat. */
export function SalePanel({
  itemId,
  doc,
  herds,
  canSave,
  lockNote,
  onDone,
  addressRequired = false,
  memberLookup,
}: {
  itemId: number;
  doc: InboxDocument;
  herds: GenebankHerd[];
  canSave: boolean;
  /** Why it may not be saved, with the button that changes it (#827): beside Spara. */
  lockNote?: React.ReactNode;
  onDone: (document: InboxDocument) => void;
  /** As the API: a new sale needs the buyer's postal address unless a manager or admin registers it (#111). */
  addressRequired?: boolean;
  /** #507: the buyer may be a member without a herd in the genebank; absent where the lookup is not offered. */
  memberLookup?: MemberLookupAccess;
}) {
  const env = useMode();
  const [form, setForm] = useState<SaleForm>({
    individual: doc.individual ?? "",
    herd: "",
    outside: false,
    date: "",
  });
  const [errors, setErrors] = useState<Partial<Record<keyof SaleForm, string>>>(
    {},
  );
  const [buyer, setBuyer] = useState(EMPTY_BUYER);
  const year = saleYear(form.date); // the buyer's choice follows it (#273)
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const set = (changes: Partial<SaleForm>) =>
    setForm((f) => ({ ...f, ...changes }));
  // The seller and buyer read off the photo (rule 5 b): shown, and filled in only when the handler clicks.
  const read = shownProposal(doc)?.sale;
  // The e-mail read off the photo is only for the association's notice (#273): it goes as soon as the notice is not
  // the choice, so that the bevis's yes never makes it a contact address. One edited by hand stays.
  const [photoEmail, setPhotoEmail] = useState<string | null>(null);
  const changeBuyer = (next: BuyerDraft, y = year) => {
    if (photoEmail !== null && buyerMode(next, y) !== "epost") {
      setPhotoEmail(null);
      setBuyer(next.email === photoEmail ? { ...next, email: "" } : next);
    } else setBuyer(next);
  };
  // A herd number read that is not the genebank's: the handler chooses the herd or a buyer outside.
  const [choose, setChoose] = useState(false);
  // The reading the form was filled from: once it changes or goes (the item closed and opened again), so does what
  // it filled, and the save says it came from the photo, so the server refuses it without a reading.
  const readKey = read ? JSON.stringify(read) : null;
  const [filledFrom, setFilledFrom] = useState<string | null>(null);
  if (filledFrom !== null && filledFrom !== readKey) {
    setFilledFrom(null);
    setPhotoEmail(null);
    setChoose(false);
    setBuyer(EMPTY_BUYER);
    setForm((f) => ({ ...f, herd: "", outside: false, date: "" }));
    setFormError("Läsningen har ändrats, fyll i köparen igen.");
  }
  const fill = () => {
    if (!read) return;
    const date = read.date ?? form.date;
    setFilledFrom(readKey);
    setFormError(null);
    setChoose(!!read.buyer_herd && !read.buyer_herd.found);
    setPhotoEmail(null);
    setBuyer(EMPTY_BUYER); // never what was typed before
    if (read.buyer_herd?.found) {
      set({ herd: read.buyer_herd.herd, outside: false, date });
    } else if (read.buyer && !read.buyer_herd) {
      const { name, town, postal_address, email } = read.buyer;
      // The e-mail only in the years that have the notice; never a yes for the buyer.
      const notice =
        !!email &&
        saleYear(date) <= 2027 &&
        buyerModes(saleYear(date)).includes("epost");
      set({ outside: true, date });
      setPhotoEmail(notice ? email : null);
      setBuyer({
        ...EMPTY_BUYER,
        name,
        ...splitAddress(postal_address, town),
        ...(notice ? { email, mode: "epost" as const } : {}),
      });
    } else {
      set({ herd: "", outside: false, date }); // a herd read that is not the genebank's: no choice is made
    }
  };
  const lines = (
    [
      ["Köparens besättning", read?.buyer_herd?.herd],
      ["Köpare", read?.buyer?.name],
      ["Postadress", read?.buyer?.postal_address],
      ["Ort", read?.buyer?.town],
      ["E-post", read?.buyer?.email],
      ["Säljdatum", read?.date],
      ["Säljarens besättning", read?.seller_herd],
    ] as const
  ).filter(([, value]) => value);
  const names = new Map(herds.map((h) => [h.herd, h.herd_name]));
  const proof = doc.doc_type === "bevis";
  // The rabbits' active sales, read through the item: a proof of a sale already registered asks for no buyer
  // unless that sale has none (provenSale). Kept with the number they belong to, so another number's rows never
  // hide the buyer fields; `rows` null means the lookup failed, and the panel says so rather than guess.
  const payload0 = buildSalePayload(form);
  const number = payload0.individual;
  const secondNumber = payload0.second_individual ?? "";
  const first = useRabbitSales(proof, itemId, number);
  const second = useRabbitSales(proof, itemId, secondNumber);
  const lookedUp = first.lookedUp && (!secondNumber || second.lookedUp);
  const lookupFailed = first.failed || (!!secondNumber && second.failed);
  const registered1 = first.lookedUp
    ? provenSale(doc, payload0, first.rows ?? [])
    : null;
  const registered2 =
    secondNumber && second.lookedUp
      ? provenSale(doc, payload0, second.rows ?? [])
      : null;
  // The buyer is asked for unless every rabbit's registered sale has one, or had one that was removed.
  const buyerNeeded =
    !registered1 ||
    registered1.buyer === "none" ||
    (!!secondNumber && (!registered2 || registered2.buyer === "none"));
  // A reader of the matrikel may swap the saved contact details for the member (#507, D).
  const swappable =
    !!memberLookup?.reader &&
    form.outside &&
    [registered1, registered2].some((r) => r?.buyer === "present");
  const [swap, setSwap] = useState(false);
  const [swapMember, setSwapMember] = useState<BuyerMember | null>(null);
  const swapping = swappable && swap;
  const buyerBody = () =>
    swapping
      ? swapMember
        ? { buyer: { member: swapMember.member_id } }
        : {}
      : form.outside && buyerNeeded
        ? { buyer: buyerPayload(buyer, year, false, !proof) }
        : {};

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      setErrors({});
      setFormError(null);
      const payload = {
        ...buildSalePayload(form),
        ...(filledFrom !== null ? { from_photo: true as const } : {}),
      };
      const res = await registerSale(
        itemId,
        doc.id,
        { ...payload, ...buyerBody() },
        env,
      );
      if (res.ok) {
        setSaved(true);
        onDone(res.data.document);
        return;
      }
      const field = problemField(res.problem);
      // The herd field is hidden for a buyer outside the association.
      const shown = [
        "individual",
        "second_individual",
        "date",
        ...(form.outside ? [] : ["herd"]),
      ];
      if (field && shown.includes(field))
        setErrors({ [field]: res.problem.detail });
      else setFormError(res.problem.detail);
    });
  };

  // Saved: the sale and its buyer are in Stamboken, the one place for them; nothing here can send it again.
  if (saved || doc.herd_tracking_id != null) {
    const second = doc.second_individual;
    return (
      <div className={styles.card}>
        <h2 className={styles.cardTitle}>Försäljning</h2>
        <p role="status" className={styles.muted}>
          Försäljningen är sparad.
        </p>
        {proof && doc.herd_tracking_id != null && doc.individual && (
          <p className={styles.muted}>
            Kaniner på beviset: {doc.individual}
            {second ? `, ${second}` : ""}
          </p>
        )}
        {proof && canSave && (
          <OneMoreRabbit itemId={itemId} doc={doc} onDone={onDone} />
        )}
      </div>
    );
  }

  return (
    <form className={styles.card} onSubmit={submit}>
      <h2 className={styles.cardTitle}>Försäljning</h2>
      {!proof && (
        <p className={styles.note}>
          En försäljning utan bevis markerar ärendet med &quot;bevis
          saknas&quot;.
        </p>
      )}
      {read && (
        <div className={styles.note}>
          <strong>Från fotot</strong>
          <ul aria-label="Från fotot">
            {lines.map(([label, value]) => (
              <li key={label}>
                {label}: <span data-tyck-till="dolj">{value}</span>
              </li>
            ))}
          </ul>
          <ProposalChecks checks={read.checks} />
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            onClick={fill}
          >
            Fyll i från fotot
          </button>
          {choose && (
            <p role="status">
              Köparens besättning på fotot finns inte i genbanken. Välj
              besättningen, eller kryssa i Köparen har ingen besättning i
              genbanken.
            </p>
          )}
        </div>
      )}
      <div className={styles.fields}>
        <TextField
          label="Individnummer"
          value={form.individual}
          onChange={(e) => set({ individual: e.target.value })}
          error={!!errors.individual}
          helperText={errors.individual}
          size="small"
          required
        />
        {proof &&
          (form.second_individual === undefined ? (
            <div className={styles.wide}>
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                onClick={() => set({ second_individual: "" })}
              >
                + Kanin 2 på samma bevis
              </button>
            </div>
          ) : (
            <div className={styles.wide}>
              <TextField
                label="Individnummer, kanin 2"
                value={form.second_individual}
                onChange={(e) => set({ second_individual: e.target.value })}
                error={!!errors.second_individual}
                helperText={errors.second_individual}
                size="small"
                required
              />{" "}
              <button
                type="button"
                className="sb-btn sb-btn-ghost sb-btn-sm"
                onClick={() => set({ second_individual: undefined })}
              >
                Ta bort kanin 2
              </button>
            </div>
          ))}
        <SaleDatePicker
          value={form.date}
          onChange={(date) => {
            set({ date });
            changeBuyer(buyer, saleYear(date));
          }}
          error={!!errors.date}
          helperText={errors.date}
        />
        <div className={styles.wide}>
          <FormControlLabel
            control={
              <Checkbox
                checked={form.outside}
                onChange={(e) => set({ outside: e.target.checked })}
              />
            }
            label="Köparen har ingen besättning i genbanken"
          />
        </div>
        <div className={styles.wide}>
          {form.outside ? (
            <>
              <p className={styles.muted}>
                Sparas på {outsideHerd(form.individual) ?? "GX1 eller MX1"}.
              </p>
              {swappable && (
                <>
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={swap}
                        onChange={(e) => setSwap(e.target.checked)}
                      />
                    }
                    label="Köparen är medlem i föreningen. Byt kontaktuppgifterna mot medlemmen."
                  />
                  <p className={styles.muted}>
                    Kontaktuppgifterna raderas, och försäljningen pekar på
                    medlemmen.
                  </p>
                  {swapping && memberLookup && (
                    <BuyerMemberPicker
                      value={swapMember}
                      onChange={setSwapMember}
                      access={memberLookup}
                      size="small"
                    />
                  )}
                </>
              )}
              {!swapping && buyerNeeded && (
                <BuyerFields
                  value={buyer}
                  memberLookup={memberLookup}
                  onChooseHerd={(herd) => {
                    set({ herd, outside: false });
                    setBuyer(EMPTY_BUYER);
                  }}
                  onChange={changeBuyer}
                  year={year}
                  size="small"
                  addressRequired={addressRequired}
                  allowUnknownReason
                  reasonNeeded={!proof}
                />
              )}
            </>
          ) : (
            <Autocomplete
              freeSolo
              options={herds.map((h) => h.herd)}
              getOptionLabel={(h) =>
                names.get(h) ? `${h} – ${names.get(h)}` : h
              }
              inputValue={form.herd}
              onInputChange={(_, v) => set({ herd: v })}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Köparens besättning"
                  size="small"
                  required
                  error={!!errors.herd}
                  helperText={errors.herd}
                />
              )}
            />
          )}
        </div>
      </div>
      {form.outside && lookupFailed && (
        <p role="alert" className={styles.error}>
          Kunde inte läsa kaninens försäljningar, så det går inte att veta om
          köparen redan är registrerad. Kontrollera individnumret.
        </p>
      )}
      {formError && (
        <p role="alert" className={styles.error}>
          {formError}
        </p>
      )}
      <div className={styles.submitRow}>
        <button
          type="submit"
          className="sb-btn"
          disabled={
            !canSave ||
            pending ||
            (!form.outside && !form.herd.trim()) ||
            (form.second_individual !== undefined &&
              !form.second_individual.trim()) ||
            (swapping && (!swapMember || !!swapMember.herd)) ||
            (form.outside &&
              !swapping &&
              buyerNeeded &&
              !buyerComplete(buyer, addressRequired, year, false, !proof)) ||
            (form.outside && (lookupFailed || (proof && !lookedUp)))
          }
        >
          {pending
            ? "Sparar…"
            : proof
              ? "Spara och nästa"
              : "Spara försäljningen"}
        </button>
      </div>
      {!canSave && lockNote}
    </form>
  );
}

/**
 * "Beviset visar en kanin till" (#507): the second rabbit of a done proof with one, saved with the first sale's
 * herd and date (the server copies its buyer). Shown in the panel and in the done document's view.
 */
export function OneMoreRabbit({
  itemId,
  doc,
  onDone,
}: {
  itemId: number;
  doc: InboxDocument;
  onDone: (document: InboxDocument) => void;
}) {
  const env = useMode();
  const [more, setMore] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [moreSaved, setMoreSaved] = useState(false);
  const [pending, start] = useTransition();
  const addRabbit = (e: React.FormEvent) => {
    e.preventDefault();
    const first = doc.first_sale;
    if (!first || more === null) return;
    start(async () => {
      setMoreError(null);
      const res = await registerSale(
        itemId,
        doc.id,
        {
          individual: more.trim().toUpperCase(),
          herd: first.herd,
          date: first.date,
        },
        env,
      );
      if (res.ok) {
        setMoreSaved(true);
        onDone(res.data.document);
      } else setMoreError(res.problem.detail);
    });
  };

  const canAddOne =
    !moreSaved &&
    doc.doc_type === "bevis" &&
    doc.herd_tracking_id != null &&
    doc.second_herd_tracking_id == null &&
    !!doc.first_sale;
  return (
    <>
      {moreSaved && (
        <p role="status" className={styles.muted}>
          Den andra kaninen är sparad.
        </p>
      )}
      {canAddOne && more === null && (
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          onClick={() => setMore("")}
        >
          Beviset visar en kanin till
        </button>
      )}
      {canAddOne && more !== null && (
        <form onSubmit={addRabbit}>
          <p className={styles.muted}>
            Sparas med samma köpare och datum som den första kaninen.
          </p>
          <div className={styles.fields}>
            <TextField
              label="Individnummer, kanin 2"
              value={more}
              onChange={(e) => setMore(e.target.value)}
              size="small"
              required
            />
          </div>
          {moreError && (
            <p role="alert" className={styles.error}>
              {moreError}
            </p>
          )}
          <div className={styles.submitRow}>
            <button
              type="submit"
              className="sb-btn"
              disabled={pending || !more.trim()}
            >
              {pending ? "Sparar…" : "Spara kaninen"}
            </button>
          </div>
        </form>
      )}
    </>
  );
}
