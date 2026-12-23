"use client";

import React, { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import type { Individual } from "@/redux/api/apiSlice";
import { useMode } from "@/lib/mode-context";
import { MoreActions } from "@/components/individual/MoreActions";
import { SexBadge } from "@/components/individual/SexBadge";
import {
  MbStatus,
  MbRabbitRow,
  mbAge,
  rabbitMatches,
  rabbitStatus,
} from "./min-besattning-ui";
import styles from "./min-besattning.module.css";
import { GamlaKaninerList } from "./GamlaKaninerList";
import { getOldRabbits, type OldRabbits } from "./gamlaKaninerActions";

const RegisterRabbitDialog = dynamic(
  () =>
    import("@/components/herd/RegisterRabbitDialog").then(
      (m) => m.RegisterRabbitDialog,
    ),
  { ssr: false },
);

const VIEW_STORAGE_KEY = "minBesattning.kaninerView";

type KaninView = "cards" | "list";
type KaninFilter = "active" | "all" | "cert" | "gamla";

interface KaninerTabProps {
  individuals: Individual[];
  herdNumber: string;
  genebankId: number | null;
  /** Another member's herd (#594): nothing to add */
  visitor?: boolean;
}

function photoUrl(ind: Individual): string | null {
  if (!ind.has_photo || !ind.number) return null;
  // The server's own text: a time parsed here differs between the server's zone and the browser's
  const v = ind.updated_at ? `?v=${encodeURIComponent(ind.updated_at)}` : "";
  return `/uppladdningar/kaniner/${ind.number}.jpg${v}`;
}

// An old registration can have certificate "": no certificate, as is_registered says
function hasCert(ind: Individual): boolean {
  return !!(ind.certificate || ind.digital_certificate);
}

const isActive = (ind: Individual) => rabbitStatus(ind) === "Aktiv";

const toFilter = (f: string | null): KaninFilter =>
  f === "all" || f === "cert" || f === "gamla" ? f : "active";

const IN_FILTER: Record<
  Exclude<KaninFilter, "gamla">,
  (ind: Individual) => boolean
> = {
  active: isActive,
  all: () => true,
  cert: hasCert,
};

/* What the empty list says the chosen filter held */
const FILTER_SCOPE: Record<Exclude<KaninFilter, "gamla">, string> = {
  active: "aktiva kaniner",
  all: "kaniner",
  cert: "kaniner med intyg",
};

function MbPhoto({ ind }: { ind: Individual }) {
  const url = photoUrl(ind);
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={ind.name || ind.number || ""}
        className={styles["mb-photo"]}
      />
    );
  }
  return (
    <div className={`sb-placeholder ${styles["mb-photo-placeholder"]}`}>
      Foto saknas
    </div>
  );
}

/** The whole card opens the rabbit; whoever keeps it changes it straight from here (#676). */
function MbRabbitCard({
  ind,
  herdNumber,
  mayEdit,
}: {
  ind: Individual;
  herdNumber: string;
  mayEdit: boolean;
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const page = `/stamboken/individ/${encodeURIComponent(ind.number || "")}`;
  const name = ind.name || `Kanin ${ind.number}`;
  const status = rabbitStatus(ind);
  const digital = ind.digital_certificate != null;
  const cert = ind.digital_certificate || ind.certificate;
  const originHerd =
    typeof ind.origin_herd === "object" ? ind.origin_herd?.herd : null;
  const bought = originHerd && originHerd !== herdNumber ? originHerd : null;
  return (
    <article className={`sb-card ${styles["mb-rabbit-card"]}`}>
      <MbPhoto ind={ind} />
      <div className={styles["mb-rabbit-card-body"]}>
        <div className="sb-meta">{ind.number}</div>
        <h3 className={styles["mb-rabbit-name"]}>
          <Link href={page} className={styles["mb-rabbit-link"]}>
            {name}
          </Link>
        </h3>
        <div className={styles["mb-chip-row"]}>
          <SexBadge sex={ind.sex} />
          <span className={styles["mb-age"]}>{mbAge(ind.birth_date)}</span>
        </div>
        <div className={styles["mb-chip-row"]} style={{ marginTop: 8 }}>
          <MbStatus status={status} />
          {!!cert && (
            <span
              className={`sb-badge${digital ? " sb-badge-skog" : ""}`}
              title={
                digital
                  ? "Digitalt intyg — verifierbart i systemet"
                  : "Pappersintyg"
              }
            >
              {digital ? "✓ " : ""}Intyg {cert}
            </span>
          )}
          {bought && (
            <span className="sb-badge sb-badge-himmel">Köpt · {bought}</span>
          )}
          {ind.castration_date && <span className="sb-badge">Kastrerad</span>}
        </div>
        {(ind.mother?.number || ind.father?.number) && (
          <div className={`sb-meta ${styles["mb-parents"]}`}>
            M {ind.mother?.number || "—"} · F {ind.father?.number || "—"}
          </div>
        )}
        {mayEdit && (
          <div className={styles["mb-rabbit-actions"]}>
            <Link
              href={`${page}?edit=true`}
              className="sb-btn sb-btn-secondary"
              aria-label={`${t("individual.edit.editButton")}, ${name}`}
            >
              {t("individual.edit.editButton")}
            </Link>
            {status !== "Död" && (
              <MoreActions
                of={name}
                actions={[
                  {
                    label: t("individual.edit.sellIndividual"),
                    href: `${page}?salj=1&miljo=${mode}`,
                  },
                  {
                    label: t("individual.death.reportAction"),
                    href: `${page}?dod=1`,
                  },
                ]}
              />
            )}
          </div>
        )}
      </div>
    </article>
  );
}

export default function KaninerTab({
  individuals,
  herdNumber,
  genebankId,
  visitor = false,
}: KaninerTabProps) {
  const router = useRouter();
  const { t } = useTranslation();
  const [addOpen, setAddOpen] = useState(false);
  const params = useSearchParams();
  const [search, setSearch] = useState(() => params.get("q") ?? "");
  const [filter, setFilter] = useState<KaninFilter>(() =>
    toFilter(params.get("filter")),
  );

  // Back and Forward between two searches in this tab: the address wins
  useEffect(() => {
    const onPop = () => {
      const p = new URLSearchParams(window.location.search);
      setSearch(p.get("q") ?? "");
      setFilter(toFilter(p.get("filter")));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const [view, setView] = useState<KaninView>("cards");
  // #420: the herd's old rabbits to look over, read apart: the server knows the year's report
  const [old, setOld] = useState<OldRabbits | null>(null);
  const loadOld = React.useCallback(() => {
    getOldRabbits(herdNumber).then((res) => {
      if (res.success) setOld(res.data);
    });
  }, [herdNumber]);
  useEffect(loadOld, [loadOld]);

  // Persisted view preference (handoff README).
  // Read in an effect: this component never renders on the server (the
  // orchestrator's hydration gate), but the first client render must match
  // the (empty) SSR tree anyway.
  useEffect(() => {
    const stored = window.localStorage.getItem(VIEW_STORAGE_KEY);
    if (stored === "list" || stored === "cards") setView(stored);
  }, []);

  const changeView = (v: KaninView) => {
    setView(v);
    window.localStorage.setItem(VIEW_STORAGE_KEY, v);
  };

  // The search and filter also live in the address, so Back from a rabbit's page finds them again.
  // history.replaceState updates useSearchParams without a server round trip (App Router).
  const remember = (q: string, f: KaninFilter) => {
    const p = new URLSearchParams(window.location.search);
    // set here too: after "Alla kaniner →" the tab's own router.replace may not have landed yet
    p.set("tab", "individuals");
    p.set("herd", herdNumber);
    if (q) p.set("q", q);
    else p.delete("q");
    if (f === "active") p.delete("filter");
    else p.set("filter", f);
    window.history.replaceState(null, "", `?${p}`);
  };
  const changeSearch = (q: string) => {
    setSearch(q);
    remember(q, filter);
  };
  const changeFilter = (f: KaninFilter) => {
    setFilter(f);
    remember(search, f);
  };

  const hits = useMemo(
    () => individuals.filter((r) => rabbitMatches(r, search)),
    [individuals, search],
  );

  // The chips count the hits, so a search shows where the rabbit is
  const counts = useMemo(
    () => ({
      all: hits.length,
      active: hits.filter(isActive).length,
      cert: hits.filter(hasCert).length,
    }),
    [hits],
  );

  const list = useMemo(
    () => (filter === "gamla" ? [] : hits.filter(IN_FILTER[filter])),
    [hits, filter],
  );
  // the search narrows the old rabbits too, so the chip counts the hits like the others
  const oldHits = useMemo(() => {
    const numbers = new Set(hits.map((r) => r.number));
    return (old?.rabbits ?? []).filter((r) => numbers.has(r.number));
  }, [old, hits]);
  const oldCount = oldHits.length;

  const goTo = (ind: Individual) =>
    router.push(`/stamboken/individ/${encodeURIComponent(ind.number || "")}`);

  const filterChips: [KaninFilter, string][] = [
    ["active", `Aktiva (${counts.active})`],
    ["all", `Alla (${counts.all})`],
    ["cert", `Med intyg (${counts.cert})`],
    // shown while there are old rabbits, or while the list is open (its last one just answered)
    ...(old?.shown && (old.rabbits.length > 0 || filter === "gamla")
      ? [["gamla", `Att se över (${oldCount})`] as [KaninFilter, string]]
      : []),
  ];

  return (
    <div>
      {!visitor && (
        <div
          className={styles["mb-toolbar"]}
          style={{ justifyContent: "flex-end" }}
        >
          <button
            type="button"
            className="sb-btn sb-btn-sm"
            onClick={() => setAddOpen(true)}
          >
            {t("addRabbit.shortcutButton")}
          </button>
          <Link
            href={`/stamboken/inskick/ny?herd=${encodeURIComponent(herdNumber)}`}
            className="sb-btn sb-btn-sm"
          >
            Ladda upp intyg
          </Link>
        </div>
      )}

      <div className={styles["mb-toolbar"]}>
        <input
          type="search"
          className={`sb-input ${styles["mb-search"]}`}
          placeholder="Nummer, namn, mor, far, färg…"
          value={search}
          onChange={(e) => changeSearch(e.target.value)}
          aria-label="Sök kanin"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
        />
        <div className={styles["mb-view-toggle"]} role="group" aria-label="Vy">
          <button
            type="button"
            className={view === "cards" ? styles["is-active"] : ""}
            aria-pressed={view === "cards"}
            onClick={() => changeView("cards")}
          >
            Kort
          </button>
          <button
            type="button"
            className={view === "list" ? styles["is-active"] : ""}
            aria-pressed={view === "list"}
            onClick={() => changeView("list")}
          >
            Lista
          </button>
        </div>
      </div>

      <div className={styles["mb-filter-row"]}>
        {filterChips.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`${styles["mb-herd-chip"]}${
              filter === id ? ` ${styles["is-active"]}` : ""
            }`}
            aria-pressed={filter === id}
            onClick={() => changeFilter(id)}
          >
            {label}
          </button>
        ))}
        <span className="sb-meta" role="status" style={{ marginLeft: "auto" }}>
          Visar {filter === "gamla" ? oldCount : list.length} av{" "}
          {individuals.length}
        </span>
      </div>

      {filter === "gamla" ? (
        old && (
          <GamlaKaninerList
            key={herdNumber}
            herdNumber={herdNumber}
            year={old.year}
            rabbits={oldHits}
            onSaved={() => {
              loadOld();
              router.refresh();
            }}
          />
        )
      ) : view === "cards" ? (
        <div className={styles["mb-grid-cards"]}>
          {list.map((r) => (
            <MbRabbitCard
              key={r.number}
              ind={r}
              herdNumber={herdNumber}
              mayEdit={!visitor}
            />
          ))}
        </div>
      ) : (
        <div
          className={`sb-card ${styles["mb-list"]}`}
          style={{ overflow: "hidden" }}
        >
          {list.map((r) => (
            <MbRabbitRow key={r.number} ind={r} onClick={() => goTo(r)} />
          ))}
        </div>
      )}

      {filter !== "gamla" && list.length === 0 && (
        <div className={styles["mb-empty"]}>
          {individuals.length === 0 ? (
            "Inga kaniner i besättningen ännu."
          ) : hits.length > 0 ? (
            <>
              <p style={{ margin: "0 0 12px" }}>
                {search.trim()
                  ? `Ingen träff bland ${FILTER_SCOPE[filter]}, men ${hits.length} bland alla kaniner.`
                  : `Inga ${FILTER_SCOPE[filter]} just nu.`}
              </p>
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                onClick={() => changeFilter("all")}
              >
                Visa alla
              </button>
            </>
          ) : (
            `Ingen kanin matchar ”${search.trim()}”.`
          )}
        </div>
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
