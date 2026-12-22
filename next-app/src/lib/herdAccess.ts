// What a person can do with a herd, as User.effective_herd_ids (app/utils/database.py):
// the role and the grants count only in an active membership, and only through a linked account.

export type GrantDates = {
  valid_until: string | null;
  revoked_at: string | null;
};

/** Neither revoked nor past its date. */
export function grantIsOpen(g: GrantDates): boolean {
  if (g.revoked_at) return false;
  return (
    g.valid_until === null ||
    g.valid_until >= new Date().toISOString().slice(0, 10)
  );
}

/** What the huvudmedlem role gives: access now, once an account is linked, or nothing. */
export function mainMemberAccess(
  role: string,
  membershipStatus: string,
  linked: boolean,
): "now" | "onLink" | null {
  if (role !== "huvudmedlem" || membershipStatus !== "active") return null;
  return linked ? "now" : "onLink";
}

export function roleChipLabel(
  herd: string,
  access: "now" | "onLink",
  roleName = "huvudmedlem",
): string {
  return access === "now"
    ? `${herd} (${roleName})`
    : `${herd} (${roleName}, när kontot är kopplat)`;
}

/** About an open grant, after the herd's name in the grant dialog. */
export function heldGrantText(
  g: GrantDates,
  membershipStatus: string,
  linked: boolean,
): string {
  const until = g.valid_until ? `t.o.m. ${g.valid_until}` : "tills vidare";
  if (membershipStatus !== "active") {
    return `behörighet ${until}, gäller inte nu`;
  }
  if (linked) return `har åtkomst ${until}`;
  return `får åtkomst ${until} när kontot är kopplat`;
}
