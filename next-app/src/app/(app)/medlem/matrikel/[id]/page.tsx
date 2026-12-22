import Link from "next/link";
import { notFound } from "next/navigation";
import { ApiError, fetchApi } from "@/lib/api";
import { getUser } from "@/lib/auth";
import { statusBadge } from "@/lib/membershipStatus";
import { Masthead } from "@/components/shell/Masthead";
import ds from "@/styles/ds-admin.module.css";
import styles from "../../medlem.module.css";
import { MembershipFormCard } from "./MembershipFormCard";
import { OversiktCard } from "./OversiktCard";
import { PersonsCard } from "./PersonsCard";
import { HistorikCard } from "./HistorikCard";
import { BillingAddressRows } from "../BillingAddressRows";
import { hasBillingAddress } from "../types";
import type { MatrikelAuditPage, MembershipDetail } from "../types";

export const dynamic = "force-dynamic";

export default async function MembershipDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  let membership: MembershipDetail;
  try {
    membership = await fetchApi<MembershipDetail>(`/v2/members/${id}`);
  } catch (err) {
    // A reader without matrikel rights gets told so (#474). Only 404 is
    // notFound; other errors bubble to the Next.js error boundary.
    if (err instanceof ApiError && err.status === 403) {
      return (
        <div className={styles.container}>
          <p className={ds["ad-hint"]}>
            Du har ingen behörighet till matrikeln.{" "}
            <Link href="/stamboken">Till Stamboken</Link>
          </p>
        </div>
      );
    }
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }

  const user = await getUser();
  // A log that cannot be read must not take the member page down with it.
  // Same mode as the membership above, not forceProd: in demo mode the id is
  // the demo database's, and the prod log would show another household. The
  // admin tab is prod only because the admin panel only opens in prod.
  const history = await fetchApi<MatrikelAuditPage>(
    `/v2/members/audit?membership_id=${membership.id}&per_page=10`,
  ).catch(() => null);
  // Edit affordances: admin or matrikel_admin only — managers read the rest of the page.
  const canEdit = Boolean(user?.is_admin) || Boolean(user?.is_matrikel_admin);
  // Herds, though: a genebank manager links and creates them in their own genebank (null = every genebank).
  // Creating a herd is a studbook right, which matrikel_admin alone does not have.
  const managed = Array.isArray(user?.is_manager) ? user.is_manager : [];
  const linkGenebanks = canEdit ? null : managed;
  const createGenebanks = user?.is_admin ? null : managed;

  const main = membership.persons.find(
    (p) => p.role === "huvudmedlem" && p.end_date === null,
  );
  const badge = statusBadge(membership.membership_status, styles.badgeWarning);
  const membershipTitle = membership.member_number
    ? `Medlemskap nr ${membership.member_number}`
    : "Medlemskap (utan nummer)";

  return (
    <>
      <Masthead
        eyebrow="Matrikel"
        title={membership.organization_name || membershipTitle}
        meta={
          <>
            <span className={badge.className}>{badge.label}</span>
            <span>
              {membership.organization_name
                ? [membershipTitle, membership.organization_number]
                    .filter(Boolean)
                    .join(" · ")
                : `Huvudmedlem ${main ? `${main.first_name} ${main.last_name}` : "–"}`}{" "}
              · medlem sedan {membership.joined_date ?? "–"}
            </span>
          </>
        }
      />
      <div className={styles.container}>
        <Link href="/medlem/matrikel" className={ds["ad-back"]}>
          ← Matrikel
        </Link>
        {/* Full bredd i stället för .ad-detail-grid: persontabellens sex
            kolumner behöver ~1100px för att inte radbrytas på desktop, och
            Översikt blir en statusremsa ovanför (samma recept som
            /medlem/statistik). */}
        <OversiktCard
          membership={membership}
          linkGenebanks={linkGenebanks}
          createGenebanks={createGenebanks}
          canOpenHerd={(gb) =>
            Boolean(user?.is_admin) ||
            (Array.isArray(user?.is_manager) && user.is_manager.includes(gb))
          }
        />
        <div className={ds["ad-col"]}>
          <PersonsCard membership={membership} canEdit={canEdit} />
          {canEdit ? <MembershipFormCard membership={membership} /> : null}
          {/* Read-only managers never see MembershipFormCard, where the
              billing address is edited. */}
          {!canEdit && hasBillingAddress(membership) ? (
            <section className="sb-card">
              <div className={ds["ad-card-head"]}>
                <h3 className={`sb-h6 ${ds["ad-card-title"]}`}>
                  Annan fakturaadress
                </h3>
              </div>
              <div className={ds["ad-card-body"]}>
                <dl className={ds["ad-kv"]}>
                  <BillingAddressRows billing={membership} />
                </dl>
              </div>
            </section>
          ) : null}
          <HistorikCard
            membershipId={membership.id}
            memberNumber={membership.member_number}
            history={history}
            isAdmin={Boolean(user?.is_admin)}
          />
        </div>
      </div>
    </>
  );
}
