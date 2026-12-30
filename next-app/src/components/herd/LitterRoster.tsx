"use client";

import { netFailed } from "@/lib/net-failed";
import React, {
  useState,
  useEffect,
  useTransition,
  useCallback,
  useRef,
} from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Snackbar,
  Tooltip,
} from "@mui/material";
import EditIcon from "@mui/icons-material/Edit";
import DragIndicatorIcon from "@mui/icons-material/DragIndicator";
import Link from "next/link";
import {
  DragDropContext,
  Droppable,
  Draggable,
  DropResult,
} from "@hello-pangea/dnd";
import { useTranslation } from "react-i18next";
import { colorsFor, optionLabel } from "@/components/herd/ColorPicker";
import { useMode } from "@/lib/mode-context";
import dynamic from "next/dynamic";
import {
  getLitterRoster,
  addBunnies,
  getColors,
  type ColorOption,
  patchBunny,
  reorderRoster,
  type RosterBunny,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";
import {
  hasData,
  isUndecided,
  kitName,
  moveLast,
  numberChanges,
  pinRegistered,
  type NumberChange,
} from "@/components/herd/rosterRows";
import { MbSex } from "@/app/(app)/stamboken/(dashboard)/min-besattning/min-besattning-ui";
import styles from "@/app/(app)/stamboken/(dashboard)/min-besattning/min-besattning.module.css";
import { BackDialog } from "@/components/BackDialog";

const RegisterRabbitDialog = dynamic(
  () => import("./RegisterRabbitDialog").then((m) => m.RegisterRabbitDialog),
  { ssr: false },
);
const BunnyEditDialog = dynamic(
  () => import("./BunnyEditDialog").then((m) => m.BunnyEditDialog),
  { ssr: false },
);

/** A question before the list is reordered: the rows that change number, then the answer Ja performs */
interface RosterAsk {
  title: string;
  intro?: string;
  changes: NumberChange[];
  outro: string;
  yes: string;
  no: string;
  order: RosterBunny[];
  /** The registered rows of the roster the question was computed from */
  seen: number[];
}

interface LitterRosterProps {
  breeding: {
    id: number;
    birth_date?: string | null;
    mother?: string | null;
    mother_name?: string | null;
    father?: string | null;
    father_name?: string | null;
    litter_number?: number | null;
    registration_closed?: "litter_size" | "ceiling" | "no_litter_number" | null;
    litter_size?: number | null;
    litter_size6w?: number | null;
    /** The page's row counts: a row added elsewhere reads the roster again */
    bunnies_undecided?: number;
    bunnies_decided?: number;
    breeding_herd?: string | null;
    individuals?: unknown[] | null;
  };
  herdId: string;
  /** The litter may be advertised, with the kits' names (#60) */
  ads?: boolean;
}

export function LitterRoster({ breeding, herdId, ads }: LitterRosterProps) {
  const { t } = useTranslation();
  const env = useMode();
  const [roster, setRoster] = useState<RosterBunny[]>([]);
  // The litter's rabbits without a roster row: they take places in the litter too
  const [unlisted, setUnlisted] = useState<Record<string, unknown>[]>([]);
  // The litter takes no more registrations: no open kit's number matters
  const [full, setFull] = useState(false);
  const [isLoading, setIsLoading] = useState(true); // read at mount
  const [fetchError, setFetchError] = useState<string | null>(null);
  // The latest read succeeded: only then are the kits, counts and actions shown
  const [upToDate, setUpToDate] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [reorderError, setReorderError] = useState<string | null>(null);
  // number while typing, or "" transiently so the field can be cleared and
  // retyped (see the addCount TextField); falls back to 1 on blur/submit.
  const [addCount, setAddCount] = useState<number | "">(1);
  const [isPending, startTransition] = useTransition();
  // The genebank's colour list; null while loading, empty if it cannot be loaded
  const [colors, setColors] = useState<ColorOption[] | null>(null);
  useEffect(() => {
    getColors()
      .then((all) => setColors(colorsFor(all, undefined, herdId)))
      .catch(() => setColors([]));
  }, [herdId]);
  const colorLabel = (name: string) => {
    const color = colors?.find((c) => c.name === name);
    return color ? optionLabel(color) : name;
  };
  const [promoteBunnyId, setPromoteBunnyId] = useState<number | null>(null);
  const [editBunnyId, setEditBunnyId] = useState<number | null>(null);
  // A just-deleted bunny, kept around so "Ångra" can recreate it in place
  const [pendingUndo, setPendingUndo] = useState<{
    bunny: RosterBunny;
    index: number;
  } | null>(null);
  // Kits picked to be marked Död (null: not choosing)
  const [markDeadIds, setMarkDeadIds] = useState<number[] | null>(null);
  const [ask, setAsk] = useState<RosterAsk | null>(null);
  // Captured once at mount — stable for age-gate checks (no re-render on clock tick needed)
  const [nowMs] = useState(Date.now);

  // Only the latest read sets the state: an older answer must not unlock anything
  const readSeq = useRef(0);
  // "Registrera en till" was pressed: the latest good read opens the next kit
  const openNext = useRef(false);
  // A litter without a number gives the row its number at registration
  const noLitterNumber = breeding.litter_number == null;
  const canRegister = useCallback(
    (b: RosterBunny) =>
      isUndecided(b) &&
      (noLitterNumber
        ? !breeding.registration_closed
        : b.provisional_number != null),
    [noLitterNumber, breeding.registration_closed],
  );
  const fetchRoster = useCallback(async () => {
    const seq = ++readSeq.current;
    setIsLoading(true);
    try {
      const result = await getLitterRoster(breeding.id);
      if (seq !== readSeq.current) return;
      if (result.success) {
        setRoster(result.data);
        setUnlisted(result.unlisted ?? []);
        setFull(!!result.full);
        setUpToDate(true);
        setFetchError(null);
        if (openNext.current) {
          const next = result.data.find(isUndecided);
          if (next && canRegister(next)) {
            setPromoteBunnyId((open) => open ?? next.id);
          }
        }
      } else {
        setUpToDate(false);
        setFetchError(result.error);
      }
      openNext.current = false;
    } catch {
      if (seq === readSeq.current) {
        openNext.current = false;
        setUpToDate(false);
        setFetchError(t("litterRoster.errorFetch"));
      }
    } finally {
      if (seq === readSeq.current) setIsLoading(false);
    }
  }, [breeding.id, t, canRegister]);

  // Read again when the litter changes outside the roster: "Lägg till kanin",
  // "Ändra kull", renumbering and a renamed rabbit refresh the page's litter,
  // not the roster
  const pageRabbits = JSON.stringify(
    ((breeding.individuals ?? []) as Record<string, unknown>[]).map((i) => [
      i.number,
      i.name,
      i.sex,
    ]),
  );
  useEffect(() => {
    fetchRoster();
  }, [
    fetchRoster,
    pageRabbits,
    breeding.litter_number,
    breeding.litter_size,
    breeding.litter_size6w,
    breeding.birth_date,
    breeding.bunnies_undecided,
    breeding.bunnies_decided,
  ]);

  // Age check: disable Registrera if < 42 days (6 weeks) from birth_date
  const birthDateMs = breeding.birth_date
    ? new Date(breeding.birth_date).getTime()
    : null;
  const ageInDays =
    birthDateMs != null ? Math.floor((nowMs - birthDateMs) / 86400000) : null;
  const isTooYoung = ageInDays != null && ageInDays < 42;
  const daysUntilRegister =
    isTooYoung && ageInDays != null ? 42 - ageInDays : 0;

  // The roster can't grow past the reported litter size ("born"); litters
  // without a recorded size (legacy data) stay capped only by the per-request
  // limit of 20.
  const litterSize = breeding.litter_size ?? null;
  // Until a read succeeds again after a failed one, only the litter's
  // registered rabbits on the page show: no kits, counts or actions on rows
  // that may be stale
  const rosterRows = upToDate ? roster : [];
  const unlistedRows = upToDate
    ? unlisted
    : fetchError
      ? ((breeding.individuals ?? []) as Record<string, unknown>[])
      : [];
  const kits = rosterRows.length + unlistedRows.length;
  const remaining = litterSize != null ? Math.max(0, litterSize - kits) : null;
  const maxAdd = remaining != null ? Math.min(20, Math.max(1, remaining)) : 20;
  // Only from a good read, or every born kit could show as not added
  const notAdded = upToDate ? (remaining ?? 0) : 0;
  const addAll = Math.min(20, notAdded); // the API adds at most 20 at a time

  const handleAddBunnies = (
    count = Math.min(Number(addCount) || 1, maxAdd),
  ) => {
    setAddError(null);
    startTransition(async () => {
      const result = await addBunnies(breeding.id, env, count).catch(netFailed);
      if (!result.success) {
        setAddError(
          result.errorTitle === "litter_full"
            ? t("litterRoster.errorLitterFull")
            : result.errorTitle === "no_birth"
              ? t("litterRoster.errorNoBirth")
              : t("litterRoster.errorAdd"),
        );
      }
      await fetchRoster(); // a refusal may come from kits added elsewhere
    });
  };

  // The row order when the drag began (onBeforeDragStart runs at the lift, in
  // step with it): a drop on a roster read again meanwhile is ignored rather
  // than move the wrong kit or to the wrong place
  const dragOrder = useRef("");
  const handleDragStart = () => {
    dragOrder.current = roster.map((b) => b.id).join();
    // Rearranging is a new step: a pending "Registrera en till" opens nothing
    openNext.current = false;
  };

  const handleDragEnd = (result: DropResult) => {
    if (!result.destination || !upToDate) return;
    if (result.destination.index === result.source.index) return;
    if (roster.map((b) => b.id).join() !== dragOrder.current) return;
    if (String(roster[result.source.index]?.id) !== result.draggableId) return;
    const dropped = Array.from(roster);
    const [moved] = dropped.splice(result.source.index, 1);
    dropped.splice(result.destination.index, 0, moved);
    // The order the server applies: registered rows keep their place
    const order = pinRegistered(roster, dropped);
    // Only a kit with something typed in is asked about; the question leaves the list as it was until Ja
    const changes = numberChanges(roster, order).filter((c) =>
      hasData(c.bunny),
    );
    if (changes.length > 0 && !full) {
      setAsk({
        title: t("litterRoster.dragTitle"),
        changes,
        outro: t("litterRoster.dragQuestion"),
        yes: t("litterRoster.dragYes"),
        no: t("litterRoster.dragNo"),
        order,
        seen: registeredIds(roster),
      });
      return;
    }
    doReorder(order);
  };

  const registeredIds = (rows: RosterBunny[]) =>
    rows.filter((b) => b.individual).map((b) => b.id);

  const doReorder = (order: RosterBunny[], seen = registeredIds(roster)) => {
    // A read already running would put the old order back
    readSeq.current++;
    setRoster(order);
    startTransition(async () => {
      try {
        const res = await reorderRoster(
          breeding.id,
          order.map((b) => b.id),
          env,
          seen,
        );
        if (!res.success)
          setReorderError(
            res.errorTitle === "roster_changed"
              ? res.error
              : t("litterRoster.errorReorder"),
          );
      } catch {
        setReorderError(t("litterRoster.errorReorder"));
      } finally {
        // Read again either way: the roster as the server has it
        await fetchRoster();
      }
    });
  };

  // The Nr a row stands on in the ledger
  const nrOf = (b: RosterBunny) =>
    unlisted.length + roster.findIndex((r) => r.id === b.id) + 1;

  // The help line promises "ends with the row's Nr": show it only where that holds
  const numbered = rosterRows.filter(
    (b) => !b.individual && b.provisional_number != null,
  );
  const numbersFollowRows =
    numbered.length > 0 &&
    numbered.every(
      (b) => b.provisional_number!.slice(-1) === String(nrOf(b)).slice(-1),
    );

  // Rows got a fate other than Obestämd: ask, every time, whether the open rows below move up
  const offerMoveUp = (ids: number[], fate: RosterBunny["fate"]) => {
    if (fate === "undecided" || ids.length === 0) return;
    const marked = roster.map((b) => (ids.includes(b.id) ? { ...b, fate } : b));
    const order = moveLast(marked, ids);
    const changes = numberChanges(marked, order);
    if (changes.length === 0 || full) return;
    const rows = roster.filter((b) => ids.includes(b.id));
    const names = rows.map((b) => kitName(b, nrOf(b), t, false));
    setAsk({
      title: t("litterRoster.moveUpTitle"),
      intro:
        rows.length === 1
          ? t("litterRoster.moveUpOne", {
              name: names[0],
              fate: t(`bunny.fate.${fate}`).toLowerCase(),
            })
          : t("litterRoster.moveUpMany", { names: names.join(", ") }),
      changes,
      outro: t("litterRoster.moveUpHint"),
      yes: t("litterRoster.moveUpYes"),
      no: t("litterRoster.moveUpNo"),
      order,
      seen: registeredIds(roster),
    });
  };

  const handleUndoDelete = () => {
    if (!pendingUndo) return;
    const { bunny, index } = pendingUndo;
    setPendingUndo(null);
    startTransition(async () => {
      const fields: {
        label?: string;
        observed_sex?: string;
        observed_color?: string;
        color_note?: string;
        notes?: string;
      } = {};
      if (bunny.label) fields.label = bunny.label;
      if (bunny.observed_sex) fields.observed_sex = bunny.observed_sex;
      if (bunny.observed_color) fields.observed_color = bunny.observed_color;
      if (bunny.color_note) fields.color_note = bunny.color_note;
      if (bunny.notes) fields.notes = bunny.notes;

      const res = await addBunnies(breeding.id, env, 1, fields).catch(
        netFailed,
      );
      const created = res.success ? (res.data?.[0] ?? null) : null;
      if (!created) {
        setAddError(
          t(
            res.errorTitle === "no_birth"
              ? "litterRoster.errorNoBirth"
              : "litterRoster.errorUndo",
          ),
        );
        await fetchRoster(); // a refusal may come from kits added elsewhere
        return;
      }
      if (bunny.fate !== "undecided") {
        await patchBunny(created.id, { fate: bunny.fate }, env).catch(
          netFailed,
        );
      }
      // Put the recreated kit back at its original position; the kit is back
      // either way, so a failed placement is said and the list read again
      try {
        const fresh = await getLitterRoster(breeding.id);
        const res = fresh.success
          ? await reorderRoster(
              breeding.id,
              (() => {
                const ids = fresh.data
                  .map((b) => b.id)
                  .filter((id) => id !== created.id);
                ids.splice(Math.min(index, ids.length), 0, created.id);
                return ids;
              })(),
              env,
              registeredIds(fresh.data),
              true,
            )
          : null;
        if (!res?.success)
          setReorderError(
            res?.errorTitle === "roster_changed"
              ? res.error
              : t("litterRoster.errorReorder"),
          );
      } catch {
        setReorderError(t("litterRoster.errorReorder"));
      } finally {
        await fetchRoster();
      }
    });
  };

  // A certificate needs the roster in sync with "alive at 6 weeks": the API
  // refuses while more kits are alive here, and never marks one dead itself.
  // Alive as the API counts it: not Död or Slaktad (registered kits count).
  const alive = rosterRows.filter(
    (b) => b.fate !== "died" && b.fate !== "culled",
  );
  const alive6w = breeding.litter_size6w ?? null;
  const mustMarkDead = alive6w != null ? alive.length - alive6w : 0;
  const choosingDead = mustMarkDead > 0 && markDeadIds != null;
  // Only kits still alive and unregistered can be marked: one whose fate
  // changed while choosing drops out of the choice
  const markable = alive.filter((b) => !b.individual).map((b) => b.id);
  const deadChoice = choosingDead
    ? markable.filter((id) => (markDeadIds ?? []).includes(id))
    : [];

  const handleMarkDead = () => {
    startTransition(async () => {
      const done: number[] = [];
      for (const id of deadChoice) {
        const res = await patchBunny(id, { fate: "died" }, env).catch(
          netFailed,
        );
        if (!res.success) {
          setAddError(t("litterRoster.errorFate"));
          break;
        }
        done.push(id);
      }
      setMarkDeadIds(null);
      offerMoveUp(done, "died");
      await fetchRoster();
    });
  };

  const activeBunny = roster.find((b) => b.id === promoteBunnyId) ?? null;
  // The next kit after the one in the dialog, if the litter has a number for it
  const hasNextKit = roster.some(
    (b) => b.id !== promoteBunnyId && canRegister(b),
  );
  const activeEditBunny = roster.find((b) => b.id === editBunnyId) ?? null;
  // After a registration or a refusal (the roster may have changed elsewhere)
  const closePromote = () => {
    setPromoteBunnyId(null);
    fetchRoster();
  };

  // The read's rabbits outside the roster carry no sex: the page has it
  const pageSex = new Map(
    ((breeding.individuals ?? []) as Record<string, unknown>[]).map((i) => [
      String(i.number),
      i.sex,
    ]),
  );
  // A registered rabbit's number links to its page; name and sex come from the
  // same read as the row
  const registeredCells = (
    number: string,
    name: unknown,
    sex?: unknown,
    notes?: string | null,
    label?: string | null,
  ) => {
    const shownName = (name ?? label) as string | null;
    return (
      <>
        <span className={styles["mb-ledger-who"]}>
          <Link
            className={`sb-link ${styles["mb-ledger-num"]} ${styles["is-registered"]}`}
            href={`/stamboken/individ/${encodeURIComponent(number)}`}
          >
            {number}
          </Link>
          <span className={styles["mb-ledger-name"]}>
            {shownName && (
              <span className={styles["mb-ledger-label"]}>{shownName}</span>
            )}
            <MbSex sex={sex as string | null} />
            {notes && <span className="sb-meta">{notes}</span>}
          </span>
        </span>
        <span
          className={`${styles["mb-ledger-fate"]} ${styles["is-registered"]}`}
        >
          {t("bunny.fate.registered")}
        </span>
      </>
    );
  };

  // The kit's number, "Kullen är full" for a kit still to be decided, or a dash
  const kitNumber = (bunny: RosterBunny) =>
    bunny.provisional_number && bunny.fate === "undecided" ? (
      <span className={styles["mb-ledger-num"]}>
        {bunny.provisional_number}
      </span>
    ) : bunny.provisional_number ? (
      // A kit that is not registered uses no number: struck through, a hole in the numbering
      <Tooltip title={t("litterRoster.unusedTooltip")} arrow>
        <span>
          <span className={`${styles["mb-ledger-num"]} ${styles["is-unused"]}`}>
            {bunny.provisional_number}
          </span>{" "}
          <span className="sb-meta">{t("litterRoster.unusedNote")}</span>
        </span>
      </Tooltip>
    ) : bunny.fate === "undecided" && noLitterNumber ? (
      <span className={styles["mb-ledger-num"]}>–</span>
    ) : bunny.fate === "undecided" ? (
      <Tooltip title={t("litterRoster.atCapTooltip")} arrow>
        <span className="sb-badge sb-badge-lera">
          {t("litterRoster.atCap")}
        </span>
      </Tooltip>
    ) : (
      <span className={styles["mb-ledger-num"]}>–</span>
    );

  const kitActions = (bunny: RosterBunny, position: number) => {
    return (
      <>
        {/* Choosing kits to mark Död (roster sync) */}
        {choosingDead && markable.includes(bunny.id) && (
          <input
            type="checkbox"
            checked={deadChoice.includes(bunny.id)}
            aria-label={t("litterRoster.markDeadCheckbox", { position })}
            onChange={(e) =>
              setMarkDeadIds((ids) =>
                e.target.checked
                  ? [...(ids ?? []), bunny.id]
                  : (ids ?? []).filter((id) => id !== bunny.id),
              )
            }
            style={{ width: 22, height: 22, accentColor: "var(--sb-lera)" }}
          />
        )}
        <Tooltip title={t("litterRoster.editTooltip")} arrow>
          <IconButton
            size="small"
            aria-label={t("litterRoster.editKit", { position })}
            onClick={() => {
              openNext.current = false; // another step: no next kit opens
              setEditBunnyId(bunny.id);
            }}
          >
            <EditIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        {/* Any open kit that holds a number can be registered, in any order */}
        {canRegister(bunny) && (
          <Tooltip
            title={
              isTooYoung
                ? t("litterRoster.registerDisabledAge", {
                    days: daysUntilRegister,
                  })
                : t("litterRoster.registerTooltip")
            }
            arrow
          >
            <span>
              <button
                type="button"
                className="sb-btn sb-btn-sm"
                disabled={isTooYoung}
                onClick={() => {
                  openNext.current = false;
                  setPromoteBunnyId(bunny.id);
                }}
              >
                {t("litterRoster.registerButton")}
              </button>
            </span>
          </Tooltip>
        )}
      </>
    );
  };

  return (
    <div className={styles["mb-roster"]} data-testid="litter-roster">
      <div className={styles["mb-roster-head"]}>
        <span className="sb-eyebrow" style={{ letterSpacing: "0.1em" }}>
          {t("litterRoster.title")}
          {upToDate &&
            kits > 0 &&
            ` (${
              litterSize != null
                ? t("litterRoster.countOf", {
                    added: kits,
                    born: litterSize,
                  })
                : kits
            })`}
        </span>
        {/* 6-week registration gate */}
        {ageInDays != null &&
          (isTooYoung ? (
            <span className="sb-badge sb-badge-lera">
              {t("litterRoster.gateClosed", { days: daysUntilRegister })}
            </span>
          ) : (
            <span className="sb-badge sb-badge-mossa">
              {t("litterRoster.gateOpen")}
            </span>
          ))}
      </div>

      {addError && (
        <Alert
          severity="error"
          sx={{ mb: 1 }}
          onClose={() => setAddError(null)}
        >
          {addError}
        </Alert>
      )}

      {reorderError && (
        <Alert
          severity="error"
          sx={{ mb: 1 }}
          onClose={() => setReorderError(null)}
        >
          {reorderError}
        </Alert>
      )}

      {mustMarkDead > 0 && (
        <Alert severity="warning" sx={{ mb: 1 }}>
          {t("litterRoster.syncWarning", {
            alive: alive.length,
            alive6w,
            count: mustMarkDead,
          })}
          <div
            style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}
          >
            {markDeadIds == null ? (
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                disabled={isPending}
                onClick={() =>
                  // Suggest the last undecided kits; only the breeder knows which died
                  setMarkDeadIds(
                    roster
                      .filter((b) => b.fate === "undecided" && !b.individual)
                      .slice(-mustMarkDead)
                      .map((b) => b.id),
                  )
                }
              >
                {t("litterRoster.markDeadChoose")}
              </button>
            ) : (
              <>
                <span className="sb-meta" style={{ flexBasis: "100%" }}>
                  {t("litterRoster.markDeadHint")}
                </span>
                <button
                  type="button"
                  className="sb-btn sb-btn-sm"
                  // Not on a roster that is being read or could not be read
                  disabled={
                    isPending ||
                    !upToDate ||
                    isLoading ||
                    deadChoice.length === 0
                  }
                  onClick={handleMarkDead}
                >
                  {t("litterRoster.markDeadConfirm", {
                    count: deadChoice.length,
                  })}
                </button>
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary sb-btn-sm"
                  disabled={isPending}
                  onClick={() => setMarkDeadIds(null)}
                >
                  {t("litterRoster.markDeadCancel")}
                </button>
              </>
            )}
          </div>
        </Alert>
      )}

      {isLoading && (
        <Box
          sx={{
            display: "flex",
            justifyContent: "center",
            py: 1,
          }}
        >
          <CircularProgress size={20} />
        </Box>
      )}

      {fetchError && !isLoading && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {t("litterRoster.errorFetch")}
        </Alert>
      )}

      {!isLoading && !fetchError && kits === 0 && (
        <p className="sb-meta" style={{ margin: "4px 0 10px" }}>
          {t("litterRoster.emptyState")}
        </p>
      )}

      {(kits > 0 || notAdded > 0) && (
        // One line per born kit: registered rabbits, the roster, then kits not added yet
        <div
          className={styles["mb-ledger"]}
          onClick={(e) => e.stopPropagation()}
        >
          <div className={styles["mb-ledger-head"]} aria-hidden="true">
            <span className={styles["mb-ledger-drag"]} />
            <span className={styles["mb-ledger-pos"]}>
              {t("litterRoster.colPos")}
            </span>
            <span className={styles["mb-ledger-who"]}>
              <span>{t("litterRoster.colNumber")}</span>
              <span>{t("litterRoster.colName")}</span>
            </span>
            <span className={styles["mb-ledger-fate"]}>
              {t("litterRoster.fateLabel")}
            </span>
            <span className={styles["mb-ledger-act"]} />
          </div>

          {unlistedRows.map((individual, n) => (
            <div
              key={String(individual.number)}
              className={styles["mb-ledger-row"]}
              data-testid="unlisted-row"
            >
              <span className={styles["mb-ledger-drag"]} />
              <span className={styles["mb-ledger-pos"]}>{n + 1}</span>
              {registeredCells(
                String(individual.number),
                individual.name,
                individual.sex ?? pageSex.get(String(individual.number)),
              )}
              <span className={styles["mb-ledger-act"]} />
            </div>
          ))}

          <DragDropContext
            onBeforeDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
          >
            <Droppable droppableId={`litter-roster-${breeding.id}`}>
              {(droppableProvided) => (
                <div
                  ref={droppableProvided.innerRef}
                  {...droppableProvided.droppableProps}
                >
                  {rosterRows.map((bunny, index) => {
                    const position = unlistedRows.length + index + 1;
                    const isLinked = bunny.individual != null;
                    return (
                      <Draggable
                        key={bunny.id}
                        draggableId={String(bunny.id)}
                        index={index}
                        // A registered kit keeps its number wherever it stands
                        isDragDisabled={isLinked}
                      >
                        {(draggableProvided) => (
                          <div
                            ref={draggableProvided.innerRef}
                            {...draggableProvided.draggableProps}
                            className={styles["mb-ledger-row"]}
                            data-k={
                              isLinked || bunny.fate === "undecided"
                                ? undefined
                                : "decided"
                            }
                            data-testid="kit-row"
                          >
                            <span
                              {...draggableProvided.dragHandleProps}
                              className={styles["mb-ledger-drag"]}
                              title={
                                isLinked
                                  ? undefined
                                  : t("litterRoster.dragTooltip")
                              }
                            >
                              {!isLinked && <DragIndicatorIcon />}
                            </span>
                            <span className={styles["mb-ledger-pos"]}>
                              {position}
                            </span>
                            {isLinked ? (
                              registeredCells(
                                String(bunny.individual?.number),
                                bunny.individual?.name,
                                bunny.individual?.sex,
                                bunny.notes,
                                bunny.label,
                              )
                            ) : (
                              <>
                                <span className={styles["mb-ledger-who"]}>
                                  {kitNumber(bunny)}
                                  <span className={styles["mb-ledger-name"]}>
                                    {bunny.label && (
                                      <span
                                        className={styles["mb-ledger-label"]}
                                      >
                                        {bunny.label}
                                      </span>
                                    )}
                                    <MbSex sex={bunny.observed_sex} />
                                    {bunny.observed_color && (
                                      <span className="sb-meta">
                                        {colorLabel(bunny.observed_color)}
                                      </span>
                                    )}
                                    {bunny.color_note && (
                                      <span className="sb-meta">
                                        {bunny.observed_color && "· "}
                                        {bunny.color_note}
                                      </span>
                                    )}
                                    {bunny.notes && (
                                      <span className="sb-meta">
                                        {bunny.notes}
                                      </span>
                                    )}
                                  </span>
                                </span>
                                <span className={styles["mb-ledger-fate"]}>
                                  {t(`bunny.fate.${bunny.fate}`)}
                                </span>
                              </>
                            )}
                            <span className={styles["mb-ledger-act"]}>
                              {!isLinked && kitActions(bunny, position)}
                            </span>
                          </div>
                        )}
                      </Draggable>
                    );
                  })}
                  {droppableProvided.placeholder}
                </div>
              )}
            </Droppable>
          </DragDropContext>

          {Array.from({ length: notAdded }, (_, n) => (
            <div
              key={`not-added-${n}`}
              className={styles["mb-ledger-row"]}
              data-k="not-added"
            >
              <span className={styles["mb-ledger-drag"]} />
              <span className={styles["mb-ledger-pos"]}>{kits + n + 1}</span>
              <span className={styles["mb-ledger-who"]}>
                <span className={styles["mb-ledger-num"]}>–</span>
                <span className={styles["mb-ledger-name"]}>
                  {t("litterRoster.notAdded")}
                </span>
              </span>
              <span className={styles["mb-ledger-fate"]} />
              <span className={styles["mb-ledger-act"]}>
                {n === 0 && (
                  <button
                    type="button"
                    className="sb-btn sb-btn-secondary sb-btn-sm"
                    disabled={isPending}
                    onClick={() => handleAddBunnies(addAll)}
                  >
                    {t("litterRoster.addN", { count: addAll })}
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      {numbersFollowRows && (
        <p className="sb-meta" style={{ margin: "8px 0 0" }}>
          {t("litterRoster.numbersHelp")}
        </p>
      )}

      {/* Litters without a born count (old data) add kits by number; the
          others get a line per kit not added yet in the ledger above */}
      {!upToDate ? null : litterSize == null ? (
        <div className={styles["mb-roster-add"]}>
          <input
            className="sb-input"
            type="number"
            min={1}
            max={maxAdd}
            value={addCount === "" ? "" : Math.min(addCount, maxAdd)}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === "") {
                setAddCount(""); // allow clearing so the user can retype
                return;
              }
              const parsed = parseInt(raw, 10);
              if (Number.isNaN(parsed)) return;
              setAddCount(Math.min(maxAdd, Math.max(1, parsed)));
            }}
            onBlur={() => {
              if (addCount === "") setAddCount(1);
            }}
            style={{ width: 72, minHeight: 36, padding: "6px 10px" }}
            aria-label={t("litterRoster.addCount")}
          />
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            disabled={isPending}
            onClick={() => handleAddBunnies()}
          >
            {isPending
              ? t("litterRoster.adding")
              : `+ ${t("litterRoster.add")}`}
          </button>
        </div>
      ) : (
        kits > litterSize && (
          <p className="sb-meta" style={{ marginTop: 8 }}>
            {t("litterRoster.overFull", { added: kits, born: litterSize })}
          </p>
        )
      )}

      {/* Promote dialog */}
      {activeBunny && (
        <RegisterRabbitDialog
          key={activeBunny.id}
          open
          bunny={activeBunny}
          position={unlistedRows.length + roster.indexOf(activeBunny) + 1}
          breeding={breeding}
          herdId={herdId}
          onClose={closePromote}
          onRegisterAnother={
            hasNextKit
              ? () => {
                  setPromoteBunnyId(null);
                  openNext.current = true;
                  fetchRoster();
                }
              : undefined
          }
        />
      )}

      {/* Edit dialog */}
      {activeEditBunny && (
        <BunnyEditDialog
          open
          bunny={activeEditBunny}
          roster={roster}
          firstPosition={unlistedRows.length + 1}
          herdId={herdId}
          ads={ads}
          colorOptions={colors ?? []}
          colorsLoading={colors === null}
          onClose={() => {
            setEditBunnyId(null);
            // A manager may have reverted changes from the history section
            fetchRoster();
          }}
          onRosterChanged={fetchRoster}
          onSaved={(fate) => {
            setEditBunnyId(null);
            if (activeEditBunny.fate === "undecided")
              offerMoveUp([activeEditBunny.id], fate);
            fetchRoster();
          }}
          onDeleted={(deleted) => {
            const index = roster.findIndex((r) => r.id === deleted.id);
            setEditBunnyId(null);
            setPendingUndo({
              bunny: deleted,
              index: index === -1 ? roster.length : index,
            });
            fetchRoster();
          }}
        />
      )}

      {/* Number change: asked before the rows move */}
      {ask && (
        <BackDialog open onClose={() => setAsk(null)} maxWidth="xs" fullWidth>
          <DialogTitle>{ask.title}</DialogTitle>
          <DialogContent>
            {ask.intro && <DialogContentText>{ask.intro}</DialogContentText>}
            {ask.changes.map((c) => (
              <DialogContentText key={c.bunny.id}>
                {c.to == null
                  ? t("litterRoster.changeLost", {
                      name: kitName(c.bunny, nrOf(c.bunny), t),
                      from: c.from,
                    })
                  : c.from == null
                    ? t("litterRoster.changeGained", {
                        name: kitName(c.bunny, nrOf(c.bunny), t),
                        to: c.to,
                      })
                    : t("litterRoster.changeLine", {
                        name: kitName(c.bunny, nrOf(c.bunny), t),
                        to: c.to,
                        from: c.from,
                      })}
              </DialogContentText>
            ))}
            <DialogContentText sx={{ mt: 1 }}>{ask.outro}</DialogContentText>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button
              variant="outlined"
              onClick={() => setAsk(null)}
              sx={{ minHeight: 44 }}
            >
              {ask.no}
            </Button>
            <Button
              variant="contained"
              onClick={() => {
                const { order, seen } = ask;
                setAsk(null);
                doReorder(order, seen);
              }}
              sx={{ minHeight: 44 }}
            >
              {ask.yes}
            </Button>
          </DialogActions>
        </BackDialog>
      )}

      {/* Undo-delete toast */}
      <Snackbar
        open={!!pendingUndo}
        autoHideDuration={6000}
        onClose={(_, reason) => {
          if (reason !== "clickaway") setPendingUndo(null);
        }}
        message={t("litterRoster.deletedUndo")}
        action={
          <Button color="secondary" size="small" onClick={handleUndoDelete}>
            {t("litterRoster.undo")}
          </Button>
        }
      />
    </div>
  );
}
