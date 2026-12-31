"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  Grid,
  Link as MuiLink,
  Radio,
  RadioGroup,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { DatePicker } from "@mui/x-date-pickers/DatePicker";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";
import { sv as svLocale } from "date-fns/locale";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import { useOptionalUser } from "@/lib/user-context";
import { useFirstLitter } from "@/components/herd/useFirstLitter";
import { useSnackbar } from "@/components/SnackbarProvider";
import {
  checkLitterOrder,
  type DeleteBreedingOptions,
  getLitterRoster,
  type LitterOrderConflict,
  type RosterBunny,
  renumberLitters,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";
import type { BreedingRecord } from "@/app/(app)/stamboken/(dashboard)/min-besattning/min-besattning-ui";
import styles from "@/app/(app)/stamboken/(dashboard)/min-besattning/min-besattning.module.css";
import { LitterListing } from "@/components/marknad/LitterListing.client";
import type { LitterListingState } from "@/lib/marknad";
import { LitterRoster } from "./LitterRoster";
import { firstOpenKit, isUndecided } from "@/components/herd/rosterRows";
import { renumberView, type RenumberFlow } from "./renumberFlow";
import { RenumberBackLink } from "@/components/herd/RenumberBackLink";
import { BackDialog } from "@/components/BackDialog";

const RegisterRabbitDialog = dynamic(
  () => import("./RegisterRabbitDialog").then((m) => m.RegisterRabbitDialog),
  { ssr: false },
);
const LitterNumberConflictDialog = dynamic(
  () =>
    import("./LitterNumberConflictDialog").then(
      (m) => m.LitterNumberConflictDialog,
    ),
  { ssr: false },
);

interface BreedingListProps {
  breedings: any[];
  isLoading: boolean;
  /** true when the breeding was deleted */
  onDelete?: (
    breedingId: number,
    options?: DeleteBreedingOptions,
  ) => Promise<boolean>;
  isDeletingId?: number | null;
  onRegisterFirst?: () => void;
  onRegisterBirth?: (data: {
    breedingId: number;
    date: string;
    litter_size: number;
    litter_size6w?: number | null;
    notes?: string;
    litter_number?: number;
  }) => Promise<boolean>;
  onUpdate?: (data: {
    id: number;
    breeding_herd: string;
    breed_date?: string;
    breed_notes?: string;
    birth_date?: string;
    birth_notes?: string;
    litter_size?: number | null;
    litter_size6w?: number | null;
    reason?: string;
  }) => Promise<boolean | { reasonError: string }>; // the server's 400 at the reason field (#484)
  // Confirms the count alive at 6 weeks of a preliminary litter as it stands
  onConfirmCount?: (breedingId: number, count: number) => Promise<boolean>;
  canEdit?: boolean;
  /** Numrera om at the years; the server refuses a user without rights in the herd (403) */
  canRenumber?: boolean;
  herdId?: string;
  /** Open this breeding's card and scroll to it (a to-do's link on Översikt) */
  openId?: number | null;
  /** Open Numrera om for this year (numrera_om in a link, #484); a new nonce asks again */
  renumberRequest?: { year: number; nonce: number; include?: number } | null;
  /** Where "Tillbaka till …" leads after a renumber: individ:<id> or a path inside Stamboken */
  back?: string | null;
  /** The public ads of the herd's litters, by breeding id (#60); nothing with the ads off */
  litterAds?: Record<string, LitterListingState> | null;
}

/** A picked day as YYYY-MM-DD, in local time. */
const isoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("sv-SE", {
    dateStyle: "long",
  });

/** Pending matings first, then litters grouped by birth year, as expandable cards */
export function BreedingList({
  breedings,
  isLoading,
  onDelete,
  isDeletingId,
  onRegisterFirst,
  onRegisterBirth,
  onUpdate,
  onConfirmCount,
  canEdit,
  canRenumber = canEdit,
  herdId,
  openId,
  renumberRequest,
  back,
  litterAds,
}: BreedingListProps) {
  const { t } = useTranslation();
  const { showSnackbar } = useSnackbar();
  const env = useMode();
  const user = useOptionalUser();
  const [expandedId, setExpandedId] = useState<number | null>(openId ?? null);
  const [deleteTarget, setDeleteTarget] = useState<BreedingRecord | null>(null);
  const [keepMating, setKeepMating] = useState(true);
  const mating = keepMating ? "keep" : "delete";
  const roster =
    (deleteTarget?.bunnies_decided ?? 0) +
    (deleteTarget?.bunnies_undecided ?? 0);
  // A new openId (Back to another to-do's link) opens that card, also while the tab is shown
  const [openedFor, setOpenedFor] = useState(openId);
  // the year whose order is being fetched: its button waits
  const [checkingYear, setCheckingYear] = useState<number | null>(null);
  const askRef = useRef(0);
  // A renumber succeeded: the way back to the registration is offered (#484)
  const [renumbered, setRenumbered] = useState(false);
  if (openId !== openedFor) {
    setOpenedFor(openId);
    if (openId != null) setExpandedId(openId);
  }

  React.useEffect(() => {
    if (openId == null) return;
    const card = document.getElementById(`breeding-${openId}`);
    card?.scrollIntoView({ block: "start" });
    card?.focus({ preventScroll: true });
  }, [openId]);
  const [birthFormId, setBirthFormId] = useState<number | null>(null);
  const [birthDate, setBirthDate] = useState<Date | null>(new Date());
  const [litterSize, setLitterSize] = useState("");
  const [litterSize6w, setLitterSize6w] = useState("");
  const [birthNotes, setBirthNotes] = useState("");
  const [isSubmittingBirth, setIsSubmittingBirth] = useState(false);
  // Raised when a birth was refused: the year's numbers may have changed since the question was asked
  const [birthRefused, setBirthRefused] = useState(0);
  const firstLitter = useFirstLitter(
    herdId ?? "",
    birthDate && !isNaN(birthDate.getTime()) ? isoDate(birthDate) : null,
    herdId && birthFormId != null ? { breeding_id: birthFormId } : null,
    birthRefused,
  );
  const [editId, setEditId] = useState<number | null>(null);
  const [editBreedDate, setEditBreedDate] = useState<Date | null>(null);
  const [editBirthDate, setEditBirthDate] = useState<Date | null>(null);
  const [editLitterSize, setEditLitterSize] = useState("");
  const [editLitterSize6w, setEditLitterSize6w] = useState("");
  const [editBreedNotes, setEditBreedNotes] = useState("");
  const [editBirthNotes, setEditBirthNotes] = useState("");
  const [editReason, setEditReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);
  // The registration dialog: the litter, with its first open kit when it has one
  const [registerTarget, setRegisterTarget] = useState<{
    breedingId: number;
    bunny?: RosterBunny;
    position?: number;
    /** another open kit follows the one in the dialog: one with a number, or any in a litter without one */
    hasNext?: boolean;
  } | null>(null);
  const [registerError, setRegisterError] = useState<string | null>(null);
  // after a failed check following a delete: check that year again (its heading may be gone with the litter)
  const [retryDelete, setRetryDelete] = useState<(() => void) | null>(null);
  // The error alert sits above the list: bring it into view, the click may have been far below (#490)
  const registerErrorRef = useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (registerError)
      registerErrorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [registerError]);
  const [renumber, setRenumber] = useState<
    RenumberFlow<{
      conflicts: LitterOrderConflict[];
      // register: before a registration; delete: after a litter was deleted; year: from the year heading
      mode: "register" | "delete" | "year";
      deletedNumber?: number;
      mayRenumber: boolean;
      renumberInfo?: string;
      // null when the conflict was detected right after a birth registration —
      // there is no pending rabbit registration to resume after renumbering.
      pendingBreedingId: number | null;
      // the litter the server was asked about, asked again when the list changed before the confirm (null: the whole year)
      breedingId: number | null;
      // the year checked, renumbered on confirm (a mating's date in a conflict may be the year before)
      year: number;
      // a litter without a number that has rabbits, numbered too (#484 step 5)
      include?: number;
      // the list shown, as check-order's digest: the confirm renumbers only that list
      digest: string;
    }>
  >({ phase: "closed" });
  // Captured once at mount — stable age-gate reference (avoids hydration mismatch)
  const [nowMs] = useState(() => Date.now());
  const [guideDismissed, setGuideDismissed] = useState(true);

  React.useEffect(() => {
    setGuideDismissed(localStorage.getItem("litterGuideDismissed") === "1");
  }, []);

  const dismissGuide = () => {
    localStorage.setItem("litterGuideDismissed", "1");
    setGuideDismissed(true);
  };

  // The same kit the litter list's Registrera takes; a litter without an open row is registered as a litter
  const openRegister = async (breedingId: number) => {
    setRegisterError(null);
    setRetryDelete(null);
    const roster = await getLitterRoster(breedingId).catch(() => null);
    // An unread roster may hold open kits: never register beside it
    if (!roster?.success) {
      setRegisterTarget(null);
      setRegisterError(t("litterRoster.errorFetch"));
      return;
    }
    const kit = firstOpenKit(roster.data, roster.unlisted?.length ?? 0);
    const noLitterNumber =
      breedings.find((b) => b.id === breedingId)?.litter_number == null;
    setRegisterTarget({
      breedingId,
      bunny: kit?.bunny,
      position: kit?.position,
      hasNext: roster.data.some(
        (b) =>
          b.id !== kit?.bunny.id &&
          isUndecided(b) &&
          (b.provisional_number != null || noLitterNumber),
      ),
    });
  };

  const handleRegisterClick = async (b: any) => {
    setRegisterError(null);
    setRetryDelete(null);
    if (!herdId || !b.birth_date) return;
    const year = Number(b.birth_date.substring(0, 4));
    // The server decides whether registering here waits for a renumber, and then answers the renumber's own list:
    // an unnumbered litter born before a numbered one, an open mating counted from its date + 30 days (#397).
    const ask = ++askRef.current;
    const result = await checkLitterOrder(herdId, year, false, b.id);
    if (ask !== askRef.current) return; // a later check answers instead
    if (result.success && !result.data.consistent) {
      setRenumber({
        phase: "conflict",
        data: {
          conflicts: result.data.conflicts,
          mode: "register",
          mayRenumber: result.data.may_renumber ?? true,
          renumberInfo: result.data.renumber_info,
          pendingBreedingId: b.id,
          breedingId: b.id,
          year: result.data.year ?? year,
          digest: result.data.digest,
        },
      });
    } else {
      await openRegister(b.id);
    }
  };

  // Closed, and a registration the dialog stood before goes on
  const closeRenumber = async (data: {
    mode: string;
    pendingBreedingId: number | null;
  }) => {
    setRenumber({ phase: "closed" });
    if (data.mode === "register" && data.pendingBreedingId != null)
      await openRegister(data.pendingBreedingId);
  };

  const handleRenumberConfirm = async () => {
    if (renumber.phase !== "conflict" || !herdId) return;
    const { data } = renumber;
    setRenumber({ phase: "renumbering", data });
    let result;
    try {
      // The list shown: the server renumbers only that list, or refuses (renumber_changed).
      result = await (data.include == null
        ? renumberLitters(herdId, data.year, true, env, data.digest)
        : renumberLitters(
            herdId,
            data.year,
            true,
            env,
            data.digest,
            data.include,
          ));
    } catch {
      result = null; // dropped connection: back to the dialog with an error
    }
    // Changed since it was shown: ask about the litter again, as before the dialog.
    const fresh =
      result?.success === false && result.errorTitle === "renumber_changed"
        ? await (
            data.include == null
              ? checkLitterOrder(
                  herdId,
                  data.year,
                  false,
                  data.breedingId ?? undefined,
                )
              : checkLitterOrder(
                  herdId,
                  data.year,
                  false,
                  undefined,
                  data.include,
                )
          ).catch(() => null)
        : null;
    // Renumbered, or no longer blocked (after a delete: its gap no longer closes): go on with the registration
    // the dialog stood before.
    if (
      result?.success ||
      (fresh?.success &&
        (fresh.data.consistent ||
          (data.mode === "delete" &&
            !closesGap(fresh.data.conflicts, data.deletedNumber))))
    ) {
      if (result?.success) setRenumbered(true);
      // registered rabbits moved: the dialog stays as the list of what to do now
      if (
        result?.success &&
        data.conflicts.some((c) => (c.rabbits ?? []).length > 0)
      ) {
        setRenumber({ phase: "done", data });
        return;
      }
      if (result?.success)
        showSnackbar(
          t("addRabbit.conflict.flow.doneSnackbar", { year: data.year }),
          "success",
        );
      await closeRenumber(data);
      return;
    }
    if (fresh?.success) {
      // The new list, renumbered on the next confirm
      setRenumber({
        phase: "conflict",
        data: {
          ...data,
          conflicts: fresh.data.conflicts,
          mayRenumber: fresh.data.may_renumber ?? true,
          renumberInfo: fresh.data.renumber_info,
          year: fresh.data.year ?? data.year,
          digest: fresh.data.digest,
        },
        error: t("addRabbit.conflict.renumberChanged"),
      });
      return;
    }
    setRenumber({
      phase: "conflict",
      data,
      error:
        result?.errorStatus === 403
          ? t("addRabbit.conflict.renumberManagerRequired")
          : t("addRabbit.conflict.renumberFailed"),
    });
  };

  // After a delete, ask only when a later litter moves down to close its gap
  const closesGap = (conflicts: LitterOrderConflict[], deleted?: number) =>
    conflicts.some(
      (c) =>
        c.current_litter_number != null &&
        c.current_litter_number > (deleted ?? 0) &&
        c.suggested_litter_number < c.current_litter_number,
    );

  // Asks about a whole year (no litter, gaps count) and opens the renumber dialog; from the year heading, a
  // consistent year says so.
  const askYear = async (
    year: number,
    mode: "delete" | "year",
    deletedNumber?: number,
    include?: number,
  ) => {
    if (!herdId) return;
    setRegisterError(null);
    setRetryDelete(null);
    // only the latest check opens the dialog: an earlier one answering later would put another year under Ja
    const ask = ++askRef.current;
    setCheckingYear(year);
    // a litter without a number only when a link asked for it (#484 step 5)
    const result = await (
      include == null
        ? checkLitterOrder(herdId, year)
        : checkLitterOrder(herdId, year, false, undefined, include)
    ).catch(() => null);
    setCheckingYear((c) => (c === year ? null : c)); // this year's button waits no longer, another year's still may
    if (ask !== askRef.current) return;
    if (!result?.success) {
      if (mode === "delete") {
        // the litter is gone already: say so, and offer the check again
        setRegisterError(t("addRabbit.conflict.flow.checkFailedDelete"));
        setRetryDelete(() => () => askYear(year, mode, deletedNumber));
      } else setRegisterError(t("addRabbit.conflict.flow.checkFailed"));
      return;
    }
    if (mode === "delete" && !closesGap(result.data.conflicts, deletedNumber))
      return;
    setRenumber({
      phase: "conflict",
      data: {
        conflicts: result.data.conflicts,
        mode,
        deletedNumber,
        mayRenumber: result.data.may_renumber ?? true,
        renumberInfo: result.data.renumber_info,
        pendingBreedingId: null,
        breedingId: null,
        year,
        include,
        digest: result.data.digest,
      },
    });
  };

  // The link from a registration that waits for a renumber: the year's list opens, once per request
  const askedFor = useRef<number | null>(null);
  React.useEffect(() => {
    if (!renumberRequest || !canRenumber || !herdId) return;
    if (askedFor.current === renumberRequest.nonce) return;
    askedFor.current = renumberRequest.nonce;
    askYear(renumberRequest.year, "year", undefined, renumberRequest.include);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renumberRequest, canRenumber, herdId]);

  // A deleted litter leaves a gap: ask right away whether to close it.
  const handleDelete = async (
    b: BreedingRecord,
    options?: DeleteBreedingOptions,
  ) => {
    if (
      !onDelete ||
      !(await onDelete(b.id, options)) ||
      b.litter_number == null
    )
      return;
    if (!b.birth_date && !b.breed_date) return;
    // an open mating counts from its date + 30 days, as the server does
    const year = b.birth_date
      ? Number(b.birth_date.substring(0, 4))
      : new Date(
          new Date(b.breed_date!).getTime() + 30 * 86400000,
        ).getUTCFullYear();
    if (!year) return;
    await askYear(year, "delete", b.litter_number);
  };

  const startEdit = (b: any) => {
    setEditId(b.id);
    setExpandedId(b.id);
    setBirthFormId(null);
    setEditBreedDate(b.breed_date ? new Date(b.breed_date) : null);
    setEditBirthDate(b.birth_date ? new Date(b.birth_date) : null);
    setEditLitterSize(b.litter_size != null ? String(b.litter_size) : "");
    setEditLitterSize6w(b.litter_size6w != null ? String(b.litter_size6w) : "");
    setEditBreedNotes(b.breed_notes || "");
    setEditBirthNotes(b.birth_notes || "");
    setEditReason("");
    setReasonError(null);
  };

  // Another birth date on a litter with registered rabbits: anyone but the herd's owner and caretaker says why (#484)
  const needsReason = (b: any) =>
    !user?.is_owner?.includes(b.breeding_herd) &&
    (b.individuals?.length ?? 0) > 0 &&
    !!editBirthDate &&
    isoDate(editBirthDate) !== b.birth_date;

  const resetEdit = () => {
    setEditId(null);
  };

  const handleEditSubmit = async (b: any) => {
    if (!onUpdate) return;
    const fmt = (d: Date | null) => (d ? isoDate(d) : undefined);
    // only while the field shows: a reason typed for a date put back again belongs to no change
    const reason = needsReason(b) || reasonError ? editReason.trim() : "";
    if (needsReason(b) && !reason) {
      setReasonError(t("breeding.reasonRequired"));
      return;
    }
    setReasonError(null);
    setIsSubmittingEdit(true);
    let success;
    try {
      success = await onUpdate({
        id: b.id,
        breeding_herd: b.breeding_herd,
        breed_date: fmt(editBreedDate),
        breed_notes: editBreedNotes,
        birth_date: fmt(editBirthDate),
        birth_notes: editBirthNotes,
        litter_size: editLitterSize ? parseInt(editLitterSize) : null,
        litter_size6w: editLitterSize6w ? parseInt(editLitterSize6w) : null,
        ...(reason && { reason }),
      });
    } finally {
      setIsSubmittingEdit(false);
    }
    if (typeof success === "object") setReasonError(success.reasonError);
    else if (success) resetEdit();
  };

  const resetBirthForm = () => {
    setBirthFormId(null);
    setBirthDate(new Date());
    setLitterSize("");
    setLitterSize6w("");
    setBirthNotes("");
  };

  const handleBirthSubmit = async (breedingId: number) => {
    if (!onRegisterBirth || !birthDate || !litterSize) return;
    const yyyy = birthDate.getFullYear();
    setIsSubmittingBirth(true);
    let success;
    try {
      success = await onRegisterBirth({
        breedingId,
        date: isoDate(birthDate),
        litter_size: parseInt(litterSize),
        litter_size6w: litterSize6w ? parseInt(litterSize6w) : null,
        notes: birthNotes || undefined,
        litter_number: firstLitter.litterNumber,
      });
    } finally {
      setIsSubmittingBirth(false);
    }
    if (success) {
      resetBirthForm();
      // A birth that no free litter number fits (#490): surface the renumber
      // dialog right away instead of at register time.
      if (herdId) {
        const check = await checkLitterOrder(herdId, yyyy, false, breedingId);
        if (check.success && !check.data.consistent) {
          setRenumber({
            phase: "conflict",
            data: {
              conflicts: check.data.conflicts,
              // no registration waits on it: the year's own wording, not "… och registrera"
              mode: "year",
              mayRenumber: check.data.may_renumber ?? true,
              renumberInfo: check.data.renumber_info,
              pendingBreedingId: null,
              breedingId,
              year: check.data.year ?? yyyy,
              digest: check.data.digest,
            },
          });
        }
      }
    } else setBirthRefused((n) => n + 1);
  };

  // Matings (no birth yet) get their own leading section per the handoff;
  // litters group by birth year, newest year first, newest first within year.
  const { matings, litterYears } = useMemo(() => {
    const pendingMatings = breedings
      .filter((b: any) => !b.birth_date)
      .sort((a: any, b: any) =>
        (a.breed_date || "").localeCompare(b.breed_date || ""),
      );
    const groups: Record<string, any[]> = {};
    for (const b of breedings) {
      if (!b.birth_date) continue;
      const year = b.birth_date.substring(0, 4);
      if (!groups[year]) groups[year] = [];
      groups[year].push(b);
    }
    for (const items of Object.values(groups)) {
      items.sort((a: any, b: any) =>
        (b.birth_date || "").localeCompare(a.birth_date || ""),
      );
    }
    return {
      matings: pendingMatings,
      litterYears: Object.entries(groups).sort(([a], [b]) =>
        b.localeCompare(a),
      ),
    };
  }, [breedings]);

  const handleToggle = (id: number) => {
    setExpandedId((prev) => (prev === id ? null : id));
  };

  if (isLoading) {
    return (
      <Box
        sx={{
          display: "flex",
          justifyContent: "center",
          p: 4,
        }}
      >
        <CircularProgress />
      </Box>
    );
  }

  if (breedings.length === 0) {
    return (
      <div className={styles["mb-empty"]}>
        <p style={{ margin: 0 }}>{t("breeding.noBreedings")}</p>
        {onRegisterFirst && (
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            style={{ marginTop: 16 }}
            onClick={onRegisterFirst}
          >
            {t("breeding.registerFirst")}
          </button>
        )}
      </div>
    );
  }

  /** Render a clickable individual link */
  const IndividualLink = ({
    number,
    name,
  }: {
    number: string | null;
    name?: string | null;
  }) =>
    !number ? (
      <span>Okänd</span>
    ) : (
      <MuiLink
        component={Link}
        href={`/stamboken/individ/${encodeURIComponent(number)}`}
        underline="hover"
        color="inherit"
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
        sx={{ fontWeight: "inherit", "&:hover": { color: "primary.main" } }}
      >
        {name || number}
      </MuiLink>
    );

  const renderBreedingCard = (b: any) => {
    const isExpanded = expandedId === b.id;
    const isMatingOnly = !b.birth_date;
    const hasNotes = b.breed_notes || b.birth_notes;
    const hasBothDates = b.breed_date && b.birth_date;
    const offspring = b.individuals || [];
    const canDelete = offspring.length === 0;
    const isDeleting = isDeletingId === b.id;
    const gestation =
      isMatingOnly && b.breed_date
        ? (() => {
            const day = Math.floor(
              (nowMs - new Date(b.breed_date).getTime()) / 86400000,
            );
            return {
              day,
              pct: Math.min(100, Math.round((day / 31) * 100)),
              due: new Date(new Date(b.breed_date).getTime() + 31 * 86400000)
                .toISOString()
                .slice(0, 10),
            };
          })()
        : null;

    return (
      <article
        key={b.id}
        id={`breeding-${b.id}`}
        tabIndex={-1}
        data-testid="breeding-card"
        className={`sb-card ${styles["mb-breeding-card"]}${
          isMatingOnly ? ` ${styles["is-mating"]}` : ""
        }`}
        onClick={() => handleToggle(b.id)}
      >
        {/* Summary row — the whole card stays clickable as before; the chevron
            stays a real button so getByRole("button", { name: "Detaljer" })
            keeps working */}
        <div className={styles["mb-breeding-summary"]}>
          <span className={styles["mb-breeding-title"]}>
            <span className={styles["mb-row-name"]}>
              <IndividualLink number={b.mother} name={b.mother_name} /> ×{" "}
              <IndividualLink number={b.father} name={b.father_name} />
            </span>
            <span className="sb-meta">
              {b.mother && b.mother_name ? `${b.mother} × ${b.father} · ` : ""}
              {b.birth_date
                ? `${t("breeding.born")} ${b.birth_date}`
                : b.breed_date
                  ? `${t("breeding.mating")} ${b.breed_date}`
                  : ""}
            </span>
          </span>
          <span className={styles["mb-breeding-chips"]}>
            {isMatingOnly ? (
              <span className="sb-badge sb-badge-lera">
                {t("breeding.matingStatus")}
              </span>
            ) : (
              <>
                {b.litter_number != null && (
                  <Tooltip title={t("breeding.litterChipTooltip")} arrow>
                    <span className="sb-badge sb-badge-skog">
                      {t("breeding.litterChip", { number: b.litter_number })}
                    </span>
                  </Tooltip>
                )}
                {b.litter_size != null && (
                  <span className="sb-badge">
                    {b.litter_size} {t("breeding.litterSize")}
                    {b.litter_size6w != null
                      ? `, ${b.litter_size6w} ${t("breeding.aliveAt6wShort")}`
                      : ""}
                    {b.litter_size6w_preliminary
                      ? ` (${t("breeding.preliminary")})`
                      : ""}
                  </span>
                )}
                {b.breed_date &&
                  b.birth_date &&
                  (() => {
                    const days = Math.round(
                      (new Date(b.birth_date).getTime() -
                        new Date(b.breed_date).getTime()) /
                        86400000,
                    );
                    return days > 0 ? (
                      <span className={`sb-badge ${styles["mb-hide-sm"]}`}>
                        {days} {t("breeding.gestationDays")}
                      </span>
                    ) : null;
                  })()}
              </>
            )}
          </span>
          <button
            type="button"
            className={`${styles["mb-caret"]}${
              isExpanded ? ` ${styles["is-open"]}` : ""
            }`}
            aria-label={t("breeding.details")}
            aria-expanded={isExpanded}
            onClick={(e) => {
              e.stopPropagation();
              handleToggle(b.id);
            }}
          >
            ›
          </button>
        </div>

        {/* Gestation strip on current matings (prototype isCurrent: day <= 35) */}
        {isMatingOnly && gestation && gestation.day <= 35 && (
          <div className={styles["mb-breeding-gestation"]}>
            <div className={styles["mb-progress"]}>
              <div
                className={styles["mb-progress-fill"]}
                style={{ width: `${gestation.pct}%` }}
              />
            </div>
            <span className="sb-meta">
              dag {gestation.day} av 31 · beräknad kull {gestation.due}
            </span>
          </div>
        )}

        {!isMatingOnly && litterAds?.[b.id] && (
          <LitterListing
            listing={litterAds[b.id]}
            breedingId={b.id}
            herd={herdId}
            expanded={isExpanded}
          />
        )}

        {isExpanded && (
          <div className={styles["mb-breeding-detail"]}>
            {/* Inline edit form */}
            {editId === b.id && onUpdate ? (
              <LocalizationProvider
                dateAdapter={AdapterDateFns}
                adapterLocale={svLocale}
              >
                <Box
                  onClick={(e) => e.stopPropagation()}
                  sx={{
                    p: 2,
                    border: 1,
                    borderColor: "primary.main",
                    borderRadius: 1,
                    backgroundColor: "background.paper",
                  }}
                >
                  <Typography
                    variant="caption"
                    sx={{
                      fontWeight: "bold",
                      display: "block",
                      mb: 1,
                    }}
                  >
                    {t("breeding.editTitle")}
                  </Typography>
                  <Grid container spacing={1}>
                    <Grid size={{ xs: 12, sm: 4 }}>
                      <DatePicker
                        label={t("breeding.matingDate")}
                        value={editBreedDate}
                        maxDate={new Date()}
                        onChange={setEditBreedDate}
                        slotProps={{
                          textField: {
                            size: "small",
                            fullWidth: true,
                          },
                        }}
                      />
                    </Grid>
                    <Grid size={{ xs: 12, sm: 4 }}>
                      <DatePicker
                        label={t("breeding.birthDate")}
                        value={editBirthDate}
                        maxDate={new Date()}
                        onChange={(d) => {
                          setEditBirthDate(d);
                          setReasonError(null); // the reason asked for belonged to the date before
                          if (!d || isoDate(d) === b.birth_date)
                            setEditReason(""); // its date is put back
                        }}
                        slotProps={{
                          textField: {
                            size: "small",
                            fullWidth: true,
                          },
                        }}
                      />
                    </Grid>
                    <Grid size={{ xs: 6, sm: 2 }}>
                      <TextField
                        label={t("breeding.totalBorn")}
                        type="number"
                        size="small"
                        fullWidth
                        value={editLitterSize}
                        onChange={(e) => setEditLitterSize(e.target.value)}
                        slotProps={{
                          htmlInput: { min: 0 },
                        }}
                      />
                    </Grid>
                    <Grid size={{ xs: 6, sm: 2 }}>
                      <TextField
                        label={t("breeding.aliveAt6w")}
                        type="number"
                        size="small"
                        fullWidth
                        value={editLitterSize6w}
                        onChange={(e) => setEditLitterSize6w(e.target.value)}
                        slotProps={{
                          htmlInput: { min: 0 },
                        }}
                      />
                    </Grid>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField
                        label={t("breeding.breedNotes")}
                        size="small"
                        fullWidth
                        value={editBreedNotes}
                        onChange={(e) => setEditBreedNotes(e.target.value)}
                      />
                    </Grid>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField
                        label={t("breeding.birthNotes")}
                        size="small"
                        fullWidth
                        value={editBirthNotes}
                        onChange={(e) => setEditBirthNotes(e.target.value)}
                      />
                    </Grid>
                    {/* also when the server asks for it: its roles are the rule (#484) */}
                    {(needsReason(b) || reasonError) && (
                      <Grid size={12}>
                        <TextField
                          label={t("breeding.reason")}
                          size="small"
                          fullWidth
                          required
                          multiline
                          minRows={2}
                          value={editReason}
                          onChange={(e) => setEditReason(e.target.value)}
                          error={!!reasonError}
                          helperText={reasonError ?? t("breeding.reasonHelp")}
                          slotProps={{ htmlInput: { maxLength: 500 } }}
                        />
                      </Grid>
                    )}
                  </Grid>
                  <Box
                    sx={{
                      display: "flex",
                      gap: 1,
                      justifyContent: "flex-end",
                      mt: 1,
                    }}
                  >
                    <Button
                      size="small"
                      onClick={resetEdit}
                      disabled={isSubmittingEdit}
                      sx={{ minHeight: 44 }}
                    >
                      {t("common.cancel")}
                    </Button>
                    <Button
                      size="small"
                      variant="contained"
                      sx={{ minHeight: 44 }}
                      disabled={isSubmittingEdit}
                      onClick={() => handleEditSubmit(b)}
                    >
                      {isSubmittingEdit ? (
                        <CircularProgress size={16} color="inherit" />
                      ) : (
                        t("common.save")
                      )}
                    </Button>
                  </Box>
                </Box>
              </LocalizationProvider>
            ) : (
              <>
                {/* Read-only detail view */}
                {hasBothDates && (
                  <p className="sb-meta" style={{ margin: 0 }}>
                    {t("breeding.mating")}: {b.breed_date} &rarr;{" "}
                    {t("breeding.born")}: {b.birth_date}
                  </p>
                )}
                {b.litter_size6w_preliminary &&
                  b.litter_size6w != null &&
                  onConfirmCount &&
                  canEdit && (
                    <button
                      type="button"
                      className="sb-btn sb-btn-secondary sb-btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onConfirmCount(b.id, b.litter_size6w);
                      }}
                    >
                      {t("breeding.confirmCount")}
                    </button>
                  )}
                {b.breed_notes && (
                  <p
                    style={{
                      margin: "4px 0 0",
                      fontSize: 14,
                      color: "var(--sb-ink-2)",
                    }}
                  >
                    {b.breed_notes}
                  </p>
                )}
                {b.birth_notes && (
                  <p
                    style={{
                      margin: "4px 0 0",
                      fontSize: 14,
                      color: "var(--sb-ink-2)",
                    }}
                  >
                    {b.birth_notes}
                  </p>
                )}
              </>
            )}

            {/* Offspring list with clickable links; the kullista below lists them when shown */}
            {offspring.length > 0 && !(canEdit && !isMatingOnly && herdId) && (
              <Box sx={{ mt: 1 }}>
                <span className="sb-eyebrow" style={{ letterSpacing: "0.1em" }}>
                  {t("breeding.offspring")} ({offspring.length})
                </span>
                <div className={styles["mb-offspring"]}>
                  {offspring.map((ind: any) => (
                    <Link
                      key={ind.number || ind.id}
                      className="sb-link"
                      href={`/stamboken/individ/${encodeURIComponent(ind.number)}`}
                      onClick={(e: React.MouseEvent) => e.stopPropagation()}
                    >
                      {ind.number}
                      {ind.name ? ` – ${ind.name}` : ""}
                      {ind.sex
                        ? ` (${ind.sex === "female" ? "♀" : "♂"})`
                        : ""}
                    </Link>
                  ))}
                </div>
              </Box>
            )}

            {!hasNotes &&
              !hasBothDates &&
              offspring.length === 0 &&
              !isMatingOnly && (
                <p className="sb-meta" style={{ margin: 0 }}>
                  —
                </p>
              )}

            {/* Litter roster — Phase 15: per-bunny roster + promote flow.
                The existing "Lägg till kanin" button below is kept for the
                legacy registerIndividual flow which registers without
                a roster slot. Both flows coexist until the old button is
                explicitly removed in a follow-up. */}
            {canEdit && !isMatingOnly && herdId && isExpanded && (
              <Box onClick={(e) => e.stopPropagation()}>
                <LitterRoster
                  breeding={b}
                  herdId={herdId}
                  ads={!!litterAds?.[b.id]}
                />
              </Box>
            )}

            {/* Register birth — inline form for mating-only entries (hidden during edit) */}
            {isMatingOnly && onRegisterBirth && editId !== b.id && (
              <Box
                sx={{ mt: hasNotes ? 1 : 0 }}
                onClick={(e) => e.stopPropagation()}
              >
                {birthFormId === b.id ? (
                  <LocalizationProvider
                    dateAdapter={AdapterDateFns}
                    adapterLocale={svLocale}
                  >
                    <Box
                      sx={{
                        p: 2,
                        border: 1,
                        borderColor: "primary.main",
                        borderRadius: 1,
                        backgroundColor: "background.paper",
                      }}
                    >
                      <Typography
                        variant="caption"
                        sx={{
                          fontWeight: "bold",
                          display: "block",
                          mb: 1,
                        }}
                      >
                        {t("breeding.registerBirthAction")}
                      </Typography>
                      <Grid container spacing={1}>
                        <Grid size={{ xs: 12, sm: 4 }}>
                          <DatePicker
                            label={t("breeding.birthDate")}
                            value={birthDate}
                            maxDate={new Date()}
                            onChange={setBirthDate}
                            slotProps={{
                              textField: {
                                size: "small",
                                fullWidth: true,
                                required: true,
                              },
                            }}
                          />
                        </Grid>
                        <Grid size={{ xs: 6, sm: 2 }}>
                          <TextField
                            label={t("breeding.totalBorn")}
                            type="number"
                            size="small"
                            fullWidth
                            required
                            value={litterSize}
                            onChange={(e) => setLitterSize(e.target.value)}
                            slotProps={{
                              htmlInput: { min: 1 },
                            }}
                          />
                        </Grid>
                        <Grid size={{ xs: 6, sm: 2 }}>
                          <TextField
                            label={t("breeding.aliveAt6w")}
                            type="number"
                            size="small"
                            fullWidth
                            value={litterSize6w}
                            onChange={(e) => setLitterSize6w(e.target.value)}
                            slotProps={{
                              htmlInput: { min: 0 },
                            }}
                          />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 4 }}>
                          <TextField
                            label={t("breeding.birthNotes")}
                            size="small"
                            fullWidth
                            value={birthNotes}
                            onChange={(e) => setBirthNotes(e.target.value)}
                          />
                        </Grid>
                        {firstLitter.field && (
                          <Grid size={{ xs: 12 }}>{firstLitter.field}</Grid>
                        )}
                      </Grid>
                      <Box
                        sx={{
                          display: "flex",
                          gap: 1,
                          justifyContent: "flex-end",
                          mt: 1,
                        }}
                      >
                        <Button
                          size="small"
                          onClick={resetBirthForm}
                          disabled={isSubmittingBirth}
                          sx={{ minHeight: 44 }}
                        >
                          {t("common.cancel")}
                        </Button>
                        <Button
                          size="small"
                          variant="contained"
                          sx={{ minHeight: 44 }}
                          disabled={
                            !birthDate ||
                            !litterSize ||
                            parseInt(litterSize) <= 0 ||
                            firstLitter.waiting ||
                            isSubmittingBirth
                          }
                          onClick={() => handleBirthSubmit(b.id)}
                        >
                          {isSubmittingBirth ? (
                            <CircularProgress size={16} color="inherit" />
                          ) : (
                            t("common.save")
                          )}
                        </Button>
                      </Box>
                    </Box>
                  </LocalizationProvider>
                ) : (
                  <button
                    type="button"
                    className="sb-btn sb-btn-sm"
                    onClick={() => {
                      setBirthFormId(b.id);
                      setExpandedId(b.id);
                    }}
                  >
                    {t("breeding.registerBirthAction")}
                  </button>
                )}
              </Box>
            )}

            {/* Register rabbit button — same 42-day gate as the roster */}
            {canEdit &&
              !isMatingOnly &&
              herdId &&
              (() => {
                const birthMs = b.birth_date
                  ? new Date(b.birth_date).getTime()
                  : NaN;
                const ageDays = Number.isNaN(birthMs)
                  ? null
                  : Math.floor((nowMs - birthMs) / 86400000);
                const tooYoung = ageDays != null && ageDays < 42;
                const reasonId = b.registration_closed
                  ? `register-closed-${b.id}`
                  : undefined;
                return (
                  <Box sx={{ mt: 1 }} onClick={(e) => e.stopPropagation()}>
                    <Tooltip
                      title={
                        tooYoung
                          ? t("litterRoster.registerDisabledAge", {
                              days: 42 - (ageDays ?? 0),
                            })
                          : ""
                      }
                      arrow
                      disableHoverListener={!tooYoung}
                    >
                      <span>
                        <button
                          type="button"
                          className="sb-btn sb-btn-secondary sb-btn-sm"
                          disabled={tooYoung || !!b.registration_closed}
                          aria-describedby={reasonId}
                          onClick={() => handleRegisterClick(b)}
                        >
                          {t("addRabbit.title")}
                        </button>
                      </span>
                    </Tooltip>
                    {b.registration_closed && (
                      <p id={reasonId} className="sb-meta">
                        {t(
                          b.registration_closed === "ceiling"
                            ? "addRabbit.errorMaxReached"
                            : `breeding.registrationClosed.${b.registration_closed}`,
                        )}
                      </p>
                    )}
                  </Box>
                );
              })()}

            {/* Action buttons: Edit + Delete */}
            {editId !== b.id && (onUpdate || (onDelete && canDelete)) && (
              <div className={styles["mb-breeding-actions"]}>
                {onUpdate && (
                  <button
                    type="button"
                    className="sb-btn sb-btn-ghost sb-btn-sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      startEdit(b);
                    }}
                  >
                    {t("breeding.edit")}
                  </button>
                )}
                {onDelete && canDelete && (
                  <Tooltip title={t("breeding.deleteTooltip")} arrow>
                    <button
                      type="button"
                      className="sb-btn sb-btn-ghost sb-btn-sm"
                      style={{ color: "var(--sb-danger)" }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isMatingOnly) {
                          handleDelete(b, { onlyOpen: true });
                        } else {
                          setKeepMating(true);
                          setDeleteTarget(b);
                        }
                      }}
                      disabled={isDeleting}
                    >
                      {isDeleting ? (
                        <CircularProgress size={16} color="inherit" />
                      ) : (
                        t("common.delete")
                      )}
                    </button>
                  </Tooltip>
                )}
              </div>
            )}

            {/* Show why delete is disabled */}
            {onDelete && !canDelete && (
              <Box
                sx={{
                  mt: 1,
                  pt: 1,
                  borderTop: 1,
                  borderColor: "divider",
                }}
              >
                <Typography
                  variant="caption"
                  sx={{
                    color: "text.disabled",
                  }}
                >
                  {t("breeding.cannotDelete", {
                    count: offspring.length,
                  })}
                </Typography>
              </Box>
            )}
          </div>
        )}
      </article>
    );
  };

  return (
    <Box>
      {registerError && (
        <Alert
          ref={registerErrorRef}
          severity="error"
          sx={{ mb: 2 }}
          action={
            retryDelete && (
              <Button color="inherit" size="small" onClick={retryDelete}>
                {t("common.retry")}
              </Button>
            )
          }
        >
          {registerError}
        </Alert>
      )}
      {renumbered && back && renumber.phase === "closed" && (
        <Alert severity="success" sx={{ mb: 2 }}>
          Numren är ändrade. <RenumberBackLink back={back} />
        </Alert>
      )}
      {/* In-page guide: how the litter flow works (dismissible, Story 9.2 pattern) */}
      {!guideDismissed && (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={dismissGuide}>
              {t("litterGuide.dismiss")}
            </Button>
          }
        >
          <Typography variant="subtitle2" sx={{ mb: 0.75 }}>
            {t("litterGuide.title")}
          </Typography>
          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              gap: 0.75,
            }}
          >
            {([1, 2, 3] as const).map((n) => (
              <Box
                key={n}
                sx={{
                  display: "flex",
                  gap: 1,
                  alignItems: "flex-start",
                }}
              >
                <Box
                  sx={{
                    width: 20,
                    height: 20,
                    borderRadius: "50%",
                    bgcolor: "info.main",
                    color: "info.contrastText",
                    fontSize: 12,
                    fontWeight: 700,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    mt: 0.25,
                  }}
                >
                  {n}
                </Box>
                <Typography variant="body2">
                  {t(`litterGuide.step${n}`)}
                </Typography>
              </Box>
            ))}
          </Box>
        </Alert>
      )}

      {matings.length > 0 && (
        <section className={styles["mb-year-group"]}>
          <div className={styles["mb-year-head"]}>
            <span
              className={`${styles["mb-year"]} ${styles["mb-year-sm"]}`}
              data-testid="year-heading"
            >
              Pågående parningar
            </span>
            <hr className="sb-rule" style={{ flex: 1, margin: 0 }} />
            <span className="sb-meta">{matings.length} väntar på kull</span>
          </div>
          <p className="sb-meta" style={{ margin: "0 0 10px" }}>
            Blir kullar först när födsel registrerats.
          </p>
          <div className={styles["mb-stack"]} style={{ gap: 10 }}>
            {matings.map(renderBreedingCard)}
          </div>
        </section>
      )}

      {litterYears.map(([year, items]) => (
        <section key={year} className={styles["mb-year-group"]}>
          <div className={styles["mb-year-head"]}>
            <span className={styles["mb-year"]} data-testid="year-heading">
              {year}
            </span>
            <hr className="sb-rule" style={{ flex: 1, margin: 0 }} />
            <span className="sb-meta">
              {items.length} {items.length === 1 ? "kull" : "kullar"}
            </span>
            {canRenumber && herdId && (
              <button
                type="button"
                className="sb-btn sb-btn-ghost sb-btn-sm"
                aria-label={t("addRabbit.conflict.flow.titleYear", { year })}
                disabled={checkingYear === Number(year)}
                aria-busy={checkingYear === Number(year)}
                onClick={() => askYear(Number(year), "year")}
              >
                {t("addRabbit.conflict.flow.renumberYear")}
              </button>
            )}
          </div>
          <div className={styles["mb-stack"]} style={{ gap: 10 }}>
            {items.map(renderBreedingCard)}
          </div>
        </section>
      ))}

      {deleteTarget?.birth_date && (
        <BackDialog
          open
          onClose={() => setDeleteTarget(null)}
          aria-describedby="delete-litter-question"
        >
          <DialogTitle>{t("breeding.deleteLitterTitle")}</DialogTitle>
          <DialogContent>
            <DialogContentText id="delete-litter-question">
              {t("breeding.deleteLitterQuestion", {
                mother:
                  deleteTarget.mother_name ||
                  deleteTarget.mother ||
                  t("pedigree.unknown"),
                father:
                  deleteTarget.father_name ||
                  deleteTarget.father ||
                  t("pedigree.unknown"),
                date: longDate(deleteTarget.birth_date),
                count: roster,
              })}
            </DialogContentText>
            {deleteTarget.breed_date && (
              <>
                <Typography id="delete-litter-mating" sx={{ mt: 2 }}>
                  {t("breeding.deleteLitterMating", {
                    date: longDate(deleteTarget.breed_date),
                  })}
                </Typography>
                <RadioGroup
                  aria-labelledby="delete-litter-mating"
                  value={mating}
                  onChange={(_, value) => setKeepMating(value === "keep")}
                >
                  <FormControlLabel
                    value="keep"
                    control={<Radio />}
                    label={t("breeding.deleteLitterKeepMating")}
                  />
                  <FormControlLabel
                    value="delete"
                    control={<Radio />}
                    label={t("breeding.deleteLitterDeleteMating")}
                  />
                </RadioGroup>
              </>
            )}
          </DialogContent>
          <DialogActions>
            <button
              type="button"
              className="sb-btn sb-btn-ghost"
              onClick={() => setDeleteTarget(null)}
            >
              {t("common.cancel")}
            </button>
            <Button
              variant="contained"
              color="error"
              onClick={() => {
                setDeleteTarget(null);
                handleDelete(deleteTarget, {
                  roster,
                  mating: deleteTarget.breed_date ? mating : undefined,
                  born: deleteTarget.birth_date,
                });
              }}
            >
              {t("breeding.deleteLitterConfirm")}
            </Button>
          </DialogActions>
        </BackDialog>
      )}

      {/* Registration dialog */}
      {registerTarget != null && herdId && (
        <RegisterRabbitDialog
          key={registerTarget.bunny?.id ?? "litter"}
          breeding={
            breedings.find((b) => b.id === registerTarget.breedingId) || {
              id: registerTarget.breedingId,
            }
          }
          bunny={registerTarget.bunny}
          position={registerTarget.position}
          herdId={herdId}
          open
          onClose={() => setRegisterTarget(null)}
          onRegisterAnother={
            registerTarget.bunny && registerTarget.hasNext
              ? () => openRegister(registerTarget.breedingId)
              : undefined
          }
        />
      )}

      {/* Conflict resolution dialog */}
      {renumber.phase !== "closed" && (
        <LitterNumberConflictDialog
          conflicts={renumber.data.conflicts}
          mode={renumber.data.mode}
          year={renumber.data.year}
          herd={herdId}
          deletedNumber={renumber.data.deletedNumber}
          mayRenumber={renumber.data.mayRenumber}
          renumberInfo={renumber.data.renumberInfo}
          open
          onConfirm={handleRenumberConfirm}
          onClose={() =>
            renumber.phase === "done"
              ? closeRenumber(renumber.data)
              : setRenumber({ phase: "closed" })
          }
          backLink={<RenumberBackLink back={back} />}
          {...renumberView(renumber)}
        />
      )}
    </Box>
  );
}
