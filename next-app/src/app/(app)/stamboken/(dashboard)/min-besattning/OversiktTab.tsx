"use client";

import { netFailed } from "@/lib/net-failed";
import React, { useState, useTransition } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import type { Individual } from "@/redux/api/apiSlice";
import {
  MbCard,
  MbStat,
  MbRabbitRow,
  MbGestationBar,
  rabbitStatus,
  type BreedingRecord,
  type TabValue,
} from "./min-besattning-ui";
import BesattningCard from "./BesattningCard";
import { BoughtRabbitsCard } from "./BoughtRabbitsCard";
import KontaktCard from "./KontaktCard";
import { fmtDate, type MyReport } from "../arsrapport/lib";
import OnboardingChecklist from "./OnboardingChecklist";
import {
  retractSaleRequest,
  type SaleRequest,
  type SaleRequests,
} from "./actions";
import {
  AnswerSaleDialog,
  BuyerHerd,
  RequestRabbitDialog,
} from "./SaleRequestDialogs";
import { useMode } from "@/lib/mode-context";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import styles from "./min-besattning.module.css";

const RegisterRabbitDialog = dynamic(
  () =>
    import("@/components/herd/RegisterRabbitDialog").then(
      (m) => m.RegisterRabbitDialog,
    ),
  { ssr: false },
);

interface OversiktTabProps {
  herd: any;
  breedings: BreedingRecord[] | null;
  herdNumber: string;
  isOwnHerd?: boolean;
  genebankId: number | null;
  reportTodo?: MyReport | null;
  saleRequests?: SaleRequests | null;
  onGoTab: (tab: TabValue) => void;
  onNewLitter: () => void;
  onNewMating: () => void;
}

interface Todo {
  badge: string;
  badgeCls: string;
  text: React.ReactNode;
  href?: string;
  onClick?: () => void;
}

export default function OversiktTab({
  herd,
  breedings,
  herdNumber,
  isOwnHerd,
  genebankId,
  reportTodo,
  saleRequests,
  onGoTab,
  onNewLitter,
  onNewMating,
}: OversiktTabProps) {
  const router = useRouter();
  const { t } = useTranslation();
  const [addOpen, setAddOpen] = useState(false);
  const env = useMode();
  const [asking, setAsking] = useState(false);
  const [answering, setAnswering] = useState<SaleRequest | null>(null);
  const [retractError, setRetractError] = useState<string | null>(null);
  const [retracting, startRetract] = useTransition();
  const individuals: Individual[] = herd?.individuals || [];

  const active = individuals.filter((i) => rabbitStatus(i) === "Aktiv");
  const stats = {
    active: active.length,
    breeding: active.filter(
      (i) => !i.castration_date && (i.sex === "female" || i.sex === "male"),
    ).length,
    certs: individuals.filter((i) => i.certificate || i.digital_certificate)
      .length,
    litters: (breedings ?? []).filter((b) =>
      b.birth_date?.startsWith(String(new Date().getFullYear())),
    ).length,
  };

  const held = new Set(individuals.map((i) => i.number));
  // Sold before a birth here was possible: the buyer registers it (#355). The mating stays under Kullar och parningar.
  const matings = (breedings ?? [])
    .filter(
      (b) =>
        !b.birth_date &&
        b.breed_date &&
        !(b.mother_moved && !held.has(b.mother)),
    )
    .sort((a, b) => (a.breed_date || "").localeCompare(b.breed_date || ""));

  // The API lists rabbits by number; the newest five are by birth date, then id
  const recent = [...active]
    .sort(
      (a, b) =>
        (b.birth_date || "").localeCompare(a.birth_date || "") ||
        (b.id ?? 0) - (a.id ?? 0),
    )
    .slice(0, 5);

  // Single clock read for the derived "days since" values below. The tab only
  // renders behind the isHydrated gate in min-besattning-content.tsx, so a
  // time-dependent render cannot cause an SSR/client markup mismatch (same
  // rationale as the mb* date helpers in min-besattning-ui.tsx).
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  // A to-do opens its litter or mating under Kullar och parningar (#169)
  const breedingHref = (id: number) =>
    `/stamboken/min-besattning?${new URLSearchParams({
      tab: "breeding",
      herd: herdNumber,
      breeding: String(id),
    })}`;
  const todos: Todo[] = [];
  if (reportTodo)
    todos.push({
      badge: "Årsrapport",
      badgeCls: "sb-badge-skog",
      text: `Årsrapport ${reportTodo.year}: skicka${
        reportTodo.deadline ? ` senast ${fmtDate(reportTodo.deadline)}` : ""
      }`,
      href: `/stamboken/arsrapport/${reportTodo.herd}/${reportTodo.year}`,
    });
  for (const b of breedings ?? []) {
    if (!b.birth_date) continue;
    const ageDays = Math.floor(
      (now - new Date(b.birth_date).getTime()) / 86400000,
    );
    const undecided = b.bunnies_undecided ?? 0;
    const missing6w =
      b.litter_size6w == null || b.litter_size6w_preliminary === true;
    // Issue #396: no row for litters born more than a year ago. Calendar
    // dates as text, so neither a leap day nor the clock moves the limit.
    const today = new Date(now);
    const yearAgo = [
      today.getFullYear() - 1,
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");
    const underOneYear = String(b.birth_date).slice(0, 10) > yearAgo;
    // #526: ask only for what is missing. A registered rabbit count is not
    // a reason, and "not in the roster" is not undecided.
    if (ageDays >= 42 && underOneYear && (missing6w || undecided > 0)) {
      const what = [
        b.litter_size6w == null
          ? "Fyll i antal levande vid 6 veckor"
          : missing6w
            ? "Bekräfta antal levande vid 6 veckor"
            : null,
        undecided > 0
          ? `${undecided} ${undecided === 1 ? "unge i kullistan är obestämd" : "ungar i kullistan är obestämda"}`
          : null,
      ]
        .filter(Boolean)
        .join("; ");
      todos.push({
        badge: "Kullista",
        badgeCls: "sb-badge-lera",
        text: `${b.mother_name || b.mother}s kull${
          b.litter_number != null ? ` (Kull ${b.litter_number})` : ""
        }: ${what}.`,
        href: breedingHref(b.id),
      });
    }
  }
  for (const r of saleRequests?.to_answer ?? []) {
    todos.push({
      badge: "Försäljning",
      badgeCls: "sb-badge-skog",
      text: (
        <>
          <BuyerHerd {...r} />
          {` ber dig godkänna försäljningen av ${r.number}${r.name ? ` ${r.name}` : ""}.${r.sale_date ? "" : " Säljdatumet är okänt."}${r.reason ? " Du har avvisat den, och genbanksansvarig avgör den nu." : r.escalated ? " Frågan ligger nu hos genbanksansvarig, men du kan fortfarande svara." : ""}`}
        </>
      ),
      onClick: () => setAnswering(r),
    });
  }
  for (const b of matings) {
    const day = Math.floor(
      (now - new Date(b.breed_date as string).getTime()) / 86400000,
    );
    if (day > 35) {
      todos.push({
        badge: "Parning",
        badgeCls: "sb-badge-himmel",
        text: `${b.mother_name || b.mother} × ${
          b.father_name || b.father
        } — dag ${day} utan registrerad födsel. ${
          held.has(b.mother)
            ? "Registrera födsel eller ta bort parningen."
            : "Honan är inte kvar i besättningen. Registrera födseln om kullen föddes innan hon flyttade. Annars hör kullen till köparen."
        }`,
        href: breedingHref(b.id),
      });
    }
  }

  return (
    <div>
      <BoughtRabbitsCard />
      <OnboardingChecklist
        herd={herd}
        breedings={breedings}
        herdNumber={herdNumber}
        onGoTab={onGoTab}
        onNewMating={onNewMating}
      />
      <div className={`sb-card ${styles["mb-stats"]}`}>
        <MbStat
          num={stats.active}
          label="Aktiva kaniner"
          hint="Registrerade och årsrapporterade inom 13 månader"
        />
        <MbStat num={stats.breeding} label="Avelsdjur" />
        <MbStat num={stats.certs} label="Utfärdade intyg" />
        <MbStat num={stats.litters} label="Kullar i år" />
      </div>

      <div className={styles["mb-two-col"]}>
        <div className={styles["mb-col-main"]}>
          <MbCard
            title="Pågående dräktigheter"
            action={
              <button
                type="button"
                className="sb-btn sb-btn-ghost sb-btn-sm"
                onClick={() => onGoTab("breeding")}
              >
                Alla parningar →
              </button>
            }
          >
            {matings.length === 0 ? (
              <p className="sb-meta" style={{ margin: 0 }}>
                Inga pågående parningar.
              </p>
            ) : (
              <div className={styles["mb-stack"]}>
                {matings.map((b) => (
                  <MbGestationBar key={b.id} breeding={b} />
                ))}
              </div>
            )}
          </MbCard>

          <MbCard
            title="Senaste kaninerna"
            pad={false}
            action={
              <button
                type="button"
                className="sb-btn sb-btn-ghost sb-btn-sm"
                onClick={() => onGoTab("individuals")}
              >
                Alla kaniner →
              </button>
            }
          >
            <div className={styles["mb-list"]}>
              {recent.map((ind) => (
                <MbRabbitRow
                  key={ind.number}
                  ind={ind}
                  onClick={() =>
                    router.push(
                      `/stamboken/individ/${encodeURIComponent(
                        ind.number || "",
                      )}`,
                    )
                  }
                />
              ))}
            </div>
          </MbCard>
        </div>

        <div className={styles["mb-col-side"]}>
          <MbCard title="Att göra">
            {todos.length === 0 ? (
              <p className="sb-meta" style={{ margin: 0 }}>
                Inget att göra just nu.
              </p>
            ) : (
              <div className={styles["mb-stack"]}>
                {todos.map((todo, i) => (
                  <div key={i} className={styles["mb-todo"]}>
                    <span className={`sb-badge ${todo.badgeCls}`}>
                      {todo.badge}
                    </span>
                    <p>
                      {todo.href ? (
                        <Link href={todo.href}>{todo.text}</Link>
                      ) : todo.onClick ? (
                        <button
                          type="button"
                          className={`sb-link ${styles["mb-todo-link"]}`}
                          onClick={todo.onClick}
                        >
                          {todo.text}
                        </button>
                      ) : (
                        todo.text
                      )}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </MbCard>

          <MbCard title="Snabbåtgärder">
            <div className={styles["mb-actions"]}>
              <button
                type="button"
                className="sb-btn"
                style={{ width: "100%" }}
                onClick={onNewLitter}
              >
                + Registrera kull
              </button>
              <button
                type="button"
                className="sb-btn sb-btn-secondary"
                style={{ width: "100%" }}
                onClick={onNewMating}
              >
                Ny parning
              </button>
              <button
                type="button"
                className="sb-btn sb-btn-secondary"
                style={{ width: "100%" }}
                onClick={() => setAddOpen(true)}
              >
                {t("addRabbit.shortcutButton")}
              </button>
            </div>
          </MbCard>

          <MbCard title="Köpta kaniner">
            <button
              type="button"
              className="sb-btn sb-btn-secondary"
              style={{ width: "100%" }}
              onClick={() => setAsking(true)}
            >
              Begär en kanin du har köpt
            </button>
            <Link
              href={`/stamboken/inskick/ny?herd=${encodeURIComponent(herdNumber)}`}
              className="sb-btn sb-btn-secondary"
              style={{ width: "100%", marginTop: 8 }}
            >
              Ladda upp intyg
            </Link>
            {(saleRequests?.sent ?? []).map((r) => (
              <div key={r.id} className={styles["mb-todo"]}>
                <p>
                  {r.number}
                  {r.name ? ` ${r.name}` : ""}{" "}
                  {isOutsideGenebankHerd(r.herd)
                    ? "utanför genbanken"
                    : `från ${r.herd}`}
                  :{" "}
                  {r.state === "vantar"
                    ? r.escalated
                      ? "hos genbanksansvarig, som avgör försäljningen."
                      : "väntar på svar från säljaren."
                    : r.state === "godkand"
                      ? "registrerad, kaninen står i din besättning."
                      : `avvisad. Skäl: ${r.reason}`}
                  {r.state === "vantar" &&
                    !r.sale_date &&
                    " Säljdatumet är okänt."}
                </p>
                {r.state === "vantar" && (
                  <button
                    type="button"
                    className="sb-btn sb-btn-ghost sb-btn-sm"
                    disabled={retracting}
                    onClick={() =>
                      startRetract(async () => {
                        setRetractError(null);
                        const result = await retractSaleRequest(
                          r.id,
                          env,
                        ).catch(netFailed);
                        if (result.success) router.refresh();
                        else setRetractError(result.error);
                      })
                    }
                  >
                    Dra tillbaka
                  </button>
                )}
              </div>
            ))}
            {retractError && (
              <p className="sb-meta" role="alert">
                {retractError}
              </p>
            )}
          </MbCard>

          <BesattningCard herd={herd} herdNumber={herdNumber} own={isOwnHerd} />
          <KontaktCard herd={herd} herdNumber={herdNumber} />
        </div>
      </div>

      {asking && (
        <RequestRabbitDialog
          herd={herdNumber}
          onClose={() => setAsking(false)}
        />
      )}
      {answering && (
        <AnswerSaleDialog
          request={answering}
          // only the request that was answered
          onClose={() =>
            setAnswering((open) => (open?.id === answering.id ? null : open))
          }
        />
      )}
      {addOpen && (
        <RegisterRabbitDialog
          open
          onClose={() => setAddOpen(false)}
          herdId={herdNumber}
          genebankId={genebankId}
        />
      )}
    </div>
  );
}
