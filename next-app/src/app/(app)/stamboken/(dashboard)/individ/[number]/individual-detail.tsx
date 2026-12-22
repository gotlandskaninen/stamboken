"use client";

import React, { useEffect, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import {
  Grid,
  Typography,
  Divider,
  Box,
  Button,
  IconButton,
  Menu,
  MenuItem,
  ListItemIcon,
  ListItemText,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
} from "@mui/material";
import NextLink from "next/link";
import {
  Edit as EditIcon,
  EditOff as EditOffIcon,
  EditNote as CorrectIcon,
  MoreVert as MoreIcon,
  LocalShipping as SellIcon,
  EventNote as ReportIcon,
  HeartBroken as DeathIcon,
  Undo as UndoIcon,
  FavoriteBorder as TestMateIcon,
  Print as PrintIcon,
} from "@mui/icons-material";
import type { Individual, PedigreeNode } from "@/redux/api/apiSlice";
import { useUser } from "@/lib/user-context";
import { useMode } from "@/lib/mode-context";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useNotifications } from "@/contexts/NotificationContext";
import { Masthead } from "@/components/shell/Masthead";
import { IndividualCard } from "@/components/herd/IndividualCard";
import { PhotoUpload } from "@/components/individual/PhotoUpload";
import { IdentitySection } from "@/components/individual/IdentitySection";
import { PedigreeSection } from "@/components/individual/PedigreeSection";
import { HealthSection } from "@/components/individual/HealthSection";
import {
  OffspringSection,
  type OffspringData,
} from "@/components/individual/OffspringSection";
import {
  RegisterRabbitDialog,
  type RegistrationCorrection,
  openRegistrationCorrection,
} from "@/components/herd/RegisterRabbitDialog";
import {
  HEADING_ID,
  HerdHistorySection,
} from "@/components/individual/HerdHistorySection";
import {
  RegistrationBox,
  type RegistrationStatus,
} from "@/components/individual/RegistrationBox";
import { CorrectNumberDialog } from "@/components/individual/CorrectNumberDialog";
import { NotesSection } from "@/components/individual/NotesSection";
import { PaperCertificate } from "@/components/individual/PaperCertificate";
import { PaperCertificatePhoto } from "@/components/individual/PaperCertificatePhoto";
import { DigitalCertificate } from "@/components/individual/DigitalCertificate";
import { EditSaveBar } from "@/components/individual/EditSaveBar";
import { ReportDeathDialog } from "@/components/individual/ReportDeathDialog";
import { SexRequestPanel } from "@/components/individual/SexRequestPanel";
import { SellRabbitDialog } from "@/components/individual/SellRabbitDialog";
import { SalesCertificateDialog } from "@/components/individual/SalesCertificateDialog";
import {
  readsMatrikel,
  type SaleBuyer,
} from "@/components/individual/BuyerFields";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import {
  clearFormData,
  loadFormData,
  readRawFormData,
  saveFormData,
} from "@/utils/editFormStorage";
import { serializeProvparningParams } from "@/lib/provparning";
import {
  VoidHerdTrackingDialog,
  type VoidMode,
} from "@/components/individual/VoidHerdTrackingDialog";
import {
  HerdTrackingCorrectionDialog,
  type CorrectionPayload,
} from "@/components/individual/HerdTrackingCorrectionDialog";
import {
  latestUndoableSale,
  reportHref,
  undoTargetOperationId,
  type HerdTrackingRow,
} from "@/lib/herdTracking";
import {
  updateIndividual,
  getGenebankHerds,
  voidHerdTracking,
  correctHerdTracking,
  undoHerdTrackingOperation,
  requestSexChange,
} from "./actions";
import { useTranslation } from "react-i18next";

export function CardActions({
  canEdit,
  isEditing,
  isSaving = false,
  onToggleEdit,
  isAlive,
  onReportDeath,
  onUndoDeath,
  canSell,
  onSell,
  onPrintCertificate,
  testMateHref,
  onUndoSale,
  onUndoRegistration,
  onCorrectRegistration,
  onCorrectNumber,
  deathReportHref,
}: {
  canEdit: boolean;
  isEditing: boolean;
  isSaving?: boolean;
  onToggleEdit: () => void;
  isAlive: boolean;
  onReportDeath: () => void;
  onUndoDeath: () => void;
  canSell: boolean;
  onSell: () => void;
  /** The pre-filled sales certificate (#340); null where there is no seller to print (GX1/MX1). */
  onPrintCertificate?: (() => void) | null;
  testMateHref: string | null;
  onUndoSale: (() => void) | null;
  onUndoRegistration?: () => void;
  onCorrectRegistration?: () => void;
  /** Genebank manager or admin (#484): "Rätta nummer, kull eller föräldrar" */
  onCorrectNumber?: () => void;
  /** The report that wrote the death: changed there, not undone here. */
  deathReportHref?: string | null;
}) {
  const [menuAnchor, setMenuAnchor] = React.useState<null | HTMLElement>(null);
  const { t } = useTranslation();

  const registrationItems = (
    [
      [
        "individual.registration.undoRegistration",
        onUndoRegistration,
        UndoIcon,
      ],
      [
        "individual.registration.correctRegistration",
        onCorrectRegistration,
        CorrectIcon,
      ],
      ["individual.correction.menu", onCorrectNumber, CorrectIcon],
    ] as const
  ).map(
    ([label, action, Icon]) =>
      action && (
        <MenuItem
          key={label}
          onClick={() => {
            setMenuAnchor(null);
            action();
          }}
        >
          <ListItemIcon>
            <Icon fontSize="small" />
          </ListItemIcon>
          <ListItemText>{t(label)}</ListItemText>
        </MenuItem>
      ),
  );

  // Test mating is read-only: available to every viewer, not just editors.
  const testMateItem = testMateHref ? (
    <MenuItem
      component={NextLink}
      href={testMateHref}
      onClick={() => setMenuAnchor(null)}
    >
      <ListItemIcon>
        <TestMateIcon fontSize="small" />
      </ListItemIcon>
      <ListItemText>{t("individual.edit.testMate")}</ListItemText>
    </MenuItem>
  ) : null;

  // The seller keeps this after the sale even though they can no longer edit (Review Focus 1).
  const undoSaleItem = onUndoSale ? (
    <MenuItem
      onClick={() => {
        setMenuAnchor(null);
        onUndoSale();
      }}
    >
      <ListItemIcon>
        <UndoIcon fontSize="small" />
      </ListItemIcon>
      <ListItemText>{t("individual.history.undoSale")}</ListItemText>
    </MenuItem>
  ) : null;

  if (!canEdit) {
    return (
      <>
        <IconButton
          size="small"
          onClick={(e) => setMenuAnchor(e.currentTarget)}
          aria-label={t("individual.edit.moreActions")}
        >
          <MoreIcon />
        </IconButton>
        <Menu
          anchorEl={menuAnchor}
          open={Boolean(menuAnchor)}
          onClose={() => setMenuAnchor(null)}
        >
          {testMateItem}
          {undoSaleItem}
          {registrationItems}
        </Menu>
      </>
    );
  }

  return (
    <>
      <Button
        variant={isEditing ? "contained" : "outlined"}
        size="small"
        startIcon={isEditing ? <EditOffIcon /> : <EditIcon />}
        onClick={onToggleEdit}
        // Only while editing: the save that closes the form moves the focus here.
        disabled={isEditing && isSaving}
        aria-pressed={isEditing}
        data-edit-toggle
      >
        {isEditing
          ? t("individual.edit.exitButton")
          : t("individual.edit.editButton")}
      </Button>
      <IconButton
        size="small"
        onClick={(e) => setMenuAnchor(e.currentTarget)}
        aria-label={t("individual.edit.moreActions")}
      >
        <MoreIcon />
      </IconButton>
      <Menu
        anchorEl={menuAnchor}
        open={Boolean(menuAnchor)}
        onClose={() => setMenuAnchor(null)}
      >
        {!isEditing && (
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              onToggleEdit();
            }}
          >
            <ListItemIcon>
              <EditIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("individual.edit.editButton")}</ListItemText>
          </MenuItem>
        )}
        {testMateItem}
        {undoSaleItem}
        {registrationItems}
        {isAlive ? (
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              onReportDeath();
            }}
          >
            <ListItemIcon>
              <DeathIcon fontSize="small" color="error" />
            </ListItemIcon>
            <ListItemText sx={{ color: "error.main" }}>
              {t("individual.death.reportAction")}
            </ListItemText>
          </MenuItem>
        ) : deathReportHref ? (
          <MenuItem
            component={NextLink}
            href={deathReportHref}
            onClick={() => setMenuAnchor(null)}
          >
            <ListItemIcon>
              <ReportIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>Ändra i årsrapporten</ListItemText>
          </MenuItem>
        ) : (
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              onUndoDeath();
            }}
          >
            <ListItemIcon>
              <UndoIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("individual.death.undoAction")}</ListItemText>
          </MenuItem>
        )}
        <MenuItem
          disabled={!canSell}
          onClick={() => {
            setMenuAnchor(null);
            onSell();
          }}
        >
          <ListItemIcon>
            <SellIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>{t("individual.edit.sellIndividual")}</ListItemText>
        </MenuItem>
        {onPrintCertificate && (
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              onPrintCertificate();
            }}
          >
            <ListItemIcon>
              <PrintIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t("individual.bevis.print")}</ListItemText>
          </MenuItem>
        )}
        <MenuItem disabled>
          <ListItemIcon>
            <ReportIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>{t("individual.edit.annualReport")}</ListItemText>
          <Typography variant="caption" color="text.disabled" sx={{ ml: 1 }}>
            {t("individual.edit.comingSoon")}
          </Typography>
        </MenuItem>
      </Menu>
    </>
  );
}

import type {
  AuditLogEntry,
  AuditLogResponse,
  WithoutPhotoNote,
} from "./audit-types";
import type { HerdTrackingHistory } from "@/lib/herdTracking";
import AuditTimeline from "@/components/audit/AuditTimeline";

interface Props {
  individual: Individual;
  pedigree?: PedigreeNode | null;
  history: HerdTrackingHistory | null;
  registration?: RegistrationStatus | null;
  auditEntries?: AuditLogEntry[];
  auditRefs?: AuditLogResponse["refs"];
  withoutPhoto?: WithoutPhotoNote | null;
  hasPaperCertificate?: boolean;
  geneticsSlot?: React.ReactNode;
  offspring?: OffspringData | null;
  /** The old number the page was opened with, while it still leads to this rabbit (#484) */
  renamedFrom?: string | null;
}

/** An emptied field equals a missing one. */
function isUnchanged(rabbit: Individual, key: string, value: unknown): boolean {
  const original = (rabbit as unknown as Record<string, unknown>)[key];
  return (value ?? "") === (original ?? "");
}

/** Scrolls to Namn when it is out of view and focuses it; on a touch screen the card, unless the user came to type. */
function goToName(typing: boolean) {
  const card = document.getElementById("identity");
  const name = document.getElementById("identity-name");
  if (!card || !name) return;
  const matches = (query: string) => !!window.matchMedia?.(query).matches;
  const touch = matches("(pointer: coarse)");
  const { top, bottom } = name.getBoundingClientRect();
  // The keyboard covers the lower part of a touch screen, so typing starts at the top.
  if ((typing && touch) || top < 72 || bottom > window.innerHeight - 80) {
    card.scrollIntoView?.({
      block: "start",
      // At once for typing: the first key stops a smooth scroll halfway.
      behavior:
        typing || matches("(prefers-reduced-motion: reduce)")
          ? "auto"
          : "smooth",
    });
  }
  // A focused text field opens the keyboard on a touch screen.
  (touch && !typing ? card : name).focus({ preventScroll: true });
}

export function IndividualDetail({
  individual,
  pedigree,
  history,
  registration,
  auditEntries = [],
  auditRefs,
  withoutPhoto = null,
  hasPaperCertificate = false,
  geneticsSlot,
  offspring,
  renamedFrom = null,
}: Props) {
  const searchParams = useSearchParams();
  const user = useUser();
  const { showSnackbar } = useSnackbar();
  const { addNotification } = useNotifications();
  const { t } = useTranslation();
  const [isPending, startTransition] = useTransition();
  // Its own, so the save bar says "Sparar..." only while it saves.
  const [isSaving, startSaving] = useTransition();
  const mode = useMode();
  // Demo and production share the browser's storage, and the rabbit's number and id: a draft stays in its own.
  // A draft from before drafts carried the environment is not restored in either.
  const draftKey = `${mode}-${individual.number || ""}`;
  const undoableSale = latestUndoableSale(history);
  const [undoOpen, setUndoOpen] = React.useState(false);
  const mayUndo = registration?.blocked === null && registration.can_undo;
  const [correctNumberOpen, setCorrectNumberOpen] = React.useState(false);
  const mayCorrectNumber =
    !!user.is_admin || !!user.is_manager?.includes(individual.genebank_id);
  const mayCorrect =
    registration?.blocked === null &&
    registration.can_correct &&
    registration.values;
  const [registrationCorrection, setRegistrationCorrection] =
    React.useState<RegistrationCorrection | null>(null);
  const openRegistration = () => {
    const values = registration?.values;
    const id = individual.id;
    if (!values || id == null) return;
    startTransition(async () => {
      try {
        setRegistrationCorrection(
          await openRegistrationCorrection(
            id,
            values,
            registration.needs_reason,
            mode,
          ),
        );
      } catch {
        showSnackbar(t("individual.registration.loadFailed"), "error");
      }
    });
  };
  const [justSold, setJustSold] = React.useState(false);
  // A new name on a rabbit with a digital certificate, which keeps the name it was issued with (#368).
  const [renamed, setRenamed] = React.useState(false);
  // A request to change the sex of a rabbit with a certificate went to the genebank manager (#368).
  const [sexSent, setSexSent] = React.useState(false);
  // A new sex saved on a rabbit with a certificate: the paper one is corrected by hand, a digital one updated (#368).
  const [resexed, setResexed] = React.useState<"paper" | "old" | "kept" | null>(
    null,
  );
  const [voidTarget, setVoidTarget] = React.useState<{
    row: HerdTrackingRow;
    mode: VoidMode;
  } | null>(null);
  const [voidError, setVoidError] = React.useState<string | null>(null);

  const [correctionOpen, setCorrectionOpen] = React.useState(false);
  const [correctionError, setCorrectionError] = React.useState<string | null>(
    null,
  );
  const [correctionConflict, setCorrectionConflict] = React.useState<
    number[] | undefined
  >(undefined);

  const openVoid = (row: HerdTrackingRow, mode: VoidMode) => {
    setVoidError(null);
    setVoidTarget({ row, mode });
  };

  const handleVoidConfirm = (reason: string, operationId: string) => {
    if (!voidTarget) return;
    const { row, mode: voidMode } = voidTarget; // `mode` stays the page's environment
    startTransition(async () => {
      const result =
        voidMode === "undoOperation"
          ? await undoHerdTrackingOperation(
              individual.number || "",
              undoTargetOperationId(row),
              reason,
              operationId,
              mode,
            )
          : await voidHerdTracking(
              individual.number || "",
              row.id,
              reason,
              operationId,
              mode,
            );
      if (result.success) {
        setVoidTarget(null);
        setJustSold(false);
        const msg =
          voidMode === "undoOperation"
            ? "Åtgärden är ångrad."
            : t(
                voidMode === "undoSale"
                  ? "individual.history.undone"
                  : "individual.history.voided",
              );
        showSnackbar(msg, "success");
        addNotification({ title: msg, message: row.date, type: "success" });
      } else {
        const msg =
          result.error === "unexpected_error"
            ? t("individual.history.voidError")
            : result.error;
        setVoidError(msg); // inline: the snackbar sits behind the modal
        addNotification({
          title: t("individual.history.voidError"),
          message: msg,
          type: "error",
        });
      }
    });
  };

  const handleCorrection = (payload: CorrectionPayload) => {
    setCorrectionError(null); // a repeated error re-scrolls and re-focuses the alert
    startTransition(async () => {
      const result = await correctHerdTracking(
        individual.number || "",
        payload,
        mode,
      );
      if (result.success) {
        setCorrectionOpen(false);
        setJustSold(false);
        const msg = "Historiken är rättad.";
        showSnackbar(msg, "success");
        addNotification({
          title: msg,
          message: individual.number || "",
          type: "success",
        });
      } else {
        const msg =
          result.error === "unexpected_error"
            ? t("individual.history.voidError")
            : result.error;
        setCorrectionError(msg); // inline: the snackbar sits behind the modal
        setCorrectionConflict(result.rows);
        addNotification({
          title: t("individual.history.voidError"),
          message: msg,
          type: "error",
        });
      }
    });
  };

  const herdId =
    typeof individual.herd === "object"
      ? individual.herd.herd
      : (individual.herd as string);

  // The links go to the rabbit's herd (#594). GX1/MX1 hold every rabbit sold
  // out of the genebank: only its manager and admin open them, others get
  // the herd Min besättning opens by default.
  const isOwnHerd = !!user.is_owner?.includes(herdId);
  const isOtherHerd =
    !isOwnHerd &&
    !!herdId &&
    (!isOutsideGenebankHerd(herdId) ||
      !!user.is_admin ||
      !!user.is_manager?.includes(individual.genebank_id));
  const linkHerd = isOwnHerd || isOtherHerd ? herdId : user.is_owner?.[0];

  // "Provpara" prefills the test-mating page with this animal on its side.
  const testMateHref =
    individual.number &&
    (individual.sex === "female" || individual.sex === "male")
      ? `/stamboken/provparning?${serializeProvparningParams({
          genebank: individual.genebank_id,
          hona: individual.sex === "female" ? individual.number : null,
          hane: individual.sex === "male" ? [individual.number] : [],
        })}`
      : null;

  // #507: the buyer may be a member without a herd in the rabbit's genebank.
  const memberLookup = {
    genebankId: individual.genebank_id,
    reader: readsMatrikel(user),
  };

  // Permission: current herd owner, genebank manager, or admin
  const canEdit =
    user.is_admin ||
    user.is_manager?.includes(individual.genebank_id) ||
    user.is_owner?.includes(herdId);

  const [isEditing, setIsEditing] = React.useState(
    searchParams.get("edit") === "true",
  );
  const [formData, setFormData] = React.useState<Partial<Individual>>({});
  const [discardDialogOpen, setDiscardDialogOpen] = React.useState(false);
  const [deathDialogOpen, setDeathDialogOpen] = React.useState(false);
  const [deathError, setDeathError] = React.useState<string | null>(null);
  // ?salj=1&till=<herd>&datum=<date>&miljo=<env>: the queue's purchase notice opens the sale, filled in
  // (Registrera försäljningen), only in the environment the notice was shown in.
  const saleLink =
    searchParams.get("salj") === "1" && searchParams.get("miljo") === mode;
  const [sellDialogOpen, setSellDialogOpen] = React.useState(saleLink);
  const [sellError, setSellError] = React.useState<string | null>(null);
  const [certificateOpen, setCertificateOpen] = React.useState(false);
  // The notice's link opens the sale once: a remount after an environment switch must not open it again, filled in.
  const closeSale = () => {
    setSellDialogOpen(false);
    // The address as it is now: a sale that returns after the user left must not clear the next page's.
    const params = new URLSearchParams(window.location.search);
    if (!params.has("salj")) return;
    for (const key of ["salj", "till", "datum", "miljo"]) params.delete(key);
    window.history.replaceState(
      null,
      "",
      params.toString() ? `?${params}` : window.location.pathname,
    );
  };

  const displayName = individual.name || individual.number || "";
  const herdName =
    typeof individual.herd === "object" ? individual.herd.herd_name : null;
  // Sell/move needs the server's transfer permission. Outside the
  // genebank (GX1/MX1) only a genebank manager/admin can move a rabbit back.
  const canSell =
    individual.alive &&
    !!individual.can_transfer &&
    (!isOutsideGenebankHerd(herdId) ||
      !!user.is_admin ||
      !!user.is_manager?.includes(individual.genebank_id));
  // GX1/MX1 is no seller: the certificate names the herd that sells (#340).
  const canPrintCertificate = canSell && !isOutsideGenebankHerd(herdId);

  const loadHerds = React.useCallback(
    () => getGenebankHerds(individual.genebank_id),
    [individual.genebank_id],
  );

  // Restore form state from localStorage once per rabbit and environment, also when ?edit=true opened the form.
  // Not when the form closes: a draft stored by then is another tab's and must not reopen this one.
  const draftRestored = React.useRef<string | null>(null);
  useEffect(() => {
    const restoring = `${draftKey}/${individual.id}`;
    if (draftRestored.current === restoring) return;
    draftRestored.current = restoring;
    const { id: draftId, ...saved } = loadFormData(draftKey) ?? {};
    // A draft from a rabbit that had this number before a renumber is not this rabbit's; one without an id
    // (saved before drafts carried it) cannot tell, so it goes too.
    if (draftId !== individual.id) {
      clearFormData(draftKey);
      return;
    }
    if (Object.keys(saved).length > 0) {
      const differing = Object.entries(saved).filter(
        ([key, value]) => !isUnchanged(individual, key, value),
      );
      // A draft the server has caught up with must not reopen the form on every visit.
      if (differing.length === 0) clearFormData(draftKey);
      setFormData(Object.fromEntries(differing));
      setIsEditing(true);
    }
  }, [draftKey, individual]);

  // Every write names the rabbit by id too: the server refuses if its number has passed to another rabbit.
  const save = (data: Record<string, unknown>) =>
    updateIndividual(
      individual.number || "",
      { ...data, id: individual.id },
      mode,
    );

  // A field typed back leaves the form: its old value must not overwrite what the server has later.
  const handleFieldChange = (field: string, value: string | boolean | null) => {
    setFormData((prev) => {
      const next: Record<string, unknown> = { ...prev, [field]: value };
      if (isUnchanged(individual, field, value)) delete next[field];
      return next;
    });
  };

  // Kön on a certificate (#368): the breeder, the genebank manager and admin save it in the PATCH; a buyer
  // sends it as a request to the manager, so it stays out of the PATCH.
  const sexByRequest = !!individual.sex_by_request;
  const { sex: formSex, ...described } = formData;
  const toSave = sexByRequest ? described : formData;
  const requestedSex =
    sexByRequest &&
    !individual.sex_request &&
    (formSex === "female" || formSex === "male") &&
    formSex !== individual.sex
      ? formSex
      : null;

  // What is saved, and what makes the form dirty: the fields that differ.
  const changed = Object.fromEntries(
    Object.entries(toSave).filter(
      ([key, val]) => !isUnchanged(individual, key, val),
    ),
  ) as typeof toSave;
  const patchDirty = Object.keys(changed).length > 0;
  const isDirty = patchDirty || !!requestedSex;

  // Auto-save to localStorage when formData changes. ownDraft is what this tab wrote last.
  const ownDraft = React.useRef<string | null>(null);
  useEffect(() => {
    if (isDirty) {
      saveFormData(draftKey, { ...formData, id: individual.id });
      ownDraft.current = readRawFormData(draftKey);
    } else if (ownDraft.current) {
      // Typed back to the saved values: this tab's draft goes, another tab's stays.
      if (readRawFormData(draftKey) === ownDraft.current) {
        clearFormData(draftKey);
      }
      ownDraft.current = null;
    }
  }, [formData, isDirty, draftKey, individual.id]);

  // Opening scrolls to the fields, which sit below the photo on a phone; closing returns to Redigera.
  const wasEditing = React.useRef(false);
  const toType = React.useRef(false); // opened with "Ändra namn" (#672)
  useEffect(() => {
    if (isEditing === wasEditing.current) return;
    wasEditing.current = isEditing;
    if (!isEditing) {
      document.querySelector<HTMLElement>("[data-edit-toggle]")?.focus();
      return;
    }
    goToName(toType.current);
    toType.current = false;
  }, [isEditing]);

  const handleSave = () => {
    startSaving(async () => {
      const message = (error: string) =>
        error === "unexpected_error"
          ? t("individual.edit.unexpectedError")
          : error || t("individual.edit.saveError");
      const failure = (error: string) => showSnackbar(message(error), "error");
      if (patchDirty) {
        const result = await save({ ...changed, herd: individual.herd });
        if (!result.success) return failure(result.error);
        showSnackbar(
          t("individual.edit.saveSuccess", { number: individual.number }),
          "success",
        );
        // Read from the rabbit as saved, so a certificate issued while the form was open counts.
        const saved = result.individual as unknown as Individual | undefined;
        setRenamed(
          "name" in changed &&
            (changed.name ?? "") !== (individual.name ?? "") &&
            !!(saved?.digital_certificate || saved?.current_certificate),
        );
        const sexChanged =
          "sex" in changed && (changed.sex ?? "") !== (individual.sex ?? "");
        setResexed(
          !sexChanged
            ? null
            : saved?.digital_certificate
              ? (individual.can_issue_certificate ||
                  (individual.can_correct_certificate &&
                    saved.current_certificate)) &&
                mode !== "demo"
                ? "old" // the breeder updates it, or the manager corrects it (#375), on the certificate card
                : "kept"
              : saved?.current_certificate
                ? "kept" // its number was lost: no update for it
                : saved?.certificate
                  ? "paper"
                  : null,
        );
      }
      if (requestedSex) {
        const sent = await requestSexChange(
          individual.number || "",
          individual.id!,
          requestedSex,
          mode,
        );
        if (!sent.success) {
          if (!patchDirty) return failure(sent.error);
          // What the PATCH saved is done: say so, and keep only the sex in the form.
          setFormData({ sex: requestedSex });
          return showSnackbar(
            t("individual.edit.sexNotSent", { error: message(sent.error) }),
            "error",
          );
        }
        setSexSent(true);
      }
      clearFormData(draftKey);
      setFormData({});
      setIsEditing(false);
    });
  };

  const handleCancel = () => {
    clearFormData(draftKey);
    setFormData({});
    setIsEditing(false);
  };

  const handleToggleEdit = () => {
    if (isEditing) {
      if (isDirty) {
        setDiscardDialogOpen(true);
        return;
      }
      // Nothing to discard here: a stored draft is another tab's.
      setFormData({});
      setIsEditing(false);
    } else {
      setIsEditing(true);
    }
  };

  const handleRename = () => {
    if (isEditing) return goToName(true);
    toType.current = true;
    setIsEditing(true);
  };

  const handleConfirmDiscard = () => {
    setDiscardDialogOpen(false);
    handleCancel();
  };

  const handleReportDeath = (
    deathDate: string | null,
    deathNote: string | null,
    butchered: boolean,
  ) => {
    setDeathError(null);
    startTransition(async () => {
      const payload = {
        death_date: deathDate,
        death_note: deathNote,
        butchered,
        herd:
          typeof individual.herd === "object"
            ? individual.herd
            : individual.herd,
      };
      const result = await save(payload);
      if (result.success) {
        setDeathDialogOpen(false);
        const msg = t("individual.death.reported", { name: displayName });
        showSnackbar(msg, "success");
        addNotification({
          title: msg,
          message: deathNote || "",
          type: "success",
        });
      } else {
        const msg =
          !result.error || result.error === "unexpected_error"
            ? t("individual.death.error")
            : result.error;
        // Inline in the dialog, as the sale's: the global snackbar sits behind the modal.
        setDeathError(msg);
        addNotification({
          title: t("individual.death.error"),
          message: msg,
          type: "error",
        });
      }
    });
  };

  const handleSell = (herd: string, sellingDate: string, buyer?: SaleBuyer) => {
    setSellError(null);
    startTransition(async () => {
      const result = await save({
        herd,
        selling_date: sellingDate,
        ...(buyer ? { buyer } : {}),
      });
      if (result.success) {
        closeSale();
        setJustSold(true);
        const msg = t("individual.sell.moved", { name: displayName, herd });
        showSnackbar(msg, "success");
        addNotification({ title: msg, message: sellingDate, type: "success" });
      } else {
        const detail =
          result.error === "unexpected_error"
            ? t("individual.edit.unexpectedError")
            : result.error;
        const msg = detail || t("individual.sell.error");
        // Inline in the dialog: the global snackbar sits behind the modal.
        setSellError(msg);
        addNotification({
          title: t("individual.sell.error"),
          message: msg,
          type: "error",
        });
      }
    });
  };

  const handleUndoDeath = () => {
    startTransition(async () => {
      const payload = {
        death_date: null,
        death_note: null,
        butchered: false,
        herd:
          typeof individual.herd === "object"
            ? individual.herd
            : individual.herd,
      };
      const result = await save(payload);
      if (result.success) {
        const msg = t("individual.death.undone");
        showSnackbar(msg, "success");
        addNotification({
          title: msg,
          message: displayName,
          type: "success",
        });
      } else {
        const msg = result.error || t("individual.death.error");
        showSnackbar(msg, "error");
      }
    });
  };

  return (
    <Box sx={{ pb: isEditing ? 10 : 0 }}>
      <Masthead
        eyebrow={individual.number || "Individ"}
        title={displayName}
        meta={
          <>
            <NextLink
              className="sb-link sb-link-tap"
              href={
                linkHerd
                  ? `/stamboken/min-besattning?herd=${encodeURIComponent(linkHerd)}`
                  : "/stamboken/min-besattning"
              }
            >
              {isOtherHerd
                ? [t("individual.breadcrumb.herd", { herd: herdId }), herdName]
                    .filter(Boolean)
                    .join(" · ")
                : t("individual.breadcrumb.myHerd")}
            </NextLink>
            {" · "}
            <NextLink
              className="sb-link sb-link-tap"
              href={
                linkHerd
                  ? `/stamboken/min-besattning?herd=${encodeURIComponent(linkHerd)}&tab=individuals`
                  : "/stamboken/min-besattning?tab=individuals"
              }
            >
              {t("individual.breadcrumb.allRabbits")}
            </NextLink>
          </>
        }
      />

      <div className="sb-page">
        {renamedFrom && (
          <p role="status" style={{ margin: "0 0 var(--sb-s-4)" }}>
            {renamedFrom} är nu {individual.number}.
          </p>
        )}

        {justSold && undoableSale && (
          <div
            role="status"
            className="sb-card"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 12,
              alignItems: "center",
              padding: "var(--sb-s-4)",
              marginBottom: "var(--sb-s-4)",
            }}
          >
            <span>
              {t("individual.sell.moved", {
                name: displayName,
                herd: undoableSale.herd.label,
              })}
            </span>
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              style={{ minHeight: 44 }}
              onClick={() => openVoid(undoableSale, "undoSale")}
            >
              {t("individual.history.undoSale")}
            </button>
          </div>
        )}

        {sexSent && (
          <p role="status" style={{ margin: "0 0 var(--sb-s-4)" }}>
            {t("individual.edit.sexRequestSent")}
          </p>
        )}

        {individual.sex_editor && individual.sex_request && (
          <SexRequestPanel
            number={individual.number || ""}
            request={individual.sex_request}
          />
        )}

        {renamed && (
          <p role="status" style={{ margin: "0 0 var(--sb-s-4)" }}>
            {t("individual.edit.certificateKeepsName")}
          </p>
        )}

        {resexed && (
          <p role="status" style={{ margin: "0 0 var(--sb-s-4)" }}>
            {t(
              resexed === "paper"
                ? "individual.edit.correctPaperSex"
                : resexed === "old"
                  ? "individual.edit.certificateOldSex"
                  : "individual.edit.certificateKeepsSex",
            )}
          </p>
        )}

        <Grid container spacing={6}>
          {/* Sidebar / Header card */}
          <Grid size={{ xs: 12, lg: 4 }} data-tour="rabbit-card">
            <IndividualCard
              individual={individual}
              geneticsSlot={geneticsSlot}
              nameAction={
                canEdit ? (
                  <Button
                    variant="outlined"
                    size="small"
                    onClick={handleRename}
                    disabled={isSaving}
                  >
                    {t("individual.edit.renameButton")}
                  </Button>
                ) : undefined
              }
              onNameClick={
                canEdit && isEditing && !isSaving ? handleRename : undefined
              }
              certificateSlot={
                <>
                  <DigitalCertificate
                    individual={individual}
                    isEditing={isEditing}
                    onUpdated={() => {
                      setResexed(null);
                      setRenamed(false); // the new certificate has the new name too
                    }}
                  />
                  <PaperCertificatePhoto
                    key={individual.id} // a number passed to another rabbit leaves no photo or tick behind
                    individual={individual}
                    isEditing={isEditing}
                  />
                </>
              }
              actions={
                canEdit ||
                testMateHref ||
                undoableSale ||
                mayUndo ||
                mayCorrectNumber ||
                mayCorrect ? (
                  <CardActions
                    canEdit={!!canEdit}
                    isEditing={isEditing}
                    isSaving={isSaving}
                    onUndoRegistration={
                      mayUndo ? () => setUndoOpen(true) : undefined
                    }
                    onCorrectRegistration={
                      mayCorrect ? openRegistration : undefined
                    }
                    onCorrectNumber={
                      mayCorrectNumber
                        ? () => setCorrectNumberOpen(true)
                        : undefined
                    }
                    onToggleEdit={handleToggleEdit}
                    isAlive={individual.alive}
                    onReportDeath={() => {
                      setDeathError(null);
                      setDeathDialogOpen(true);
                    }}
                    onUndoDeath={handleUndoDeath}
                    canSell={canSell}
                    onSell={() => {
                      setSellError(null);
                      setSellDialogOpen(true);
                    }}
                    onPrintCertificate={
                      canPrintCertificate
                        ? () => setCertificateOpen(true)
                        : null
                    }
                    testMateHref={testMateHref}
                    deathReportHref={
                      history?.death_report && !history.viewer.can_manage
                        ? reportHref(history.death_report)
                        : null
                    }
                    onUndoSale={
                      undoableSale
                        ? () => openVoid(undoableSale, "undoSale")
                        : null
                    }
                  />
                ) : undefined
              }
              onPhotoUpload={
                canEdit && individual.id != null && individual.number ? (
                  <PhotoUpload
                    key={individual.id}
                    individualNumber={individual.number}
                    individualId={individual.id}
                  />
                ) : undefined
              }
            />
          </Grid>
          {/* Main content */}
          <Grid size={{ xs: 12, lg: 8 }}>
            {/* Inert while it saves: the save empties the form, so what is typed meanwhile would be lost. */}
            <Box
              inert={isSaving}
              sx={{
                display: "flex",
                flexDirection: "column",
                gap: 3,
              }}
            >
              <IdentitySection
                individual={individual}
                isEditing={isEditing}
                formData={formData}
                onFieldChange={handleFieldChange}
              />
              <PedigreeSection
                individual={individual}
                pedigree={pedigree ?? null}
              />
              {offspring !== undefined && <OffspringSection data={offspring} />}
              <HealthSection individual={individual} />
              <HerdHistorySection
                history={history}
                onVoid={(row) =>
                  openVoid(row, row.can_undo_sale ? "undoSale" : "void")
                }
                onUndoOperation={(row) => openVoid(row, "undoOperation")}
                onCorrect={() => {
                  setCorrectionError(null);
                  setCorrectionConflict(undefined);
                  setCorrectionOpen(true);
                }}
              />
              {registration && (
                <RegistrationBox
                  individual={individual}
                  status={registration}
                  undoOpen={undoOpen}
                  onUndoOpenChange={setUndoOpen}
                  onCorrect={
                    registration.values && !isPending && !isSaving
                      ? openRegistration
                      : undefined
                  }
                />
              )}
              {registrationCorrection && (
                <RegisterRabbitDialog
                  open
                  herdId={registrationCorrection.number.split("-")[0]}
                  correct={registrationCorrection}
                  onClose={() => setRegistrationCorrection(null)}
                />
              )}
              {individual.number && hasPaperCertificate && (
                <PaperCertificate number={individual.number} />
              )}
              <NotesSection
                individual={individual}
                isEditing={isEditing}
                formData={formData}
                onFieldChange={handleFieldChange}
              />
              {(user?.is_admin ||
                (user?.is_manager && user.is_manager.length > 0)) &&
                (auditEntries.length > 0 || withoutPhoto) && (
                  <>
                    <Divider sx={{ my: 4 }} />
                    <Typography variant="h6" gutterBottom>
                      Ändringshistorik
                    </Typography>
                    <AuditTimeline
                      tableName="individual"
                      recordId={individual.id!}
                      entries={auditEntries}
                      refs={auditRefs}
                      withoutPhoto={withoutPhoto}
                      revalidatePath={`/stamboken/individ/${individual.number}`}
                    />
                  </>
                )}
            </Box>
          </Grid>
        </Grid>
      </div>

      {isEditing && (
        <EditSaveBar
          isDirty={isDirty}
          isSaving={isSaving}
          onSave={handleSave}
          onCancel={handleToggleEdit}
        />
      )}

      <Dialog
        open={discardDialogOpen}
        onClose={() => setDiscardDialogOpen(false)}
        aria-labelledby="discard-dialog-title"
        aria-describedby="discard-dialog-description"
      >
        <DialogTitle id="discard-dialog-title">
          {t("individual.edit.discardTitle")}
        </DialogTitle>
        <DialogContent>
          <DialogContentText id="discard-dialog-description">
            {t("individual.edit.discardMessage")}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDiscardDialogOpen(false)}>
            {t("common.cancel")}
          </Button>
          <Button onClick={handleConfirmDiscard} color="error" autoFocus>
            {t("individual.edit.discardConfirm")}
          </Button>
        </DialogActions>
      </Dialog>

      <ReportDeathDialog
        open={deathDialogOpen}
        onClose={() => setDeathDialogOpen(false)}
        onConfirm={handleReportDeath}
        individualName={individual.name || ""}
        individualNumber={individual.number || ""}
        isSaving={isPending}
        error={deathError}
      />

      <VoidHerdTrackingDialog
        returnFocusId={HEADING_ID}
        open={voidTarget !== null}
        row={voidTarget?.row ?? null}
        mode={voidTarget?.mode ?? "void"}
        busy={isPending}
        error={voidError}
        onClose={() => setVoidTarget(null)}
        onConfirm={handleVoidConfirm}
      />

      {history?.viewer.can_manage && (
        <HerdTrackingCorrectionDialog
          open={correctionOpen}
          history={history}
          rabbitName={individual.name}
          loadHerds={loadHerds}
          busy={isPending}
          error={correctionError}
          conflictRowIds={correctionConflict}
          memberLookup={memberLookup}
          onClose={() => setCorrectionOpen(false)}
          onConfirm={handleCorrection}
        />
      )}

      <SellRabbitDialog
        open={sellDialogOpen && canSell}
        initial={{
          herd: saleLink ? searchParams.get("till") : null,
          date: saleLink ? searchParams.get("datum") : null,
        }}
        onClose={closeSale}
        onConfirm={handleSell}
        loadHerds={loadHerds}
        individualName={individual.name || ""}
        individualNumber={individual.number || ""}
        currentHerd={{ herd: herdId, herd_name: herdName }}
        birthDate={individual.birth_date}
        herdTracking={individual.herd_tracking}
        isRegistered={individual.is_registered}
        canResellOutside={
          !!user.is_admin || !!user.is_manager?.includes(individual.genebank_id)
        }
        isSaving={isPending}
        error={sellError}
        memberLookup={memberLookup}
        onPrintCertificate={
          canPrintCertificate ? () => setCertificateOpen(true) : undefined
        }
      />
      {/* Mounted only while open: it asks the server about the litter when it opens */}
      {correctNumberOpen && (
        <CorrectNumberDialog
          rabbit={{
            id: individual.id as number,
            number: individual.number || "",
            name: individual.name ?? null,
          }}
          genebankId={individual.genebank_id ?? null}
          onClose={() => setCorrectNumberOpen(false)}
        />
      )}
      {/* Mounted only while open: it loads the herd's rabbits, which the page has no other use for */}
      {certificateOpen && canPrintCertificate && (
        <SalesCertificateDialog
          open
          onClose={() => setCertificateOpen(false)}
          herd={herdId}
          individualNumber={individual.number || ""}
        />
      )}
    </Box>
  );
}
