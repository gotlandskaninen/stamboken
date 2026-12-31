"use client";

import { useLeaveWarning } from "./useLeaveWarning";
import React from "react";
import {
  Checkbox,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  TextField,
  Autocomplete,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { useTranslation } from "react-i18next";
import {
  BuyerFields,
  buyerComplete,
  buyerDraft,
  buyerMode,
  buyerPayload,
  type BuyerDraft,
  reasonOf,
} from "@/components/individual/BuyerFields";
import { addressErrors } from "@/lib/buyerAddress";
import { NO_PROOF_REASON_FROM_YEAR } from "@/lib/noProofReason";
import type { getGenebankHerds } from "../individ/[number]/actions";
import { isOutsideGenebankHerd, type GenebankHerd } from "@/utils/saleRules";
import {
  buyerRemoved,
  dayError,
  eventDate,
  MONTHS,
  storedSale,
  type BodyEntry,
  type RabbitView,
  type SaldState,
} from "./lib";
import { reportError } from "./reportError";
import styles from "./arsrapport.module.css";
import { BackDialog } from "@/components/BackDialog";

interface Props {
  open: boolean;
  number: string;
  year: number;
  firstYear?: number; // #541: an older rabbit's sale may be from a year before the report's
  genebankId: number;
  ownHerd: string; // the seller's herd: not a buyer
  // The picker's data, as SellRabbitDialog gets it (getGenebankHerds).
  loadHerds: typeof getGenebankHerds;
  existing: SaldState | null; // a saved sale: its buyer fields start empty (Task 6)
  submitted: BodyEntry["sald"] | null; // the sale in the report's latest submission, whose buyer is stored
  rabbit?: Pick<
    RabbitView,
    | "buyer_removed"
    | "removed_buyer_dates"
    | "registered_buyer_date"
    | "kept_buyer_date"
    | "photos"
  >;
  addressRequired: boolean;
  isPaper?: boolean;
  canSell: boolean; // a proposal takes no kept buyer (F1, K1)
  // Registered at once (Jonas 2026-11-26): ticked as in Sälj, then `onRegister`, whose error stays in the dialog.
  onRegister?: (s: SaldState) => Promise<React.ReactNode>;
  undoable?: boolean; // the seller may Ångra it for 7 days, as on the rabbit page
  /** Signed in: the buyer may be a member without a herd (#507). Absent on the link page, whose lookup needs a login. */
  memberLookup?: { reader: boolean };
  guardTyping?: boolean; // the link page: a buyer typed here lives only in memory, so the tab asks before it closes
  onSave: (s: SaldState) => void;
  onClose: () => void;
}

// The step-2 herd picker: the genebank's active herds, not `ownHerd` and not
// GX1/MX1 ("Utanför genbanken" is its own choice). Also the purchase dialog's.
export function HerdPicker({
  genebankId,
  ownHerd,
  loadHerds,
  label,
  value,
  onChange,
  error,
  variant,
}: {
  genebankId: number;
  ownHerd: string;
  loadHerds: typeof getGenebankHerds;
  label: string;
  value: string;
  onChange: (herd: string) => void;
  error?: string | null; // beside the field, as its description
  variant?: "member"; // the report's member fields, as BuyerFields' (the sale dialog)
}) {
  type HerdsResult = Awaited<ReturnType<typeof getGenebankHerds>> & {
    status?: number;
  };
  const [loaded, setLoaded] = React.useState<HerdsResult | null>(null);

  React.useEffect(() => {
    if (loaded !== null) return;
    let cancelled = false;
    loadHerds(genebankId)
      .then((r) => {
        if (!cancelled) setLoaded(r);
      })
      .catch(() => {
        // a broken connection must not leave the picker waiting for ever
        if (!cancelled)
          setLoaded({ success: false as const, error: "unexpected_error" });
      });
    return () => {
      cancelled = true;
    };
  }, [loaded, loadHerds, genebankId]);
  const herds = loaded?.success ? loaded.herds : null;
  const options = React.useMemo(
    () =>
      (herds ?? [])
        .filter(
          (h) =>
            h.is_active && h.herd !== ownHerd && !isOutsideGenebankHerd(h.herd),
        )
        .sort((a, b) => a.herd.localeCompare(b.herd, "sv", { numeric: true })),
    [herds, ownHerd],
  );
  const target = options.find((h) => h.herd === value) ?? null;
  const optionLabel = (h: GenebankHerd) =>
    h.herd_name ? `${h.herd} – ${h.herd_name}` : h.herd;

  return (
    <>
      <div
        className={variant === "member" ? styles.memberFields : undefined}
        data-testid="herd-picker"
      >
        <Autocomplete
          options={options}
          value={target}
          onChange={(_, h) => onChange(h?.herd ?? "")}
          getOptionLabel={optionLabel}
          isOptionEqualToValue={(a, b) => a.herd === b.herd}
          loading={loaded === null}
          loadingText="Hämtar besättningar …"
          noOptionsText="Ingen besättning matchar"
          renderInput={(params) => (
            <TextField
              {...params}
              label={label}
              error={!!error}
              helperText={error}
            />
          )}
        />
      </div>
      {loaded && !loaded.success && (
        <p className={styles.errorText} role="alert">
          {reportError("Besättningarna", "hämtas", {
            status: loaded.status,
            detail:
              loaded.error === "unexpected_error" ? undefined : loaded.error,
          })}{" "}
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            onClick={() => setLoaded(null)}
          >
            Försök igen
          </button>
        </p>
      )}
    </>
  );
}

// The buyer outside the genebank is held in memory by the caller and never
// reaches the draft or localStorage.
function Body({
  number,
  year,
  firstYear,
  genebankId,
  ownHerd,
  loadHerds,
  existing,
  submitted,
  rabbit,
  canSell,
  addressRequired,
  isPaper,
  onRegister,
  undoable,
  guardTyping,
  memberLookup,
  onSave,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const [acknowledged, setAcknowledged] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [refused, setRefused] = React.useState<React.ReactNode>(null);
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down("sm"));
  const [outside, setOutside] = React.useState(existing?.till === "utanfor");
  const [code, setCode] = React.useState(
    existing && existing.till !== "utanfor" ? existing.till : "",
  );
  const [ar, setAr] = React.useState(existing?.ar ?? year);
  const [manad, setManad] = React.useState<number | null>(
    existing?.manad ?? null,
  );
  const [dag, setDag] = React.useState(
    existing?.dag != null ? String(existing.dag) : "",
  );
  const [buyer, setBuyer] = React.useState<BuyerDraft>(() =>
    buyerDraft(existing?.kopare),
  );
  const [asking, setAsking] = React.useState(false);
  const initialBuyer = buyerDraft(existing?.kopare);
  const buyerChanged = (Object.keys(initialBuyer) as (keyof BuyerDraft)[]).some(
    (k) => buyer[k] !== initialBuyer[k],
  );
  // what would be lost: anything chosen or typed that the row does not already hold
  const changed =
    buyerChanged ||
    outside !== (existing?.till === "utanfor") ||
    code !== (existing && existing.till !== "utanfor" ? existing.till : "") ||
    ar !== (existing?.ar ?? year) ||
    manad !== (existing?.manad ?? null) ||
    dag !== (existing?.dag != null ? String(existing.dag) : "");
  // the buttons ask only about the buyer, as before
  const close = () => (buyerChanged ? setAsking(true) : onClose());
  // K1: a buyer kept across Dra tillbaka, which the seller never reads back. A
  // proposal cannot take it (F1), so a role that may not sell types the buyer.
  const keptId = existing?.kopare_id != null && !existing.kopare;
  const chosen = { till: "utanfor", ar, manad, dag: dag ? Number(dag) : null };
  const date = eventDate(chosen);
  const kept = canSell && keptId && date === rabbit?.kept_buyer_date;
  const removed = outside && buyerRemoved(rabbit, chosen);
  // A sale the report holds, unchanged here: its buyer is stored. A sale only in
  // the draft, or a changed one, needs the buyer again, as Skicka does.
  const stored = outside && storedSale(chosen, submitted);
  const [tried, setTried] = React.useState(false);
  const typed =
    [
      buyer.name,
      buyer.street,
      buyer.postal_code,
      buyer.town,
      buyer.email,
      buyer.phone,
    ].some((v) => v.trim()) || !!buyer.member;
  useLeaveWarning(!!guardTyping && outside && typed);
  const correction =
    rabbit?.registered_buyer_date &&
    (stored || date === rabbit.registered_buyer_date);
  const needsAddress = addressRequired && !correction;
  const mode = buyerMode(buyer, ar, true); // the report has no försäljningsbevis before 2027 (#273)
  // A correction may leave the address empty, and the stored one stays. Half an address would replace it, so an
  // ordinary seller who types any of it gives all of it.
  const strictAddress =
    addressRequired &&
    (needsAddress ||
      mode === "epost" ||
      !!buyer.street.trim() ||
      !!buyer.postal_code.trim());
  const complete = buyerComplete(buyer, strictAddress, ar, true);
  const buyerHalf = typed && !complete;
  const buyerMissing = outside && !kept && !stored && !complete;
  const buyerWanted = outside && !removed && (buyerMissing || buyerHalf);
  const address =
    buyerWanted && mode && mode !== "medlem"
      ? addressErrors(buyer, {
          strict: strictAddress,
          needsLine: mode === "epost",
        })
      : {};
  // Each refusal beside its field, all at once once Spara is pressed.
  const errors = {
    // code is only ever the picker's own choice or the saved buyer, so it needs
    // no list: a slow herd list must not turn Spara into a silent refusal
    herd:
      !outside && !code
        ? "Välj en besättning i genbanken, eller Utanför genbanken."
        : null,
    mode:
      buyerWanted && mode === "medlem"
        ? "Välj en medlem som saknar besättning i genbanken."
        : buyerWanted && !mode
          ? ar < 2027
            ? "Välj om köparen har e-post."
            : "Välj om köparen fick försäljningsbeviset."
          : null,
    name:
      buyerWanted && mode && mode !== "medlem" && !buyer.name.trim()
        ? "Skriv köparens namn."
        : null,
    street: address.street ?? null,
    postal_code: address.postal_code ?? null,
    town: address.town ?? null,
    email:
      buyerWanted && mode === "epost" && !buyer.email.trim()
        ? "Skriv köparens e-post."
        : null,
    // a chosen way without a bevis asks for its reason, also over a kept or stored buyer
    reason:
      outside &&
      !removed &&
      (mode === "epost" || mode === "utan") &&
      ar >= NO_PROOF_REASON_FROM_YEAR &&
      !reasonOf(buyer, mode)
        ? "Välj varför försäljningsbeviset saknas."
        : null,
    month: manad === null ? "Välj månad." : null,
    day: dayError(chosen),
    acknowledge:
      onRegister && !acknowledged
        ? "Kryssa i rutan för att registrera försäljningen."
        : null,
  };
  const problem = Object.values(errors).some(Boolean);
  const shown = (e: string | null) => (tried ? e : null);
  const content = React.useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    // Spara refused: the first field in error takes the focus, and is scrolled to
    if (attempt)
      content.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
  }, [attempt]);

  const sale = (): SaldState => ({
    till: outside ? "utanfor" : code,
    ar,
    manad,
    dag: dag ? Number(dag) : null,
    kopare:
      outside && !removed && complete ? buyerPayload(buyer, ar, true) : null,
    ...(outside && !removed && kept ? { kopare_id: existing.kopare_id } : {}),
  });
  const save = async () => {
    setTried(true);
    if (problem) return setAttempt((n) => n + 1);
    if (!onRegister) return onSave(sale());
    if (busy) return;
    setBusy(true);
    setRefused(null);
    try {
      setRefused(await onRegister(sale())); // the caller closes the dialog when it went through
    } catch {
      setRefused("Det gick inte att nå servern. Försök igen.");
    } finally {
      setBusy(false);
    }
  };
  const s = sale();
  const mailed = !!s.kopare && "email" in s.kopare && !!s.kopare.email;

  return (
    <BackDialog
      open
      busy={busy}
      dirty={changed}
      onAsk={() => setAsking(true)}
      onClose={onClose}
      fullScreen={mobile}
      fullWidth
      maxWidth="sm"
      aria-labelledby="sold-title"
    >
      <DialogTitle id="sold-title" sx={{ pr: 6 }}>
        Såld: {number}
        {!asking && (
          <IconButton
            aria-label="Stäng"
            onClick={close}
            disabled={busy}
            sx={{ position: "absolute", right: 8, top: 8 }}
          >
            <CloseIcon />
          </IconButton>
        )}
      </DialogTitle>
      {asking && (
        <DialogContent>
          <p role="alertdialog" aria-label="Anmälan är inte skickad">
            Anmälan är inte skickad. Stäng ändå?
          </p>
        </DialogContent>
      )}
      <DialogContent
        ref={content}
        dividers={mobile}
        className={styles.detail}
        style={asking ? { display: "none" } : undefined}
      >
        <div className={styles.choices} role="radiogroup" aria-label="Köparen">
          <label className={styles.choice}>
            <input
              type="radio"
              name="sold-to"
              checked={!outside}
              onChange={() => setOutside(false)}
            />
            <span>Besättning i genbanken</span>
          </label>
          <label className={styles.choice}>
            <input
              type="radio"
              name="sold-to"
              checked={outside}
              onChange={() => setOutside(true)}
            />
            <span>Utanför genbanken</span>
          </label>
        </div>
        {!outside && (
          <HerdPicker
            variant="member"
            genebankId={genebankId}
            ownHerd={ownHerd}
            loadHerds={loadHerds}
            label="Köparens besättning"
            value={code}
            onChange={setCode}
            error={shown(errors.herd)}
          />
        )}
        {!outside && code && !!rabbit?.photos && (
          <p className={styles.meta}>
            {t("individual.sell.photosFollow", { count: rabbit.photos })}
          </p>
        )}
        {outside && !removed && (
          <>
            {kept ? (
              <p className={styles.meta}>
                Köparen finns sparad. Lämna fälten tomma om köparen är rätt,
                eller skriv en ny köpare.
              </p>
            ) : (
              stored && (
                <p className={styles.meta}>
                  Köparens uppgifter sparas inte i rapporten. Lämna fälten tomma
                  om köparen är rätt, och fyll i dem om du vill rätta köparen.
                </p>
              )
            )}
            <BuyerFields
              variant="member"
              value={buyer}
              year={ar}
              inReport
              memberLookup={
                memberLookup && { genebankId, reader: memberLookup.reader }
              }
              allowUnknownReason={isPaper}
              addressRequired={strictAddress}
              optional={!buyerWanted && !!(kept || stored)}
              onChange={setBuyer}
              errors={{
                mode: shown(errors.mode) ?? undefined,
                name: shown(errors.name) ?? undefined,
                street: shown(errors.street) ?? undefined,
                postal_code: shown(errors.postal_code) ?? undefined,
                town: shown(errors.town) ?? undefined,
                email: shown(errors.email) ?? undefined,
                reason: shown(errors.reason) ?? undefined,
              }}
            />
            {!kept && !onRegister && mode !== "utan" && (
              <p className={styles.meta}>
                Köparens uppgifter sparas när du skickar rapporten, inte innan.
              </p>
            )}
          </>
        )}
        <div className={styles.grid2}>
          <label className={styles.label}>
            År
            <select
              className={styles.field}
              style={{ width: "100%" }}
              value={ar}
              onChange={(e) => setAr(Number(e.target.value))}
            >
              {Array.from(
                { length: year + 2 - (firstYear ?? year) },
                (_, i) => (firstYear ?? year) + i,
              ).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <div>
            <label className={styles.label}>
              Månad
              <select
                className={styles.field}
                style={{ width: "100%" }}
                value={manad ?? ""}
                aria-invalid={!!shown(errors.month)}
                aria-describedby={
                  shown(errors.month) ? "sold-month-error" : undefined
                }
                onChange={(e) =>
                  setManad(e.target.value ? Number(e.target.value) : null)
                }
              >
                <option value="">Välj månad</option>
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            {shown(errors.month) && (
              <p id="sold-month-error" className={styles.errorText}>
                {errors.month}
              </p>
            )}
          </div>
          <div>
            <label className={styles.label}>
              Dag (frivillig)
              <input
                className={styles.field}
                style={{ width: "100%", boxSizing: "border-box" }}
                inputMode="numeric"
                maxLength={2}
                aria-invalid={!!shown(errors.day)}
                aria-describedby={
                  shown(errors.day) ? "sold-day-error" : undefined
                }
                value={dag}
                onChange={(e) => setDag(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            {shown(errors.day) && (
              <p id="sold-day-error" className={styles.errorText}>
                {errors.day}
              </p>
            )}
          </div>
        </div>
        {onRegister && (
          <>
            <FormControlLabel
              sx={{ m: 0, minHeight: 44, alignItems: "flex-start" }}
              control={
                <Checkbox
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                  sx={{ pt: 0.5 }}
                  slotProps={{
                    input: {
                      "aria-invalid": !!shown(errors.acknowledge),
                      "aria-describedby": shown(errors.acknowledge)
                        ? "sold-ack-error"
                        : undefined,
                    },
                  }}
                />
              }
              slotProps={{
                typography: {
                  sx: {
                    fontSize: 13.5,
                    lineHeight: 1.45,
                    color: "var(--sb-ink-2)",
                    textAlign: "left",
                  },
                },
              }}
              label={
                isPaper
                  ? "Försäljningen står på blanketten."
                  : t("individual.sell.acknowledge")
              }
            />
            {shown(errors.acknowledge) && (
              <p id="sold-ack-error" className={styles.errorText}>
                {errors.acknowledge}
              </p>
            )}
            <p className={styles.meta}>{t("individual.sell.lockNote")}</p>
            {(mailed || undoable) && (
              <p className={styles.meta}>
                {[
                  mailed && "Köparen får ett mejl om vad föreningen sparar.",
                  undoable && "Du kan ångra försäljningen i 7 dagar.",
                ]
                  .filter(Boolean)
                  .join(" ")}
              </p>
            )}
            {refused && (
              <p className={styles.errorText} role="alert">
                {refused}
              </p>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions
        sx={{
          position: "sticky",
          bottom: 0,
          gap: 1,
          flexDirection: mobile ? "column-reverse" : "row",
          "& > *": mobile ? { width: "100%", ml: "0 !important" } : {},
        }}
      >
        <button
          type="button"
          className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
          onClick={asking ? () => setAsking(false) : close}
          disabled={busy}
        >
          {asking ? "Fortsätt" : "Avbryt"}
        </button>
        <button
          type="button"
          className={`sb-btn ${styles.btn}`}
          onClick={asking ? onClose : () => void save()}
          disabled={busy}
        >
          {asking ? "Stäng" : "Spara försäljningen"}
        </button>
      </DialogActions>
    </BackDialog>
  );
}

export function SoldDialog(props: Props) {
  return props.open ? <Body {...props} /> : null;
}
