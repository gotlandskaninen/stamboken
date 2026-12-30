"use client";

import React from "react";
import {
  Box,
  Checkbox,
  FormControl,
  FormControlLabel,
  FormHelperText,
  FormLabel,
  Radio,
  RadioGroup,
  TextField,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import report from "@/app/(app)/stamboken/(dashboard)/arsrapport/arsrapport.module.css";
import {
  NO_PROOF_REASONS,
  NO_PROOF_REASON_FROM_YEAR,
  type NoProofReason,
} from "@/lib/noProofReason";
import { stockholmToday } from "@/utils/saleRules";
import { BuyerAddressFields } from "./BuyerAddressFields";
import {
  addressErrors,
  joinAddress,
  splitAddress,
  type AddressDraft,
} from "@/lib/buyerAddress";
import {
  BuyerMemberPicker,
  type BuyerMember,
  type MemberLookupAccess,
} from "./BuyerMemberPicker";

export type { BuyerMember, MemberLookupAccess };

/** Admin, matrikeladmin or genebank manager: those who read the matrikel search members freely (#507). */
export const readsMatrikel = (user: {
  is_admin?: boolean;
  is_matrikel_admin?: boolean;
  is_manager?: number[] | null;
}) => !!user.is_admin || !!user.is_matrikel_admin || !!user.is_manager?.length;

/**
 * The buyer outside the association, sent with a sale to GX1/MX1 (ADR-0016). Without a
 * försäljningsbevis (#273): the e-mail only for the association's notice
 * (`notice_only`), or "såld utanför genbanken" with nothing kept (`not_recorded`).
 */
export type SaleBuyer =
  | {
      name: string;
      town: string;
      contact_consent: boolean;
      membership_optin: boolean;
      postal_address?: string;
      email?: string;
      phone?: string;
    }
  | {
      name: string;
      town: string;
      postal_address: string;
      email: string;
      notice_only: true;
      no_proof_reason?: NoProofReason;
    }
  | { not_recorded: true; no_proof_reason?: NoProofReason }
  // a member without a herd in the rabbit's genebank (#507): nothing about them is kept in the sale
  | { member: number };

export { NO_PROOF_REASONS, NO_PROOF_REASON_FROM_YEAR, type NoProofReason };

/**
 * bevis: the buyer got the försäljningsbevis; epost: no bevis, an e-mail; utan: såld utanför genbanken;
 * medlem: a member without a herd in the genebank (#507), whatever the year.
 */
export type BuyerMode = "bevis" | "epost" | "utan" | "medlem";

/**
 * The choices a sale's year has (#273), by its date, not the day it is entered: the bevis from 2026 (the yearly
 * report from 2027, Jonas 2026-11-26). The way without a bevis stays open after 2027 (Jonas 2026-12-10, #501).
 */
export function buyerModes(year: number, inReport = false): BuyerMode[] {
  if (year < (inReport ? 2027 : 2026)) return ["epost", "utan"];
  return ["bevis", "epost", "utan"];
}

export interface BuyerDraft {
  mode: BuyerMode | null;
  name: string;
  street: string;
  postal_code: string;
  town: string;
  email: string;
  phone: string;
  contact_consent: boolean;
  membership_optin: boolean;
  /** "" until chosen; only for a sale without bevis from 2027 (#501). */
  no_proof_reason: NoProofReason | "";
  /** The member chosen in mode "medlem". */
  member: BuyerMember | null;
}

export const EMPTY_BUYER: BuyerDraft = {
  mode: null,
  name: "",
  street: "",
  postal_code: "",
  town: "",
  email: "",
  phone: "",
  contact_consent: false,
  membership_optin: false,
  no_proof_reason: "",
  member: null,
};

/** A typed sale date's year (YYYY-MM-DD), or this year in Stockholm while there is none. */
export const saleYear = (date: string | null | undefined) =>
  date && /^\d{4}-/.test(date)
    ? Number(date.slice(0, 4))
    : stockholmToday().getFullYear();

/** The draft's choice if the year has it, the only one if there is one, else none yet. */
export function buyerMode(
  d: BuyerDraft,
  year: number,
  inReport = false,
): BuyerMode | null {
  if (d.mode === "medlem") return "medlem";
  const modes = buyerModes(year, inReport);
  if (modes.length === 1) return modes[0];
  return d.mode && modes.includes(d.mode) ? d.mode : null;
}

/** A buyer the report or the form already holds, as a draft. */
export function buyerDraft(buyer?: SaleBuyer | null): BuyerDraft {
  if (!buyer) return EMPTY_BUYER;
  if ("member" in buyer)
    return {
      ...EMPTY_BUYER,
      mode: "medlem",
      member: { member_id: buyer.member, name: "", herd: null },
    };
  if ("not_recorded" in buyer)
    return {
      ...EMPTY_BUYER,
      mode: "utan",
      no_proof_reason: buyer.no_proof_reason ?? "",
    };
  const address = splitAddress(buyer.postal_address, buyer.town);
  if ("notice_only" in buyer) {
    const { postal_address: _line, ...rest } = buyer;
    return {
      ...EMPTY_BUYER,
      ...rest,
      ...address,
      no_proof_reason: buyer.no_proof_reason ?? "",
      mode: "epost",
    };
  }
  const { postal_address: _line, ...rest } = buyer;
  return { ...EMPTY_BUYER, ...rest, ...address, mode: "bevis" };
}

/** The reason the draft gives, but never "ville_inte" for a buyer who gave details (#517). */
export const reasonOf = (d: BuyerDraft, mode: BuyerMode | null) =>
  mode === "epost" && d.no_proof_reason === "ville_inte"
    ? ""
    : d.no_proof_reason;

export function buyerComplete(
  d: BuyerDraft,
  addressRequired: boolean,
  year: number,
  inReport = false,
  reasonNeeded = true,
) {
  const mode = buyerMode(d, year, inReport);
  const named = (needsLine: boolean) =>
    !!d.name.trim() &&
    !Object.keys(addressErrors(d, { strict: addressRequired, needsLine }))
      .length;
  const reasoned =
    !reasonNeeded || year < NO_PROOF_REASON_FROM_YEAR || !!reasonOf(d, mode);
  if (mode === "medlem") return !!d.member && !d.member.herd;
  if (mode === "utan") return reasoned;
  if (mode === "epost") return named(true) && !!d.email.trim() && reasoned;
  return mode === "bevis" && named(false);
}

/** E-mail and phone only with a yes: a field hidden by an unticked box is never sent. */
export function buyerPayload(
  d: BuyerDraft,
  year: number,
  inReport = false,
  reasonNeeded = true,
): SaleBuyer {
  const mode = buyerMode(d, year, inReport);
  const reason =
    reasonNeeded && year >= NO_PROOF_REASON_FROM_YEAR && reasonOf(d, mode)
      ? { no_proof_reason: reasonOf(d, mode) as NoProofReason }
      : {};
  if (mode === "medlem" && d.member) return { member: d.member.member_id };
  if (mode === "utan") return { not_recorded: true, ...reason };
  if (mode === "epost")
    return {
      name: d.name.trim(),
      town: d.town.trim(),
      postal_address: joinAddress(d),
      email: d.email.trim(),
      notice_only: true,
      ...reason,
    };
  const kept = (field: "email" | "phone", ok: boolean) =>
    ok && d[field].trim() ? { [field]: d[field].trim() } : {};
  const contactAllowed = d.contact_consent || d.membership_optin;
  return {
    name: d.name.trim(),
    town: d.town.trim(),
    contact_consent: d.contact_consent,
    membership_optin: d.membership_optin,
    // the town alone is no address
    ...(d.street.trim() || d.postal_code.trim()
      ? { postal_address: joinAddress(d) }
      : {}),
    ...kept("email", contactAllowed),
    ...kept("phone", contactAllowed),
  };
}

/**
 * The choice the sale's year has (#273), then its fields: with the bevis, name and address (street,
 * postcode, postort), the buyer's two yeses and the e-mail and phone they allow, and the bevis note;
 * without, name, address and e-mail for the notice, or nothing.
 */
export function BuyerFields({
  value,
  onChange,
  year,
  inReport = false,
  size,
  addressRequired = false,
  optional = false,
  errors,
  variant,
  allowUnknownReason = false,
  reasonNeeded = true,
  memberLookup,
  onChooseHerd,
}: {
  value: BuyerDraft;
  onChange: (value: BuyerDraft) => void;
  /** The sale's year, which decides the choice. */
  year: number;
  /** The yearly report, which has no bevis for 2026 sales. */
  inReport?: boolean;
  size?: "small" | "medium";
  addressRequired?: boolean;
  /** The buyer may be left empty: a kept or stored one. */
  optional?: boolean;
  /** The yearly report's member: the report's larger fields, labels above (RegisterFromCertificate's too). */
  variant?: "member";
  /** The genebank manager enters a sale from a paper that does not say why the bevis is missing (#501). */
  allowUnknownReason?: boolean;
  /** False when a bevis is at hand: the reason explains a missing bevis, so it is not asked (#501). */
  reasonNeeded?: boolean;
  /**
   * The buyer may be a member without a herd in the genebank (#507): who may search, and in which genebank.
   * Absent where nobody is signed in (the report's link): there the choice is not offered.
   */
  memberLookup?: MemberLookupAccess;
  /** The chosen member has a herd in the genebank: the caller can offer to pick it as the buyer's herd. */
  onChooseHerd?: (herd: string) => void;
  /** A refusal beside its field: aria-invalid, and the text as the field's description. */
  errors?: Partial<
    Record<
      | "mode"
      | "name"
      | "street"
      | "postal_code"
      | "town"
      | "phone"
      | "email"
      | "reason",
      string
    >
  >;
}) {
  const { t } = useTranslation();
  const legend = React.useId();
  const modes = buyerModes(year, inReport);
  const mode = buyerMode(value, year, inReport);
  const bevis = modes.includes("bevis");
  const set = (changes: Partial<BuyerDraft>) =>
    onChange({ ...value, ...changes });
  const field = (
    key: "name" | "email" | "phone",
    label: string,
    required = false,
  ) => (
    <TextField
      label={label}
      value={value[key]}
      onChange={(e) => set({ [key]: e.target.value })}
      required={required}
      error={!!errors?.[key]}
      helperText={errors?.[key]}
      fullWidth
      size={size}
      slotProps={{ htmlInput: { maxLength: 200 } }}
    />
  );
  const address = (needsLine: boolean) => (
    <BuyerAddressFields
      value={value as AddressDraft}
      onChange={set}
      errors={errors}
      strict={addressRequired}
      needsLine={needsLine}
      quiet={optional}
      size={size}
    />
  );
  const box = (key: "contact_consent" | "membership_optin", label: string) => (
    <FormControlLabel
      sx={{ alignItems: "flex-start", ml: 0 }}
      control={
        <Checkbox
          checked={value[key]}
          onChange={(e) => set({ [key]: e.target.checked })}
          sx={{ pt: 0.5 }}
        />
      }
      label={label}
    />
  );
  const reasonField = () =>
    reasonNeeded &&
    year >= NO_PROOF_REASON_FROM_YEAR && (
      <TextField
        select
        label={t("individual.sell.buyerNoProofReason")}
        value={reasonOf(value, mode)}
        onChange={(e) =>
          set({ no_proof_reason: e.target.value as NoProofReason | "" })
        }
        required
        error={!!errors?.reason}
        helperText={errors?.reason}
        fullWidth
        size={size}
        slotProps={{
          select: { native: true },
          inputLabel: { shrink: true },
        }}
        data-testid="sell-no-proof-reason"
      >
        <option value="">
          {t("individual.sell.buyerNoProofReasonChoose")}
        </option>
        {NO_PROOF_REASONS.filter(
          (r) =>
            (allowUnknownReason || r !== "framgar_inte") &&
            (mode !== "epost" || r !== "ville_inte"),
        ).map((r) => (
          <option key={r} value={r}>
            {t(`individual.sell.buyerReason_${r}`)}
          </option>
        ))}
      </TextField>
    );
  const note = (text: string) => (
    <Box
      sx={{
        fontSize: variant === "member" ? 15 : 13,
        color: variant === "member" ? "var(--sb-ink-2)" : "var(--sb-ink-3)",
      }}
    >
      {text}
    </Box>
  );
  return (
    <Box
      sx={{ display: "flex", flexDirection: "column", gap: 2 }}
      className={variant === "member" ? report.memberFields : undefined}
      data-testid="sell-buyer"
    >
      {memberLookup && (
        <FormControl>
          <FormLabel id={`${legend}-who`}>
            {t("individual.sell.buyerIs")}
          </FormLabel>
          <RadioGroup
            aria-labelledby={`${legend}-who`}
            value={mode === "medlem" ? "medlem" : "annan"}
            onChange={(e) =>
              set({ mode: e.target.value === "medlem" ? "medlem" : null })
            }
          >
            <FormControlLabel
              value="annan"
              control={<Radio />}
              label={t("individual.sell.buyerIsOther")}
            />
            <FormControlLabel
              value="medlem"
              control={<Radio />}
              label={t("individual.sell.buyerIsMember")}
            />
          </RadioGroup>
        </FormControl>
      )}
      {mode === "medlem" && memberLookup && (
        <BuyerMemberPicker
          value={value.member}
          onChange={(member) => set({ member })}
          access={memberLookup}
          size={size}
          onChooseHerd={onChooseHerd}
        />
      )}
      {mode === "medlem" && errors?.mode && (
        <FormHelperText error>{errors.mode}</FormHelperText>
      )}
      {mode !== "medlem" && modes.length > 1 && (
        <FormControl error={!!errors?.mode}>
          <FormLabel id={legend}>
            {t(
              bevis
                ? "individual.sell.buyerGotBevis"
                : "individual.sell.buyerHasEmail",
            )}
          </FormLabel>
          <RadioGroup
            aria-labelledby={legend}
            value={mode ?? ""}
            onChange={(e) => set({ mode: e.target.value as BuyerMode })}
          >
            {modes.map((m) => (
              <FormControlLabel
                key={m}
                value={m}
                control={
                  <Radio
                    // a refused Spara focuses the first field in error (SoldDialog)
                    slotProps={{
                      input: {
                        "aria-invalid": errors?.mode ? true : undefined,
                      },
                    }}
                  />
                }
                label={t(
                  `individual.sell.buyerMode_${m}${bevis ? "_bevis" : ""}`,
                )}
              />
            ))}
          </RadioGroup>
          {errors?.mode && <FormHelperText>{errors.mode}</FormHelperText>}
        </FormControl>
      )}
      {mode === "epost" && (
        <>
          {field("name", t("individual.sell.buyerName"), true)}
          {address(true)}
          {field("email", t("individual.sell.buyerEmail"), true)}
          {note(t("individual.sell.buyerNoticeNote"))}
          {reasonField()}
        </>
      )}
      {mode === "utan" && (
        <>
          {note(t("individual.sell.buyerNotRecordedNote"))}
          {reasonField()}
        </>
      )}
      {mode === "bevis" && (
        <>
          {field("name", t("individual.sell.buyerName"), true)}
          {address(false)}
          {box("contact_consent", t("individual.sell.buyerContactConsent"))}
          {box("membership_optin", t("individual.sell.buyerMembershipOptin"))}
          {(value.contact_consent || value.membership_optin) && (
            <>
              {field("email", t("individual.sell.buyerEmail"))}
              {field("phone", t("individual.sell.buyerPhone"))}
            </>
          )}
          {/* the report's sale has happened: the bevis was given or not */}
          {variant !== "member" && note(t("individual.sell.buyerNote"))}
        </>
      )}
    </Box>
  );
}
