"use client";

import { netFailed } from "@/lib/net-failed";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useMode } from "@/lib/mode-context";
import { useRouter } from "next/navigation";
import {
  Checkbox,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  TextField,
} from "@mui/material";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useNotifications } from "@/contexts/NotificationContext";
import {
  CREATABLE_STATUSES,
  MEMBERSHIP_STATUS,
  type MembershipStatus,
} from "@/lib/membershipStatus";
import { formatPostalCode, isValidPostalCode } from "@/lib/postal";
import { createMembership, getPendingApplications } from "./actions";
import {
  OrganizationFields,
  organizationForm,
  organizationIsValid,
  organizationValues,
} from "./OrganizationFields";
import ds from "@/styles/ds-admin.module.css";
import styles from "../medlem.module.css";
import type { PendingApplication } from "./types";
import { BackDialog } from "@/components/BackDialog";
import { afterBackStep } from "@/hooks/useBackStep";

const comparable = (s: string) =>
  s.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("sv");

const EMPTY_CREATE_FORM = {
  organization: organizationForm({
    organization_name: null,
    organization_number: null,
  }),
  first_name: "",
  last_name: "",
  email: "",
  phone: "",
  address: "",
  postal_code: "",
  city: "",
  membership_status: "active" as MembershipStatus,
  allocate: true,
};

/** Masthead affordance — owns the open state so the RSC page stays a server component. */
export function NewMembershipButton() {
  const [open, setOpen] = useState(false);
  // Remount the dialog on every open: its form state lives in useState, so a
  // draft cancelled with Avbryt/Escape would otherwise come back prefilled
  // with the previous person's data.
  const [session, setSession] = useState(0);
  // Read on every open (#362), not by refreshing the page: a list that fails there takes the form with it.
  const [applications, setApplications] = useState<PendingApplication[] | null>(
    [],
  );
  const [checking, startCheck] = useTransition();
  const check = () =>
    startCheck(async () => {
      // A rejected action would reach the error page, and the form with it.
      setApplications(await getPendingApplications().catch(() => null));
    });
  return (
    <>
      <button
        type="button"
        className="sb-btn sb-btn-sm"
        onClick={() => {
          setSession((s) => s + 1);
          setOpen(true);
          setApplications([]); // no hits from the last open while reading
          check();
        }}
      >
        Nytt medlemskap
      </button>
      <NewMembershipDialog
        key={session}
        open={open}
        onClose={() => setOpen(false)}
        pendingApplications={applications}
        checking={checking}
        onCheck={check}
      />
    </>
  );
}

export function NewMembershipDialog({
  open,
  onClose,
  pendingApplications = [],
  checking = false,
  onCheck,
}: {
  open: boolean;
  onClose: () => void;
  /** null: they could not be read. */
  pendingApplications?: PendingApplication[] | null;
  /** They are being read again; nothing can be created until that is done. */
  checking?: boolean;
  onCheck?: () => void;
}) {
  const router = useRouter();
  const env = useMode();
  const { showSnackbar } = useSnackbar();
  const { addNotification } = useNotifications();
  const [form, setForm] = useState(EMPTY_CREATE_FORM);
  const [pending, startTransition] = useTransition();
  const postalOk = isValidPostalCode(form.postal_code);
  const namesOk =
    form.organization.enabled ||
    (form.first_name.trim() && form.last_name.trim());

  // Same whole name or same e-mail as a waiting application (#362). A warning only.
  const name = comparable(`${form.first_name} ${form.last_name}`);
  const email = comparable(form.email);
  const waiting = pendingApplications?.filter(
    (a) =>
      (form.first_name.trim() &&
        form.last_name.trim() &&
        comparable(`${a.first_name} ${a.last_name}`) === name) ||
      (email && comparable(a.email) === email),
  );

  const submit = () => {
    startTransition(async () => {
      const result = await createMembership(
        {
          ...(form.organization.enabled &&
            organizationValues(form.organization)),
          first_name: form.first_name.trim(),
          last_name: form.last_name.trim(),
          email: form.email || null,
          phone: form.phone || null,
          address: form.address || null,
          postal_code: form.postal_code || null,
          city: form.city || null,
          membership_status: form.membership_status,
          allocate: form.allocate,
        },
        env,
      ).catch(netFailed);
      if (!result.ok) {
        showSnackbar(result.error, "error");
        addNotification({
          title: "Kunde inte skapa medlemskap",
          message: result.error,
          type: "error",
        });
        return;
      }
      setForm(EMPTY_CREATE_FORM);
      showSnackbar("Medlemskap skapat", "success");
      const { id } = result;
      if (id) afterBackStep(() => router.push(`/medlem/matrikel/${id}`));
      onClose();
    });
  };

  return (
    <BackDialog
      open={open}
      busy={pending}
      dirty={JSON.stringify(form) !== JSON.stringify(EMPTY_CREATE_FORM)}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle>Nytt medlemskap</DialogTitle>
      <DialogContent>
        <div className={styles.dialogBody}>
          <OrganizationFields
            form={form.organization}
            onChange={(organization) => setForm({ ...form, organization })}
          />
          <TextField
            label={
              form.organization.enabled ? "Kontaktpersonens förnamn" : "Förnamn"
            }
            required={!form.organization.enabled}
            value={form.first_name}
            onChange={(e) => setForm({ ...form, first_name: e.target.value })}
          />
          <TextField
            label={
              form.organization.enabled
                ? "Kontaktpersonens efternamn"
                : "Efternamn"
            }
            required={!form.organization.enabled}
            value={form.last_name}
            onChange={(e) => setForm({ ...form, last_name: e.target.value })}
          />
          <TextField
            label="E-post"
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          {!waiting && (
            <div
              className={`${ds["ad-banner"]} ${ds["ad-banner-warning"]}`}
              role="status"
            >
              <p>
                Det gick inte att kontrollera om det finns en väntande ansökan.
              </p>
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                disabled={checking}
                onClick={onCheck}
              >
                Försök igen
              </button>
            </div>
          )}
          {waiting?.map((a) => (
            <div
              key={a.id}
              className={`${ds["ad-banner"]} ${ds["ad-banner-warning"]}`}
              role="status"
            >
              Det finns en väntande ansökan från {a.first_name} {a.last_name},
              inskickad {new Date(a.created_at).toLocaleString("sv-SE")}.{" "}
              {pending ? (
                "Godkänn den i stället"
              ) : (
                <Link href={`/medlem/ansokningar/${a.id}`}>
                  Godkänn den i stället
                </Link>
              )}
              .
            </div>
          ))}
          <TextField
            label="Telefon"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
          <TextField
            label="Gatuadress"
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
          />
          <TextField
            label="Postnummer"
            value={form.postal_code}
            onChange={(e) => setForm({ ...form, postal_code: e.target.value })}
            onBlur={() =>
              setForm((f) => ({
                ...f,
                postal_code: formatPostalCode(f.postal_code),
              }))
            }
            error={!postalOk}
            helperText={
              postalOk ? "5 siffror" : "Postnummer ska vara fem siffror"
            }
            slotProps={{ htmlInput: { inputMode: "numeric", maxLength: 6 } }}
          />
          <TextField
            label="Postort"
            value={form.city}
            onChange={(e) => setForm({ ...form, city: e.target.value })}
            slotProps={{ htmlInput: { maxLength: 100 } }}
          />
          <TextField
            select
            label="Status"
            value={form.membership_status}
            onChange={(e) =>
              setForm({
                ...form,
                membership_status: e.target.value as MembershipStatus,
              })
            }
          >
            {CREATABLE_STATUSES.map((s) => (
              <MenuItem key={s} value={s}>
                {MEMBERSHIP_STATUS[s].label}
              </MenuItem>
            ))}
          </TextField>
          <FormControlLabel
            control={
              <Checkbox
                checked={form.allocate}
                onChange={(e) =>
                  setForm({ ...form, allocate: e.target.checked })
                }
              />
            }
            label="Tilldela medlemsnummer automatiskt"
          />
        </div>
      </DialogContent>
      <DialogActions>
        <button
          type="button"
          className="sb-btn sb-btn-ghost"
          disabled={pending}
          onClick={onClose}
        >
          Avbryt
        </button>
        <button
          type="button"
          className="sb-btn"
          disabled={
            pending ||
            checking ||
            !namesOk ||
            !organizationIsValid(form.organization) ||
            !postalOk
          }
          onClick={submit}
        >
          {pending ? "Skapar..." : checking ? "Kontrollerar..." : "Skapa"}
        </button>
      </DialogActions>
    </BackDialog>
  );
}
