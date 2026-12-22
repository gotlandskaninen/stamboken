"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Avatar, FormControlLabel, Switch } from "@mui/material";
import type { AdminUserDetail, PrivilegeEntry } from "../../_lib/types";
import { fieldLabel, operationLabel, rowTitle } from "../../_lib/auditLabels";
import { LEVEL_TEXT } from "../../_lib/auditValues";
import { ConfirmDialog } from "../../_components/ConfirmDialog";
import ds from "@/styles/ds-admin.module.css";
import styles from "../../admin.module.css";
import {
  RolePicker,
  type GenebankOption,
  type HerdOption,
} from "../../_components/RolePicker";
import {
  eraseAccount,
  grantRole,
  logoutEverywhere,
  removeGoogleLogin,
  resetPassword,
  revokeRole,
  setAccountActive,
  setValidated,
  setV2ProdAccess,
  updateUserProfile,
  type ActionError,
} from "../actions";

export type AuditRow = {
  id: number;
  changed_at: string;
  operation: string;
  changed_by: string;
  changed_fields: string[] | null;
  // Already present in the /v2/admin/audit-log payload (see
  // system/audit/AuditLogClient.tsx:17-27) — consumed here for rowTitle().
  table_name: string;
  record_id: string;
};

type HerdWithActive = HerdOption & { is_active: boolean };

function DetailCard({
  title,
  pad = true,
  children,
}: {
  title: string;
  pad?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="sb-card">
      <div className={ds["ad-card-head"]}>
        <h3 className={`sb-h6 ${ds["ad-card-title"]}`}>{title}</h3>
      </div>
      <div className={pad ? ds["ad-card-body"] : undefined}>{children}</div>
    </section>
  );
}

// surfaces/admin-ui.jsx:15-20
const OP_BADGE: Record<string, string> = {
  INSERT: "sb-badge-mossa",
  UPDATE: "sb-badge-himmel",
  DELETE: "ad-badge-danger",
};

export function UserEditClient({
  detail,
  actorId,
  genebanks,
  herds,
  recentAudit,
  auditTitles,
  concurrentEditWarning,
}: {
  detail: AdminUserDetail;
  actorId: number;
  genebanks: GenebankOption[];
  herds: HerdWithActive[];
  recentAudit: AuditRow[];
  /** Vad varje rad gäller, {radens id: titel}. */
  auditTitles?: Record<string, string>;
  concurrentEditWarning: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [plaintext, setPlaintext] = useState<string | null>(null);
  // Only the profile fields the admin has typed in. The others show the
  // server's current values, so a save after a refresh never writes back a
  // value another admin changed meanwhile.
  const [edits, setEdits] = useState<{ fullname?: string; email?: string }>({});
  const fullname = edits.fullname ?? detail.fullname ?? "";
  const email = edits.email ?? detail.email ?? "";
  const [activeDialogOpen, setActiveDialogOpen] = useState(false);
  const [logoutDialogOpen, setLogoutDialogOpen] = useState(false);
  const [googleDialogOpen, setGoogleDialogOpen] = useState(false);
  const [eraseDialogOpen, setEraseDialogOpen] = useState(false);
  const [selfRevoke, setSelfRevoke] = useState<PrivilegeEntry | null>(null);
  // Google-only accounts can lack a username (hbuser.username is nullable).
  const displayName = detail.username ?? detail.email;
  // erase_account leaves the row with this e-mail (#250).
  const erased = detail.email === `raderad-${detail.id}`;

  // Runs a Server Action; ApiError/pre-check failures come back as
  // { error } and render in the red banner. A successful one stays on the
  // page (#249): its revalidation re-renders the new state, and a short
  // confirmation says it was saved.
  const run = (action: () => Promise<ActionError | void>) => {
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await action();
      if (result && "error" in result) setError(result.error);
      else setSaved(true);
    });
  };

  const gbName = (id: number) =>
    genebanks.find((g) => g.id === id)?.name ?? `genbank ${id}`;
  const herdLabel = (id: number) => {
    const h = herds.find((x) => x.id === id);
    return h
      ? `${h.herd}${h.herd_name ? ` — ${h.herd_name}` : ""}`
      : `besättning ${id}`;
  };
  const roleLabel = (p: PrivilegeEntry) => {
    // types.ts merges manager+viewer into one union member, so isolate the
    // owner and the unscoped (admin, matrikel_admin) cases first — the
    // remaining member carries `genebank`.
    if (p.level === "admin") return "Administratör";
    if (p.level === "matrikel_admin") return "Matrikeladministratör";
    if (p.level === "owner") return `Besättningsägare — ${herdLabel(p.herd)}`;
    if (p.level === "manager")
      return `Genbanksansvarig — ${gbName(p.genebank)}`;
    return p.level === "helper"
      ? `Genbankshjälpare — ${gbName(p.genebank)}`
      : `Läsrätt till ${gbName(p.genebank)}`;
  };

  // Handoff nivåbadge (README:45): Administratör skog, Genbanksansvarig
  // mossa, Besättningsägare himmel, Läsrätt neutral.
  const LEVEL_BADGE: Record<PrivilegeEntry["level"], string> = {
    admin: "sb-badge-skog",
    matrikel_admin: "sb-badge-lera",
    manager: "sb-badge-mossa",
    helper: "sb-badge-mossa",
    viewer: "",
    owner: "sb-badge-himmel",
  };
  const roleTarget = (p: PrivilegeEntry) => {
    if (p.level === "admin" || p.level === "matrikel_admin") return null;
    if (p.level === "owner") return herdLabel(p.herd);
    return gbName(p.genebank);
  };

  const handleRevoke = (role: PrivilegeEntry) => {
    // Removing one's OWN admin entry gets a confirm modal.
    // The last-admin hard blocks (cases 1–2) live in the revokeRole
    // pre-check + the authoritative backend 409 → red banner here.
    if (role.level === "admin" && detail.id === actorId) {
      setSelfRevoke(role);
      return;
    }
    run(() => revokeRole(detail.id, role));
  };

  return (
    <>
      {erased && (
        <div
          role="status"
          className={`${ds["ad-banner"]} ${ds["ad-banner-warning"]}`}
        >
          Kontots uppgifter är raderade. Raden finns kvar som{" "}
          {`raderad-${detail.id}`}, eftersom andra uppgifter pekar på den.
        </div>
      )}
      {!detail.is_active && (
        <div
          role="alert"
          className={`${ds["ad-banner"]} ${ds["ad-banner-danger"]}`}
        >
          Kontot är inaktiverat
        </div>
      )}
      {concurrentEditWarning && (
        <div
          role="status"
          className={`${ds["ad-banner"]} ${ds["ad-banner-warning"]}`}
        >
          {concurrentEditWarning}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className={`${ds["ad-banner"]} ${ds["ad-banner-danger"]}`}
        >
          {error}
        </div>
      )}
      {saved && (
        <div
          role="status"
          className={`${ds["ad-banner"]} ${ds["ad-banner-success"]}`}
        >
          Ändringen är sparad.
        </div>
      )}

      <div className={ds["ad-detail-grid"]}>
        <div className={ds["ad-col"]}>
          {/* An erased account has nothing left to edit (#250). */}
          {!erased && (
            <>
              {/* Edit profile — username is immutable. */}
              <DetailCard title="Profil">
                <div className={ds["ad-form"]}>
                  <div>
                    <label className="sb-label" htmlFor="ad-username">
                      Användarnamn
                    </label>
                    <input
                      id="ad-username"
                      className="sb-input"
                      value={detail.username ?? ""}
                      disabled
                      readOnly
                    />
                  </div>
                  <div>
                    <label className="sb-label" htmlFor="ad-fullname">
                      Fullständigt namn
                    </label>
                    <input
                      id="ad-fullname"
                      className="sb-input"
                      value={fullname}
                      onChange={(e) => {
                        setSaved(false);
                        setEdits({ ...edits, fullname: e.target.value });
                      }}
                    />
                  </div>
                  <div>
                    <label className="sb-label" htmlFor="ad-email">
                      E-post
                    </label>
                    <input
                      id="ad-email"
                      className="sb-input"
                      value={email}
                      onChange={(e) => {
                        setSaved(false);
                        setEdits({ ...edits, email: e.target.value });
                      }}
                    />
                  </div>
                  <div>
                    <button
                      type="button"
                      className="sb-btn"
                      disabled={pending || Object.keys(edits).length === 0}
                      onClick={() =>
                        run(async () => {
                          const result = await updateUserProfile(
                            detail.id,
                            edits,
                          );
                          if (!result) setEdits({}); // the saved values come back from the server
                          return result;
                        })
                      }
                    >
                      Spara
                    </button>
                  </div>
                </div>
              </DetailCard>

              {/* Roles — expanded entries with resolved names + RolePicker. */}
              <DetailCard title="Roller">
                {detail._privileges.length === 0 ? (
                  <p className={ds["ad-hint"]}>Inga roller tilldelade.</p>
                ) : (
                  <ul className={styles["ad-role-list"]}>
                    {detail._privileges.map((p, i) => {
                      const herd =
                        p.level === "owner"
                          ? herds.find((h) => h.id === p.herd)
                          : undefined;
                      return (
                        <li
                          key={`${p.level}-${i}`}
                          className={styles["ad-role-row"]}
                        >
                          <span className={`sb-badge ${LEVEL_BADGE[p.level]}`}>
                            {LEVEL_TEXT[p.level]}
                          </span>
                          {roleTarget(p) && (
                            <span className={styles["ad-role-target"]}>
                              {herd ? (
                                <Link
                                  href={`/stamboken/admin/besattningar/${herd.herd}`}
                                  className="sb-link"
                                >
                                  {roleTarget(p)}
                                </Link>
                              ) : (
                                roleTarget(p)
                              )}
                            </span>
                          )}
                          {/* The herd's status in words, not only colour (#214). */}
                          {herd &&
                            (herd.is_active ? (
                              <span className="sb-badge sb-badge-mossa">
                                Aktiv
                              </span>
                            ) : (
                              <span className="sb-badge">Inaktiv</span>
                            ))}
                          <button
                            type="button"
                            className={`sb-btn sb-btn-ghost sb-btn-sm ${styles["ad-role-remove"]}`}
                            aria-label={`Ta bort ${roleLabel(p)}`}
                            disabled={pending}
                            onClick={() => handleRevoke(p)}
                          >
                            Ta bort
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <hr className="sb-rule" />
                <div className={styles["ad-role-add"]}>
                  <RolePicker
                    genebanks={genebanks}
                    herds={herds.filter((h) => h.is_active)}
                    disabled={pending}
                    onGrant={(role) => run(() => grantRole(detail.id, role))}
                  />
                </div>
              </DetailCard>

              {/* Password reset — plaintext shown exactly once. */}
              <DetailCard title="Lösenord">
                {plaintext === null ? (
                  <>
                    <p className={ds["ad-hint"]}>
                      Det nya lösenordet visas endast en gång. Skicka det via en
                      säker kanal — inte sms eller e-post.
                    </p>
                    <button
                      type="button"
                      className="sb-btn sb-btn-secondary"
                      disabled={pending}
                      onClick={() => {
                        setError(null);
                        startTransition(async () => {
                          const result = await resetPassword(detail.id);
                          if ("error" in result) setError(result.error);
                          else setPlaintext(result.plaintext);
                        });
                      }}
                    >
                      Återställ lösenord
                    </button>
                  </>
                ) : (
                  <div
                    className={`${ds["ad-banner"]} ${ds["ad-banner-warning"]}`}
                    data-tyck-till="dolj"
                  >
                    <div>
                      <strong>Nytt lösenord för {displayName}:</strong>{" "}
                      <code>{plaintext}</code>
                    </div>
                    <p>
                      Detta lösenord visas endast en gång. Skicka det till
                      användaren via en säker kanal, till exempel Signal eller
                      telefonsamtal. Använd inte sms eller e-post.
                    </p>
                    <div className={styles["ad-role-add"]}>
                      <button
                        type="button"
                        className="sb-btn sb-btn-secondary sb-btn-sm"
                        onClick={() => navigator.clipboard.writeText(plaintext)}
                      >
                        Kopiera
                      </button>
                      <button
                        type="button"
                        className="sb-btn sb-btn-sm"
                        onClick={() => {
                          // [Klar] → back to the user detail view.
                          setPlaintext(null);
                          router.refresh();
                        }}
                      >
                        Klar
                      </button>
                    </div>
                  </div>
                )}
              </DetailCard>

              <DetailCard title="Sessioner">
                <p className={ds["ad-hint"]}>
                  Avslutar kontots alla sessioner, i riktiga stamboken och i
                  testmiljön. Användaren kan logga in igen direkt.
                </p>
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  disabled={pending}
                  onClick={() => setLogoutDialogOpen(true)}
                >
                  Logga ut överallt
                </button>
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  disabled={pending}
                  onClick={() => setGoogleDialogOpen(true)}
                >
                  Ta bort Google-inloggningen
                </button>
              </DetailCard>

              <DetailCard title="Radera kontots uppgifter">
                <p className={ds["ad-hint"]}>
                  Raderar namn, e-post, inloggningar och profilbild och maskerar
                  kontot i ändringsloggen. Gäller bara ett konto som inte har
                  någon annan roll än läsrätt och inte hör till någon person i
                  matrikeln. Personer anonymiseras i matrikeln.
                </p>
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  disabled={
                    pending ||
                    // Läsrätt is no role here: every account gets it (#250).
                    detail._privileges.some((p) => p.level !== "viewer") ||
                    detail.id === actorId
                  }
                  onClick={() => setEraseDialogOpen(true)}
                >
                  Radera kontots uppgifter
                </button>
              </DetailCard>
            </>
          )}
        </div>

        <div className={ds["ad-col"]}>
          {/* The three flags. */}
          <DetailCard title="Status och åtkomst">
            <div className={styles["ad-switch-stack"]}>
              <div>
                <FormControlLabel
                  control={
                    <Switch
                      checked={detail.v2_prod_access}
                      disabled={pending}
                      onChange={(e) =>
                        run(() => setV2ProdAccess(detail.id, e.target.checked))
                      }
                    />
                  }
                  label="Tillgång till den riktiga stamboken i den nya versionen"
                />
              </div>
              <div>
                <FormControlLabel
                  control={
                    <Switch
                      checked={detail.validated}
                      disabled={pending}
                      onChange={(e) =>
                        run(() => setValidated(detail.id, e.target.checked))
                      }
                    />
                  }
                  label="Webbkurs genomförd (validerad)"
                />
                <div className={styles["ad-switch-hint"]}>
                  Behövs inte i nya Stamboken i produktion. Krävs för gamla
                  Stamboken och för redaktörernas inloggning i hemsidans
                  redigering.
                </div>
              </div>
              <div>
                <FormControlLabel
                  control={
                    <Switch
                      checked={detail.is_active}
                      disabled={pending}
                      onChange={() => setActiveDialogOpen(true)}
                    />
                  }
                  label="Kontot är aktivt"
                />
                <div className={styles["ad-switch-hint"]}>
                  Inaktivering avslutar alla sessioner. Kontot kan återaktiveras
                  när som helst.
                </div>
              </div>
            </div>
          </DetailCard>

          {/* Google identity block when linked. */}
          {detail.google_email && (
            <DetailCard title="Google-konto länkat">
              <div className={styles["ad-google-row"]}>
                {detail.google_picture && (
                  <Avatar
                    src={detail.google_picture}
                    alt=""
                    sx={{ width: 36, height: 36 }}
                  />
                )}
                <div>
                  {detail.google_name ?? "(namn saknas)"}
                  <div className="sb-meta">{detail.google_email}</div>
                </div>
              </div>
            </DetailCard>
          )}

          {/* Recent activity — top 10 audit rows written BY the user
              (changed_by = username). Changes TO the account: audit viewer,
              record_id filter. */}
          <DetailCard title="Senaste aktivitet" pad={false}>
            {!detail.username || recentAudit.length === 0 ? (
              <p className={`${ds["ad-hint"]} ${ds["ad-card-body"]}`}>
                Ingen aktivitet att visa.
              </p>
            ) : (
              <div className={styles["ad-activity"]}>
                {recentAudit.map((r, i) => (
                  <div
                    key={`${r.changed_at}-${i}`}
                    className={styles["ad-activity-row"]}
                  >
                    <span
                      className={`sb-badge ${
                        OP_BADGE[r.operation] === "ad-badge-danger"
                          ? styles["ad-badge-danger"]
                          : (OP_BADGE[r.operation] ?? "")
                      }`}
                    >
                      {operationLabel(r.operation)}
                    </span>
                    <div className={styles["ad-activity-body"]}>
                      <div className={styles["ad-activity-title"]}>
                        {rowTitle(
                          r.table_name,
                          r.record_id,
                          auditTitles?.[r.id],
                        )}
                      </div>
                      <div className="sb-meta">
                        {new Date(r.changed_at).toLocaleString("sv-SE", {
                          timeZone: "Europe/Stockholm",
                        })}
                        {r.changed_fields?.length
                          ? ` · ${r.changed_fields.map((f) => fieldLabel(f, r.table_name)).join(", ")}`
                          : ""}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </DetailCard>
        </div>
      </div>

      {/* Activate/deactivate confirm dialog. */}
      <ConfirmDialog
        open={activeDialogOpen}
        title={detail.is_active ? "Inaktivera kontot?" : "Aktivera kontot?"}
        body={
          detail.is_active
            ? `${displayName} kan inte längre logga in och alla aktiva ` +
              "sessioner avslutas. Kontot kan återaktiveras när som helst."
            : `${displayName} kan logga in igen.`
        }
        confirmLabel={detail.is_active ? "Inaktivera" : "Aktivera"}
        confirmColor={detail.is_active ? "error" : "primary"}
        onClose={() => setActiveDialogOpen(false)}
        onConfirm={() => {
          setActiveDialogOpen(false);
          run(() => setAccountActive(detail.id, !detail.is_active));
        }}
      />

      {/* Logga ut överallt, also on the admin's own account. */}
      <ConfirmDialog
        open={logoutDialogOpen}
        title="Logga ut överallt?"
        body={
          `${displayName} loggas ut överallt, i riktiga stamboken och i ` +
          "testmiljön." +
          (detail.id === actorId
            ? " Det är ditt eget konto, så du loggas också ut här."
            : "")
        }
        confirmLabel="Logga ut"
        confirmColor="error"
        onClose={() => setLogoutDialogOpen(false)}
        onConfirm={() => {
          setLogoutDialogOpen(false);
          run(() => logoutEverywhere(detail.id));
        }}
      />

      {/* Ta bort Google-inloggningen: the API refuses with a 409 text shown as an error. */}
      <ConfirmDialog
        open={googleDialogOpen}
        title="Ta bort Google-inloggningen?"
        body="Kontot loggas ut överallt och kan inte logga in med Google förrän en ny Google-inloggning har kopplats. Har kontot inget lösenord behöver det ett först (Återställ lösenord). I testmiljön fungerar den gamla Google-inloggningen tills testmiljön har fått sin nästa kopia, i regel natten efter."
        confirmLabel="Ta bort"
        confirmColor="error"
        onClose={() => setGoogleDialogOpen(false)}
        onConfirm={() => {
          setGoogleDialogOpen(false);
          run(() => removeGoogleLogin(detail.id));
        }}
      />

      {/* Radera kontots uppgifter (#250): cannot be undone. */}
      <ConfirmDialog
        open={eraseDialogOpen}
        title="Radera kontots uppgifter?"
        body={
          `Namn, e-post, inloggningar och profilbild i ${displayName} ` +
          "raderas, och kontot maskeras i ändringsloggen. Det går inte att " +
          `ångra. Raden finns kvar som raderad-${detail.id}, eftersom andra ` +
          "uppgifter pekar på den."
        }
        confirmLabel="Radera"
        confirmColor="error"
        onClose={() => setEraseDialogOpen(false)}
        onConfirm={() => {
          setEraseDialogOpen(false);
          run(() => eraseAccount(detail.id));
        }}
      />

      {/* Removing own admin while other admins exist. */}
      <ConfirmDialog
        open={selfRevoke !== null}
        title="Ta bort din administratörsroll?"
        body="Du loggas ut från adminpanelen. Är du säker på att du vill fortsätta?"
        confirmLabel="Ta bort rollen"
        confirmColor="error"
        onClose={() => setSelfRevoke(null)}
        onConfirm={() => {
          const role = selfRevoke;
          setSelfRevoke(null);
          if (role) run(() => revokeRole(detail.id, role));
        }}
      />
    </>
  );
}
