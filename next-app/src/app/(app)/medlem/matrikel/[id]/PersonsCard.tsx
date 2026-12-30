"use client";

import { netFailed } from "@/lib/net-failed";
import { useState, useTransition } from "react";
import { useMode } from "@/lib/mode-context";
import {
  DialogActions,
  DialogContent,
  DialogTitle,
  Menu,
  MenuItem,
  TextField,
} from "@mui/material";
import { SbIcon } from "@/components/shell/SbIcon";
import { ConfirmDialog } from "@/app/(app)/stamboken/(dashboard)/admin/_components/ConfirmDialog";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useNotifications } from "@/contexts/NotificationContext";
import {
  addPerson,
  anonymizePerson,
  createGrant,
  reactivatePerson,
  removePerson,
  renewGrant,
  revokeGrant,
  setMainMember,
  unlinkPersonUser,
  updatePerson,
} from "../actions";
import {
  grantIsOpen,
  heldGrantText,
  mainMemberAccess,
  roleChipLabel,
} from "@/lib/herdAccess";
import { personName, roleLabel } from "../types";
import type { Grant, MembershipDetail, Person } from "../types";
import { KopplaKontoDialog } from "./KopplaKontoDialog";
import ds from "@/styles/ds-admin.module.css";
import styles from "../../medlem.module.css";
import { BackDialog } from "@/components/BackDialog";

/**
 * Kontaktcellen. E-postadressen sätter annars tabellens min-bredd: dess enda
 * naturliga brytpunkt är ett bindestreck, så "member@test.local" hålls ihop.
 * <wbr /> lägger till en mjuk brytpunkt framför @ — adressen bryts alltså bara
 * mellan lokaldel och domän, aldrig mitt i ett ord. Ett telefonnummer (eller
 * vad som helst utan @) renderas som det är.
 */
function contactContent(person: Person) {
  const value = person.email || person.phone;
  if (!value) return "–";
  const at = value.lastIndexOf("@");
  if (at === -1) return value;
  return (
    <>
      {value.slice(0, at)}
      <wbr />
      {value.slice(at)}
    </>
  );
}

// As the API (is_anonymized): the pair GDPR erasure leaves on the row.
const isAnonymized = (p: Person) =>
  p.first_name === "Borttagen" && p.last_name === "person";

function grantIsActive(grant: Grant, person: Person): boolean {
  return !person.end_date && grantIsOpen(grant);
}

type MutationResult =
  | { ok: true }
  | { ok: true; duplicateContactEmail: boolean }
  | { ok: false; error: string };

// A mutation plus the Swedish texts its snackbar/notification uses.
type Mutation = {
  run: () => Promise<MutationResult>;
  errorTitle: string;
  success: string;
};

const ROLE_HELP: Record<string, string> = {
  familjemedlem: "Familjemedlem har åtkomst till alla hushållets besättningar.",
  skotare:
    "Skötare har bara åtkomst till de besättningar personen får, ett år i taget.",
};

const EMPTY_PERSON_FORM = {
  first_name: "",
  last_name: "",
  email: "",
  phone: "",
  role: "familjemedlem",
};

export function PersonsCard({
  membership,
  canEdit,
}: {
  membership: MembershipDetail;
  canEdit: boolean;
}) {
  const env = useMode();
  const [pending, startTransition] = useTransition();
  const { showSnackbar } = useSnackbar();
  const { addNotification } = useNotifications();

  // Person add/edit dialog
  const [personOpen, setPersonOpen] = useState(false);
  const [editPersonId, setEditPersonId] = useState<number | null>(null);
  const [personForm, setPersonForm] = useState(EMPTY_PERSON_FORM);
  // The form as the dialog opened: only the fields the user changed are sent,
  // so a save cannot overwrite what another admin changed meanwhile.
  const [openedForm, setOpenedForm] = useState(EMPTY_PERSON_FORM);
  const editedPerson = membership.persons.find((p) => p.id === editPersonId);
  const editingContact =
    Boolean(membership.organization_name) &&
    editedPerson?.role === "huvudmedlem" &&
    editedPerson.end_date === null;
  // As the API: the name rule applies only when a name or the role changes,
  // so an imported row without a first name can still get its phone fixed.
  const namesAndRoleUnchanged =
    editedPerson !== undefined &&
    personForm.first_name.trim() === editedPerson.first_name.trim() &&
    personForm.last_name.trim() === editedPerson.last_name.trim() &&
    personForm.role === editedPerson.role;

  // Grant dialog
  // The id only: a grant revoked or changed meanwhile must show in the open dialog.
  const [grantPersonId, setGrantPersonId] = useState<number | null>(null);
  // Gone, and the dialog with it, once the role gives the herds.
  const grantPerson =
    membership.persons.find(
      (p) =>
        p.id === grantPersonId &&
        !p.end_date &&
        !mainMemberAccess(
          p.role,
          membership.membership_status,
          p.user !== null,
        ),
    ) ?? null;
  const [grantHerd, setGrantHerd] = useState<number | "">("");
  const [grantValidUntil, setGrantValidUntil] = useState("");

  // Koppla användarkonto dialog
  const [linkPerson, setLinkPerson] = useState<Person | null>(null);

  // Radmenyn ⋯ "Fler åtgärder" — allt utom Redigera bor här så att
  // Åtgärder-kolumnen är två kontroller bred i stället för fem staplade.
  const [menu, setMenu] = useState<{
    anchor: HTMLElement;
    person: Person;
  } | null>(null);
  const menuPerson = menu?.person ?? null;
  const closeMenu = () => setMenu(null);

  // Shared confirm dialog (remove / anonymize / revoke / swap main / unlink)
  const [confirm, setConfirm] = useState<
    ({ title: string; text: string } & Mutation) | null
  >(null);

  const notify = (
    message: string,
    type: "error" | "warning",
    title: string,
  ) => {
    showSnackbar(message, type);
    addNotification({ title, message, type });
  };

  const run = ({ run: fn, errorTitle, success }: Mutation) => {
    startTransition(async () => {
      const result = await fn().catch(netFailed);
      if (!result.ok) {
        notify(result.error, "error", errorTitle);
        return;
      }
      if ("duplicateContactEmail" in result && result.duplicateContactEmail) {
        notify(
          "Personen sparades, men e-postadressen används redan av en annan aktiv person i matrikeln.",
          "warning",
          "Dubblett av e-postadress",
        );
      } else {
        showSnackbar(success, "success");
      }
      setPersonOpen(false);
      setGrantPersonId(null);
      closeConfirm();
    });
  };

  const openAddPerson = () => {
    setEditPersonId(null);
    setPersonForm(EMPTY_PERSON_FORM);
    setPersonOpen(true);
  };

  const openEditPerson = (p: Person) => {
    setEditPersonId(p.id);
    const form = {
      first_name: p.first_name,
      last_name: p.last_name,
      email: p.email ?? "",
      phone: p.phone ?? "",
      role: p.role,
    };
    setPersonForm(form);
    setOpenedForm(form);
    setPersonOpen(true);
  };

  const savePerson = () => {
    const payload = {
      first_name: personForm.first_name,
      last_name: personForm.last_name,
      email: personForm.email || null,
      phone: personForm.phone || null,
    };
    if (editPersonId === null) {
      run({
        run: () =>
          addPerson(membership.id, { ...payload, role: personForm.role }, env),
        errorTitle: "Kunde inte lägga till personen",
        success: "Person tillagd",
      });
    } else {
      // Empty fields are sent as null, as for a new person.
      const now: Record<string, string | null> = {
        ...payload,
        role: personForm.role,
      };
      const opened: Record<string, string | null> = {
        ...openedForm,
        email: openedForm.email || null,
        phone: openedForm.phone || null,
      };
      const changed = Object.fromEntries(
        Object.entries(now).filter(([key, value]) => value !== opened[key]),
      );
      run({
        run: () => updatePerson(membership.id, editPersonId, changed, env),
        errorTitle: "Kunde inte spara personen",
        success: "Person sparad",
      });
    }
  };

  const saveGrant = () => {
    if (!grantPerson || grantHerd === "") return;
    run({
      run: () =>
        createGrant(
          membership.id,
          grantPerson.id,
          {
            herd_id: grantHerd,
            ...(grantValidUntil ? { valid_until: grantValidUntil } : {}),
          },
          env,
        ),
      errorTitle: changesGrant
        ? "Kunde inte ändra åtkomsten"
        : "Kunde inte ge åtkomst",
      success: changesGrant ? "Åtkomst ändrad" : "Åtkomst beviljad",
    });
  };

  const applies = membership.membership_status === "active";
  const roleAccess = (p: Person) =>
    p.end_date
      ? null
      : mainMemberAccess(p.role, membership.membership_status, p.user !== null);
  const roleName = (p: Person) =>
    roleLabel(p.role, membership.organization_name).toLowerCase();
  const openGrantFor = (herdId: number | "") =>
    grantPerson?.grants.find(
      (g) => g.herd_id === herdId && grantIsActive(g, grantPerson),
    );
  const changesGrant = openGrantFor(grantHerd) !== undefined;

  // An extra grant on a herd the role already gives: revoking it takes nothing away.
  const extraAccess = (p: Person, g: Grant) =>
    membership.herds.some((h) => h.id === g.herd_id) ? roleAccess(p) : null;
  // Ids only: the text must follow a role or grant that changes while the dialog is open.
  const [revoking, setRevoking] = useState<{
    personId: number;
    grantId: number;
  } | null>(null);
  const revokeConfirmation = () => {
    const p = membership.persons.find((x) => x.id === revoking?.personId);
    const g = p?.grants.find(
      (x) => x.id === revoking?.grantId && !x.revoked_at,
    );
    if (!p || !g) return null;
    const access = extraAccess(p, g);
    return {
      title: access ? "Återkalla extra åtkomst?" : "Återkalla åtkomst?",
      text:
        access === "now"
          ? `Den extra åtkomsten till ${g.herd} återkallas. Personen har kvar åtkomsten som ${roleName(p)}.`
          : access === "onLink"
            ? `Den extra åtkomsten till ${g.herd} återkallas. Personen får ändå åtkomsten som ${roleName(p)} när kontot är kopplat.`
            : `Personens åtkomst till ${g.herd} återkallas direkt.`,
      run: () => revokeGrant(membership.id, g.id, env),
      errorTitle: "Kunde inte återkalla åtkomsten",
      success: access ? "Extra åtkomst återkallad" : "Åtkomst återkallad",
    };
  };
  const shownConfirm = revoking ? revokeConfirmation() : confirm;
  const closeConfirm = () => {
    setConfirm(null);
    setRevoking(null);
  };

  const openGrant = (p: Person) => {
    setGrantPersonId(p.id);
    setGrantHerd(membership.herds.length === 1 ? membership.herds[0].id : "");
    setGrantValidUntil("");
  };
  const confirmSetMain = (p: Person) =>
    setConfirm({
      title: "Byt huvudmedlem?",
      text: `${p.first_name} ${p.last_name} blir ny huvudmedlem; nuvarande huvudmedlem blir familjemedlem. Bytet sker atomiskt.`,
      run: () => setMainMember(membership.id, p.id, env),
      errorTitle: "Kunde inte byta huvudmedlem",
      success: "Huvudmedlem bytt",
    });
  const confirmRemove = (p: Person) =>
    setConfirm({
      title: "Avsluta person?",
      text: "Personen avslutas i medlemskapet och alla besättningsåtkomster återkallas. Raden finns kvar i historiken och kan återaktiveras, men åtkomsterna kommer inte tillbaka. Ett kopplat konto måste kopplas bort innan personen kan återaktiveras.",
      run: () => removePerson(membership.id, p.id, env),
      errorTitle: "Kunde inte avsluta personen",
      success: "Person avslutad",
    });
  const confirmReactivate = (p: Person) =>
    setConfirm({
      title: "Återaktivera person?",
      text: "Personen blir aktiv i medlemskapet igen med sin tidigare roll. Åtkomster kopplas inte tillbaka, och ett kopplat konto måste först kopplas bort.",
      run: () => reactivatePerson(membership.id, p.id, env),
      errorTitle: "Kunde inte återaktivera personen",
      success: "Person återaktiverad",
    });
  const confirmAnonymize = (p: Person) =>
    setConfirm({
      title: "Anonymisera person?",
      text: "Personuppgifterna ersätts med platshållare, kontaktuppgifter tas bort, personuppgifter i auditloggen maskeras och alla åtkomster återkallas. Detta kan inte ångras.",
      run: () => anonymizePerson(membership.id, p.id, env),
      errorTitle: "Kunde inte anonymisera personen",
      success: "Person anonymiserad",
    });

  return (
    <section className="sb-card">
      <div className={ds["ad-card-head"]}>
        <h3 className={`sb-h6 ${ds["ad-card-title"]}`}>Personer</h3>
        {canEdit ? (
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            onClick={openAddPerson}
            disabled={pending}
          >
            Lägg till person
          </button>
        ) : null}
      </div>
      <div className={styles.tblWrap}>
        <table className={styles.tbl}>
          <thead>
            <tr>
              <th>Namn</th>
              <th>Roll</th>
              <th>Kontakt</th>
              <th>Konto</th>
              <th>Åtkomster</th>
              {canEdit ? <th className={styles.r}>Åtgärder</th> : null}
            </tr>
          </thead>
          <tbody>
            {membership.persons.map((p) => (
              <tr key={p.id}>
                <td data-label="Namn">
                  {personName(p) ||
                    (membership.organization_name && p.role === "huvudmedlem"
                      ? "(ingen namngiven kontaktperson)"
                      : "–")}
                  {p.end_date ? " (avslutad)" : ""}
                </td>
                <td data-label="Roll">
                  {roleLabel(p.role, membership.organization_name)}
                </td>
                <td data-label="Kontakt">{contactContent(p)}</td>
                <td data-label="Konto">
                  {p.user ? (
                    <span className={styles.userCell}>
                      <span className={styles.mono}>
                        {p.user.username ?? p.user.email}
                      </span>
                      {canEdit && (
                        <button
                          type="button"
                          className={`sb-btn sb-btn-ghost ${styles.btnXs}`}
                          disabled={pending}
                          onClick={() =>
                            setConfirm({
                              title: "Koppla bort konto?",
                              text: "Kontot förlorar åtkomsten som medlemskapet ger. Fortsätt?",
                              run: () =>
                                unlinkPersonUser(membership.id, p.id, env),
                              errorTitle: "Kunde inte koppla bort kontot",
                              success: "Konto bortkopplat",
                            })
                          }
                        >
                          Koppla bort
                        </button>
                      )}
                    </span>
                  ) : p.end_date === null && canEdit ? (
                    <button
                      type="button"
                      className={`sb-btn sb-btn-secondary ${styles.btnXs}`}
                      disabled={pending}
                      onClick={() => setLinkPerson(p)}
                    >
                      Koppla konto…
                    </button>
                  ) : (
                    "—"
                  )}
                </td>
                <td data-label="Åtkomster">
                  <div className={styles.badgeRow}>
                    {roleAccess(p)
                      ? membership.herds.map((h) => (
                          <span
                            key={`role-${h.id}`}
                            className={`sb-badge ${roleAccess(p) === "now" ? "sb-badge-mossa" : ""}`}
                          >
                            {roleChipLabel(h.herd, roleAccess(p)!, roleName(p))}
                          </span>
                        ))
                      : null}
                    {p.grants.map((g) => (
                      <span key={g.id} className={styles.grant}>
                        <span
                          className={`sb-badge ${applies && p.user && grantIsActive(g, p) ? "sb-badge-mossa" : ""}`}
                        >
                          {`${g.herd}${g.valid_until ? ` t.o.m. ${g.valid_until}` : ""}${
                            g.revoked_at
                              ? extraAccess(p, g)
                                ? " (extra åtkomst återkallad)"
                                : " (återkallad)"
                              : ""
                          }${!applies && grantIsActive(g, p) ? " (gäller inte nu)" : ""}`}
                        </span>
                        {canEdit && !g.revoked_at ? (
                          <button
                            type="button"
                            className={`sb-btn ${styles.btnDanger} ${styles.btnXs}`}
                            disabled={pending}
                            onClick={() =>
                              setRevoking({ personId: p.id, grantId: g.id })
                            }
                          >
                            Återkalla
                          </button>
                        ) : null}
                      </span>
                    ))}
                    {canEdit && p.end_date === null
                      ? p.grants
                          .filter(
                            (g) => !g.revoked_at && g.valid_until !== null,
                          )
                          .map((g) => (
                            <button
                              key={`renew-${g.id}`}
                              type="button"
                              className={`sb-btn sb-btn-ghost ${styles.btnXs}`}
                              disabled={pending}
                              onClick={() =>
                                run({
                                  run: () =>
                                    renewGrant(membership.id, g.id, env),
                                  errorTitle: "Kunde inte förnya åtkomsten",
                                  success: "Åtkomst förnyad",
                                })
                              }
                            >
                              Förnya {g.herd}
                            </button>
                          ))
                      : null}
                  </div>
                </td>
                {canEdit ? (
                  <td className={styles.r} data-label="Åtgärder">
                    <div className={styles.rowActions}>
                      <button
                        type="button"
                        className={`sb-btn sb-btn-ghost ${styles.btnXs}`}
                        onClick={() => openEditPerson(p)}
                        disabled={pending}
                      >
                        Redigera
                      </button>
                      <button
                        type="button"
                        className={`sb-btn sb-btn-ghost ${styles.btnXs} ${styles.moreBtn}`}
                        aria-label={`Fler åtgärder för ${personName(p) || "kontaktpersonen"}`}
                        aria-haspopup="menu"
                        aria-expanded={menuPerson?.id === p.id}
                        disabled={pending}
                        onClick={(e) =>
                          setMenu({ anchor: e.currentTarget, person: p })
                        }
                      >
                        <SbIcon name="more" size={18} />
                      </button>
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Menu
        anchorEl={menu?.anchor ?? null}
        open={menu !== null}
        onClose={closeMenu}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        {menuPerson &&
          menuPerson.end_date === null &&
          !roleAccess(menuPerson) && (
            <MenuItem
              onClick={() => {
                closeMenu();
                openGrant(menuPerson);
              }}
            >
              Ge åtkomst
            </MenuItem>
          )}
        {menuPerson &&
          menuPerson.end_date === null &&
          menuPerson.role !== "huvudmedlem" && (
            <MenuItem
              onClick={() => {
                closeMenu();
                confirmSetMain(menuPerson);
              }}
            >
              Gör till huvudmedlem
            </MenuItem>
          )}
        {menuPerson && menuPerson.end_date === null && (
          <MenuItem
            className={styles.menuDanger}
            onClick={() => {
              closeMenu();
              confirmRemove(menuPerson);
            }}
          >
            Avsluta
          </MenuItem>
        )}
        {menuPerson &&
          menuPerson.end_date !== null &&
          !isAnonymized(menuPerson) &&
          membership.membership_status !== "inactive" && (
            <MenuItem
              onClick={() => {
                closeMenu();
                confirmReactivate(menuPerson);
              }}
            >
              Återaktivera
            </MenuItem>
          )}
        {menuPerson && (
          <MenuItem
            className={styles.menuDanger}
            onClick={() => {
              closeMenu();
              confirmAnonymize(menuPerson);
            }}
          >
            Anonymisera
          </MenuItem>
        )}
      </Menu>

      <BackDialog
        open={personOpen}
        busy={pending}
        dirty={JSON.stringify(personForm) !== JSON.stringify(openedForm)}
        onClose={() => setPersonOpen(false)}
        fullWidth
      >
        <DialogTitle>
          {editPersonId === null
            ? "Lägg till person"
            : editingContact
              ? "Redigera kontaktperson"
              : "Redigera person"}
        </DialogTitle>
        <DialogContent>
          <div className={styles.dialogBody}>
            <TextField
              label="Förnamn"
              required={!editingContact}
              value={personForm.first_name}
              onChange={(e) =>
                setPersonForm({ ...personForm, first_name: e.target.value })
              }
            />
            <TextField
              label="Efternamn"
              required={!editingContact}
              value={personForm.last_name}
              onChange={(e) =>
                setPersonForm({ ...personForm, last_name: e.target.value })
              }
            />
            <TextField
              label="E-post"
              value={personForm.email}
              onChange={(e) =>
                setPersonForm({ ...personForm, email: e.target.value })
              }
            />
            <TextField
              label="Telefon"
              value={personForm.phone}
              onChange={(e) =>
                setPersonForm({ ...personForm, phone: e.target.value })
              }
            />
            {!(
              editedPerson?.role === "huvudmedlem" &&
              editedPerson.end_date === null
            ) ? (
              <TextField
                select
                label="Roll"
                value={personForm.role}
                onChange={(e) =>
                  setPersonForm({ ...personForm, role: e.target.value })
                }
                helperText={`${ROLE_HELP[personForm.role] ?? ""} Huvudmedlem byts via 'Gör till huvudmedlem'.`.trim()}
              >
                <MenuItem value="familjemedlem">Familjemedlem</MenuItem>
                <MenuItem value="skotare">Skötare</MenuItem>
                {personForm.role === "huvudmedlem" ? (
                  <MenuItem value="huvudmedlem" disabled>
                    Huvudmedlem
                  </MenuItem>
                ) : null}
              </TextField>
            ) : null}
          </div>
        </DialogContent>
        <DialogActions>
          <button
            type="button"
            className="sb-btn sb-btn-ghost"
            onClick={() => setPersonOpen(false)}
            disabled={pending}
          >
            Avbryt
          </button>
          <button
            type="button"
            className="sb-btn"
            onClick={savePerson}
            disabled={
              pending ||
              (!editingContact &&
                !namesAndRoleUnchanged &&
                (!personForm.first_name.trim() || !personForm.last_name.trim()))
            }
          >
            Spara
          </button>
        </DialogActions>
      </BackDialog>

      <BackDialog
        open={grantPerson !== null}
        busy={pending}
        dirty={grantValidUntil !== ""}
        onClose={() => setGrantPersonId(null)}
        fullWidth
      >
        <DialogTitle>
          {changesGrant ? "Ändra besättningsåtkomst" : "Ge besättningsåtkomst"}
        </DialogTitle>
        <DialogContent>
          <div className={styles.dialogBody}>
            <TextField
              select
              label="Besättning"
              sx={{
                "& .MuiSelect-select.MuiSelect-select": {
                  whiteSpace: "normal",
                },
              }}
              value={grantHerd}
              onChange={(e) =>
                setGrantHerd(
                  e.target.value === "" ? "" : Number(e.target.value),
                )
              }
            >
              {membership.herds.map((h) => {
                const held = openGrantFor(h.id);
                const name = h.herd_name
                  ? `${h.herd} — ${h.herd_name}`
                  : h.herd;
                return (
                  <MenuItem
                    key={h.id}
                    value={h.id}
                    sx={{ whiteSpace: "normal" }}
                  >
                    {held
                      ? `${name} (${heldGrantText(held, membership.membership_status, grantPerson?.user != null)})`
                      : name}
                  </MenuItem>
                );
              })}
            </TextField>
            <TextField
              label="Giltig till"
              type="date"
              value={grantValidUntil}
              onChange={(e) => setGrantValidUntil(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
              helperText={
                changesGrant
                  ? `Ändrar den nuvarande åtkomsten. Lämnar du datumet tomt gäller den ${grantPerson?.role === "skotare" ? "ett år från i dag" : "tills vidare"}.`
                  : "Lämna tomt: familjemedlem gäller tills vidare, skötare får +1 år."
              }
            />
          </div>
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
            onClick={saveGrant}
            disabled={pending || grantHerd === ""}
          >
            {changesGrant ? "Ändra åtkomst" : "Ge åtkomst"}
          </button>
        </DialogActions>
      </BackDialog>

      <KopplaKontoDialog
        open={linkPerson !== null}
        person={linkPerson}
        membershipId={membership.id}
        membershipNumber={membership.member_number}
        organizationName={membership.organization_name}
        onClose={() => setLinkPerson(null)}
      />

      <ConfirmDialog
        open={shownConfirm !== null}
        busy={pending}
        title={shownConfirm?.title ?? ""}
        body={shownConfirm?.text ?? ""}
        confirmLabel="Bekräfta"
        confirmColor="error"
        onConfirm={() => shownConfirm && run(shownConfirm)}
        onClose={closeConfirm}
      />
    </section>
  );
}
