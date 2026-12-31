"use client";

import { netFailed } from "@/lib/net-failed";
import { useState, useTransition } from "react";
import {
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import {
  addMyPerson,
  createMyGrant,
  removeMyPerson,
  renewMyGrant,
  revokeMyGrant,
} from "./actions";
import { MANUAL_PATH } from "@/lib/constants";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useNotifications } from "@/contexts/NotificationContext";
import { useMode } from "@/lib/mode-context";
import {
  grantIsOpen,
  heldGrantText,
  mainMemberAccess,
  roleChipLabel,
} from "@/lib/herdAccess";
import type { MembershipStatus } from "@/lib/membershipStatus";
import { ROLE_LABELS } from "./types";
import type { MyGrant, MyHerd, MyPerson } from "./types";
import styles from "./profil.module.css";
import { BackDialog } from "@/components/BackDialog";

const EMPTY_FORM = {
  first_name: "",
  last_name: "",
  email: "",
  phone: "",
  role: "familjemedlem" as "familjemedlem" | "skotare",
};

function grantChip(
  g: MyGrant,
  applies: boolean,
  linked: boolean,
  extra: boolean,
): { label: string; className: string } {
  if (g.revoked_at) {
    const what = extra ? "extra åtkomst återkallad" : "återkallad";
    return { label: `${g.herd}: ${what}`, className: "" };
  }
  if (!grantIsOpen(g)) {
    return {
      label: `${g.herd}: utgången ${g.valid_until}`,
      className: styles.badgeWarning,
    };
  }
  const label = g.valid_until ? `${g.herd} t.o.m. ${g.valid_until}` : g.herd;
  return applies
    ? { label, className: linked ? "sb-badge-mossa" : "" }
    : { label: `${label} (gäller inte nu)`, className: "" };
}

export function PersonerClient({
  isMainMember,
  membershipStatus,
  persons,
  herds,
}: {
  isMainMember: boolean;
  membershipStatus: MembershipStatus;
  persons: MyPerson[];
  herds: MyHerd[];
}) {
  const [pending, startTransition] = useTransition();
  const { showSnackbar } = useSnackbar();
  const { addNotification } = useNotifications();
  const env = useMode();
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  // The id only: a grant revoked or changed meanwhile must show in the open dialog.
  const [grantPersonId, setGrantPersonId] = useState<number | null>(null);
  // Gone, and the dialog with it, once the role gives the herds.
  const grantPerson =
    persons.find(
      (p) =>
        p.id === grantPersonId &&
        !mainMemberAccess(p.role, membershipStatus, p.user_id !== null),
    ) ?? null;
  const [grantHerd, setGrantHerd] = useState<number | "">("");
  const [personToRemove, setPersonToRemove] = useState<MyPerson | null>(null);

  const roleAccess = (p: MyPerson) =>
    mainMemberAccess(p.role, membershipStatus, p.user_id !== null);
  const openGrant = (p: MyPerson | null, herdId: number | "") =>
    p?.grants.find((g) => g.herd_id === herdId && grantIsOpen(g));
  // A new grant changes nothing here: a skötare gets a year, which Förnya gives too, and anyone else
  // gets no end date.
  const nothingToGive = (p: MyPerson | null, herdId: number | "") => {
    const held = openGrant(p, herdId);
    return !!held && (p?.role === "skotare" || held.valid_until === null);
  };
  const changesGrant =
    !!openGrant(grantPerson, grantHerd) &&
    !nothingToGive(grantPerson, grantHerd);
  // An extra grant on a herd the role already gives.
  const isExtra = (p: MyPerson, g: MyGrant) =>
    roleAccess(p) !== null && herds.some((h) => h.id === g.herd_id);

  const notify = (
    message: string,
    type: "error" | "warning",
    title: string,
  ) => {
    showSnackbar(message, type);
    addNotification({ title, message, type });
  };

  const handleAdd = () => {
    startTransition(async () => {
      const result = await addMyPerson(
        {
          first_name: form.first_name.trim(),
          last_name: form.last_name.trim(),
          email: form.email.trim() || undefined,
          phone: form.phone.trim() || undefined,
          role: form.role,
        },
        env,
      ).catch(netFailed);
      if (result.ok) {
        setAddOpen(false);
        setForm(EMPTY_FORM);
        if (result.duplicateEmail) {
          notify(
            "Personen är tillagd, men e-postadressen används redan av en annan aktiv person.",
            "warning",
            "Dubblett av e-postadress",
          );
        } else {
          showSnackbar("Person tillagd", "success");
        }
      } else {
        notify(result.error, "error", "Kunde inte lägga till personen");
      }
    });
  };

  const handleGrant = () => {
    if (!grantPerson || grantHerd === "") return;
    startTransition(async () => {
      const result = await createMyGrant(grantPerson.id, grantHerd, env).catch(
        netFailed,
      );
      if (result.ok) {
        setGrantPersonId(null);
        setGrantHerd("");
        showSnackbar(
          changesGrant ? "Åtkomst ändrad" : "Åtkomst beviljad",
          "success",
        );
      } else {
        notify(
          result.error,
          "error",
          changesGrant ? "Kunde inte ändra åtkomsten" : "Kunde inte ge åtkomst",
        );
      }
    });
  };

  const handleRenew = (grantId: number) => {
    startTransition(async () => {
      const result = await renewMyGrant(grantId, env).catch(netFailed);
      if (result.ok) {
        showSnackbar("Åtkomst förnyad", "success");
      } else {
        notify(result.error, "error", "Kunde inte förnya åtkomsten");
      }
    });
  };

  // extra: the role already gives the herd, so only the grant goes away.
  const handleRevoke = (grantId: number, extra: boolean) => {
    startTransition(async () => {
      const result = await revokeMyGrant(grantId, env).catch(netFailed);
      if (result.ok) {
        showSnackbar(
          extra ? "Extra åtkomst återkallad" : "Åtkomst återkallad",
          "success",
        );
      } else {
        notify(result.error, "error", "Kunde inte återkalla åtkomsten");
      }
    });
  };

  const handleRemove = () => {
    if (!personToRemove) return;
    startTransition(async () => {
      const result = await removeMyPerson(personToRemove.id, env).catch(
        netFailed,
      );
      setPersonToRemove(null);
      if (result.ok) {
        showSnackbar("Person borttagen", "success");
      } else {
        notify(result.error, "error", "Kunde inte ta bort personen");
      }
    });
  };

  return (
    <section className="sb-card">
      <div className={styles.cardHead}>
        <h3 className={`sb-h6 ${styles.cardTitle}`}>Personer i medlemskapet</h3>
        {isMainMember && (
          <div className={styles.cellActions}>
            <a
              className="sb-btn sb-btn-ghost sb-btn-sm"
              href={`${MANUAL_PATH}#lägg-till-en-familjemedlem-eller-skötare`}
            >
              Hur gör jag?
            </a>
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              disabled={pending}
              onClick={() => setAddOpen(true)}
            >
              Lägg till person
            </button>
          </div>
        )}
      </div>
      <table className={styles.tbl}>
        <thead>
          <tr>
            <th>Namn</th>
            <th>Roll</th>
            <th>Besättningsåtkomst</th>
            <th className={styles.r} />
          </tr>
        </thead>
        <tbody>
          {persons.map((p) => (
            <tr key={p.id}>
              <td data-label="Namn">
                {p.first_name} {p.last_name}
              </td>
              <td data-label="Roll">{ROLE_LABELS[p.role]}</td>
              <td data-label="Besättningsåtkomst">
                <div className={styles.grantList}>
                  {roleAccess(p) &&
                    herds.map((h) => (
                      <span key={`role-${h.id}`} className={styles.grant}>
                        <span
                          className={`sb-badge ${roleAccess(p) === "now" ? "sb-badge-mossa" : ""}`}
                        >
                          {roleChipLabel(h.herd, roleAccess(p)!)}
                        </span>
                      </span>
                    ))}
                  {p.grants.map((g) => {
                    const chip = grantChip(
                      g,
                      membershipStatus === "active",
                      p.user_id !== null,
                      isExtra(p, g),
                    );
                    return (
                      <span key={g.id} className={styles.grant}>
                        <span className={`sb-badge ${chip.className}`}>
                          {chip.label}
                        </span>
                        {!g.revoked_at && g.valid_until && isMainMember && (
                          <button
                            type="button"
                            className={`sb-btn sb-btn-ghost ${styles.btnXs}`}
                            disabled={pending}
                            onClick={() => handleRenew(g.id)}
                          >
                            Förnya
                          </button>
                        )}
                        {!g.revoked_at && isMainMember && (
                          <button
                            type="button"
                            className={`sb-btn ${styles.btnDanger} ${styles.btnXs}`}
                            disabled={pending}
                            onClick={() => handleRevoke(g.id, isExtra(p, g))}
                          >
                            Återkalla
                          </button>
                        )}
                      </span>
                    );
                  })}
                </div>
              </td>
              <td className={styles.r}>
                {isMainMember && (
                  <div className={styles.cellActions}>
                    {!roleAccess(p) &&
                      herds.some((h) => !nothingToGive(p, h.id)) && (
                        <button
                          type="button"
                          className={`sb-btn sb-btn-ghost ${styles.btnXs}`}
                          disabled={pending}
                          onClick={() => {
                            setGrantPersonId(p.id);
                            setGrantHerd(herds.length === 1 ? herds[0].id : "");
                          }}
                        >
                          Ge åtkomst
                        </button>
                      )}
                    {p.role !== "huvudmedlem" && (
                      <button
                        type="button"
                        className={`sb-btn ${styles.btnDanger} ${styles.btnXs}`}
                        disabled={pending}
                        onClick={() => setPersonToRemove(p)}
                      >
                        Ta bort
                      </button>
                    )}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!isMainMember && (
        <p className={`${styles.hint} ${styles.tblFoot}`}>
          Kontakta huvudmedlemmen för ändringar av medlemskapet.
        </p>
      )}

      <BackDialog
        open={addOpen}
        busy={pending}
        onClose={() => setAddOpen(false)}
        fullWidth
      >
        <DialogTitle>Lägg till person</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 2 }}>
            <TextField
              label="Förnamn"
              required
              value={form.first_name}
              onChange={(e) => setForm({ ...form, first_name: e.target.value })}
            />
            <TextField
              label="Efternamn"
              required
              value={form.last_name}
              onChange={(e) => setForm({ ...form, last_name: e.target.value })}
            />
            <TextField
              type="email"
              label="E-post"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
            <TextField
              label="Telefon"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
            <TextField
              select
              label="Roll"
              value={form.role}
              onChange={(e) =>
                setForm({
                  ...form,
                  role: e.target.value as "familjemedlem" | "skotare",
                })
              }
              helperText="Skötare får tidsbegränsad åtkomst (1 år, förnybar); familjemedlemmar utan tidsgräns."
            >
              <MenuItem value="familjemedlem">Familjemedlem</MenuItem>
              <MenuItem value="skotare">Skötare</MenuItem>
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions>
          <button
            type="button"
            className="sb-btn sb-btn-ghost"
            onClick={() => setAddOpen(false)}
            disabled={pending}
          >
            Avbryt
          </button>
          <button
            type="button"
            className="sb-btn"
            disabled={
              pending || !form.first_name.trim() || !form.last_name.trim()
            }
            onClick={handleAdd}
          >
            Lägg till
          </button>
        </DialogActions>
      </BackDialog>

      <BackDialog
        open={grantPerson !== null}
        busy={pending}
        onClose={() => setGrantPersonId(null)}
        fullWidth
      >
        <DialogTitle>
          {changesGrant ? "Ändra besättningsåtkomst" : "Ge besättningsåtkomst"}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {grantPerson
              ? `${grantPerson.first_name} ${grantPerson.last_name} får redigera vald besättning.`
              : ""}
          </DialogContentText>
          <TextField
            select
            fullWidth
            label="Besättning"
            value={grantHerd}
            helperText={
              changesGrant ? "Åtkomsten gäller då tills vidare." : undefined
            }
            onChange={(e) => setGrantHerd(Number(e.target.value))}
            sx={{
              mt: 2,
              "& .MuiSelect-select.MuiSelect-select": { whiteSpace: "normal" },
            }}
          >
            {herds.map((h) => {
              const held = openGrant(grantPerson, h.id);
              const name = h.herd_name ? `${h.herd} — ${h.herd_name}` : h.herd;
              return (
                <MenuItem
                  key={h.id}
                  value={h.id}
                  disabled={nothingToGive(grantPerson, h.id)}
                  sx={{ whiteSpace: "normal" }}
                >
                  {held
                    ? `${name} (${heldGrantText(held, membershipStatus, grantPerson?.user_id != null)})`
                    : name}
                </MenuItem>
              );
            })}
          </TextField>
        </DialogContent>
        <DialogActions>
          <button
            type="button"
            className="sb-btn sb-btn-ghost"
            onClick={() => setGrantPersonId(null)}
            disabled={pending}
          >
            Avbryt
          </button>
          <button
            type="button"
            className="sb-btn"
            disabled={
              pending ||
              grantHerd === "" ||
              nothingToGive(grantPerson, grantHerd)
            }
            onClick={handleGrant}
          >
            {changesGrant ? "Ändra åtkomst" : "Ge åtkomst"}
          </button>
        </DialogActions>
      </BackDialog>

      <BackDialog
        open={personToRemove !== null}
        busy={pending}
        onClose={() => setPersonToRemove(null)}
      >
        <DialogTitle>Ta bort person?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {personToRemove
              ? `${personToRemove.first_name} ${personToRemove.last_name} tas bort från medlemskapet och all besättningsåtkomst återkallas.`
              : ""}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <button
            type="button"
            className="sb-btn sb-btn-ghost"
            onClick={() => setPersonToRemove(null)}
            disabled={pending}
          >
            Avbryt
          </button>
          <button
            type="button"
            className={`sb-btn ${styles.btnDanger}`}
            disabled={pending}
            onClick={handleRemove}
          >
            Ta bort
          </button>
        </DialogActions>
      </BackDialog>
    </section>
  );
}
