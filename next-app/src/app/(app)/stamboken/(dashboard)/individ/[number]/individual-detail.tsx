"use client";

import React, { useEffect, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import {
  Box,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
} from "@mui/material";
import NextLink from "next/link";
import type { Individual, PedigreeNode } from "@/redux/api/apiSlice";
import { useUser } from "@/lib/user-context";
import { useMode } from "@/lib/mode-context";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useNotifications } from "@/contexts/NotificationContext";
import { Masthead } from "@/components/shell/Masthead";
import { AskHelpDialog } from "@/components/herd/AskHelpDialog";
import { TyckTillLink } from "@/components/tyck-till/TyckTillDialog.client";
import { BackStep } from "@/hooks/useBackStep";
import {
  CertificateNotice,
  certificateDuty,
  type CertificateDuty,
} from "@/components/individual/CertificateNotice";
import { LockedFacts } from "@/components/individual/LockedFacts";
import {
  RabbitFacts,
  type FormField,
} from "@/components/individual/RabbitFacts";
import type { RabbitAction } from "@/components/individual/MoreActions";
import { RabbitHeader } from "@/components/individual/RabbitHeader";
import { RabbitListing } from "@/components/marknad/RabbitListing.client";
import {
  mergeChanges,
  paperChanges,
  printedChanges,
  type PrintedChange,
} from "@/lib/printedChanges";
import {
  RabbitPhotos,
  apiBase,
  type RabbitPhotosHandle,
} from "@/components/individual/RabbitPhotos";
import { countPhotos } from "@/components/individual/photoText";
import { IdentitySection } from "@/components/individual/IdentitySection";
import { PedigreeSection } from "@/components/individual/PedigreeSection";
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
import {
  CorrectNumberDialog,
  type CorrectNumberHandle,
} from "@/components/individual/CorrectNumberDialog";
import { NotesSection } from "@/components/individual/NotesSection";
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
  askAboutRabbit,
} from "./actions";
import { useTranslation } from "react-i18next";
import styles from "@/components/individual/rabbit.module.css";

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

/** Only spaces is no name, and the ones around it are not part of it. */
const written = (key: string, value: unknown) =>
  key === "name" && typeof value === "string" ? value.trim() : value;

/** An emptied field equals a missing one. */
function isUnchanged(rabbit: Individual, key: string, value: unknown): boolean {
  const original = (rabbit as unknown as Record<string, unknown>)[key];
  return (written(key, value) ?? "") === (original ?? "");
}

const differing = <T extends object>(rabbit: Individual, data: T) =>
  Object.fromEntries(
    Object.entries(data).filter(([key, val]) => !isUnchanged(rabbit, key, val)),
  );

export function IndividualDetail({
  individual: read,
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
  // What a save changed, until the page has read the rabbit again: the old name must not come back for a moment.
  const [savedOver, setSavedOver] = React.useState<{
    read: Individual;
    values: Partial<Individual>;
  } | null>(null);
  const individual = React.useMemo(
    () => (savedOver?.read === read ? { ...read, ...savedOver.values } : read),
    [read, savedOver],
  );
  const [isPending, startTransition] = useTransition();
  // Its own, so the save bar says "Sparar..." only while it saves.
  const [isSaving, startSaving] = useTransition();
  const mode = useMode();
  const photos = React.useRef<RabbitPhotosHandle>(null);
  // The photo beside the name opens only once there is a photo to open
  const [photoRead, setPhotoRead] = React.useState(false);
  // Demo and production share the browser's storage and the rabbit's id: a draft stays in its own. By id, since
  // two siblings can swap numbers. A draft from before, by number, is not restored.
  const draftKey = `${mode}-${individual.id}`;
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
  // What the save changed on the rabbit's certificate, and whose move it is (#368, #676).
  const [printed, setPrinted] = React.useState<{
    duty: CertificateDuty;
    changes: PrintedChange[];
    certificate: string;
  } | null>(null);
  // A request to change the sex of a rabbit with a certificate went to the genebank manager (#368).
  const [sexSent, setSexSent] = React.useState(false);
  const [sexReason, setSexReason] = React.useState("");
  const [askOpen, setAskOpen] = React.useState(false);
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

  // The certificate's picture, only when this viewer may see it: the digital one as its PDF's link (never in the
  // test environment), the paper one when the API said it has a copy.
  const numberPath = encodeURIComponent(individual.number || "");
  const digitalCertificate =
    !!individual.number &&
    mode !== "demo" &&
    !!individual.can_view_certificate &&
    !!(individual.digital_certificate || individual.current_certificate);
  const paperCopy =
    individual.number && individual.can_view_certificate && hasPaperCertificate
      ? `${apiBase(mode)}/v2/individual/${numberPath}/paper-certificate`
      : undefined;
  // issued_at in the address: an updated certificate is another picture
  const issued = individual.current_certificate?.issued_at;
  const certificate = digitalCertificate
    ? {
        src: `/api/v2/certificates/${numberPath}/bild${issued ? `?v=${encodeURIComponent(issued)}` : ""}`,
        pdf: `/api/v2/certificates/${numberPath}`,
      }
    : paperCopy
      ? { src: paperCopy }
      : undefined;
  const openCertificate = React.useCallback(
    () => photos.current?.showCertificate(),
    [],
  );

  // For the sale dialog; certificates are no photos
  const photoCount = React.useCallback(
    async () =>
      (await countPhotos(individual.number || "", individual.id, mode)) ?? 0,
    [individual.number, individual.id, mode],
  );

  // Permission: current herd owner, genebank manager, or admin
  const canEdit =
    user.is_admin ||
    user.is_manager?.includes(individual.genebank_id) ||
    user.is_owner?.includes(herdId);

  const [editOpen, setIsEditing] = React.useState(
    searchParams.get("edit") === "true",
  );
  // ?edit=true and a stored draft open the form, but only for someone who may save it.
  const isEditing = editOpen && !!canEdit;
  // Set when a stored draft came back: the page says it is not saved (#676).
  const [restored, setRestored] = React.useState(false);
  const [formData, setFormData] = React.useState<Partial<Individual>>({});
  const [discardDialogOpen, setDiscardDialogOpen] = React.useState(false);
  const keepEditingRef = React.useRef<HTMLButtonElement>(null);
  const [deathDialogOpen, setDeathDialogOpen] = React.useState(
    searchParams.get("dod") === "1" && !!canEdit && !!individual.alive,
  );
  const [deathError, setDeathError] = React.useState<string | null>(null);
  // Links that open something on the page: ?salj=1&till=<herd>&datum=<date>&miljo=<env> the sale (the queue's
  // purchase notice fills it in, and only in the environment it was shown in; a public ad's link also has
  // &kanin=<id>, as the number can have passed to another rabbit), ?dod=1 Rapportera död on the rabbit's
  // card, ?edit=true the form. Read once and taken out of the address, so that neither a reload, a remount after an
  // environment switch nor Back opens it again. In a layout effect: before BackStep adds its entry on top.
  const [saleLink] = React.useState(() =>
    searchParams.get("salj") === "1" &&
    searchParams.get("miljo") === mode &&
    (searchParams.get("kanin") ?? String(individual.id)) ===
      String(individual.id)
      ? { herd: searchParams.get("till"), date: searchParams.get("datum") }
      : null,
  );
  React.useLayoutEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const links = ["salj", "till", "datum", "miljo", "kanin", "dod", "edit"];
    if (!links.some((key) => params.has(key))) return;
    for (const key of links) params.delete(key);
    window.history.replaceState(
      null,
      "",
      params.toString() ? `?${params}` : window.location.pathname,
    );
  }, []);
  const [sellDialogOpen, setSellDialogOpen] = React.useState(!!saleLink);
  const [sellError, setSellError] = React.useState<string | null>(null);
  const [certificateOpen, setCertificateOpen] = React.useState(false);
  const closeSale = () => setSellDialogOpen(false);
  const closeDeath = () => setDeathDialogOpen(false);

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
    if (draftRestored.current === draftKey) return;
    draftRestored.current = draftKey;
    const saved = loadFormData(draftKey) ?? {};
    if (Object.keys(saved).length > 0) {
      const differing = Object.entries(saved).filter(
        ([key, value]) =>
          !isUnchanged(individual, key, value) &&
          // A sex that already waits for a decision can be neither saved nor asked for again.
          !(
            key === "sex" &&
            individual.sex_by_request &&
            individual.sex_request
          ),
      );
      // A draft the server has caught up with must not reopen the form on every visit.
      if (differing.length === 0) clearFormData(draftKey);
      setFormData(Object.fromEntries(differing));
      setRestored(differing.length > 0);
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
      // As typed: "Stina " is on its way to a second word, and is trimmed when it is saved.
      const original = (individual as unknown as Record<string, unknown>)[
        field
      ];
      if ((value ?? "") === (original ?? "")) delete next[field];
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
    Object.entries(toSave)
      .filter(([key, val]) => !isUnchanged(individual, key, val))
      .map(([key, val]) => [key, written(key, val)]),
  ) as typeof toSave;
  const patchDirty = Object.keys(changed).length > 0;
  const isDirty = patchDirty || !!requestedSex;

  // Auto-save to localStorage when formData changes. ownDraft is what this tab wrote last.
  const ownDraft = React.useRef<string | null>(null);
  useEffect(() => {
    if (isDirty) {
      saveFormData(draftKey, differing(individual, formData));
      ownDraft.current = readRawFormData(draftKey);
    } else if (ownDraft.current) {
      // Typed back to the saved values: this tab's draft goes, another tab's stays.
      if (readRawFormData(draftKey) === ownDraft.current) {
        clearFormData(draftKey);
      }
      ownDraft.current = null;
    }
  }, [formData, isDirty, draftKey, individual]);

  // Opening scrolls to the fields, which sit below the photo on a phone; closing returns to the edit button.
  const wasEditing = React.useRef(false);
  const openAt = React.useRef<FormField>("name");
  useEffect(() => {
    if (isEditing === wasEditing.current) return;
    wasEditing.current = isEditing;
    if (!isEditing) {
      document.querySelector<HTMLElement>("[data-edit-toggle]")?.focus();
      return;
    }
    const card = document.getElementById("identity");
    const field = document.getElementById(`identity-${openAt.current}`);
    if (!card || !field) return;
    const matches = (query: string) => !!window.matchMedia?.(query).matches;
    const { top, bottom } = field.getBoundingClientRect();
    if (top < 72 || bottom > window.innerHeight - 80) {
      (openAt.current === "name" ? card : field).scrollIntoView?.({
        block: openAt.current === "name" ? "start" : "center",
        behavior: matches("(prefers-reduced-motion: reduce)")
          ? "auto"
          : "smooth",
      });
    }
    // A focused text field opens the keyboard on a touch screen.
    (matches("(pointer: coarse)") ? card : field).focus({
      preventScroll: true,
    });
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
        setSavedOver({
          read,
          values: {
            ...changed,
            ...("color" in changed && { color_id: saved?.color_id ?? null }),
          },
        });
        const duty = saved
          ? certificateDuty(saved, individual, mode === "demo")
          : null;
        const changes = printedChanges(
          individual,
          changed,
          !!saved?.digital_certificate,
        );
        // Until it is dismissed or the certificate is updated, an earlier save's changes are still to be written.
        // Not those a certificate issued since then already has.
        const certificate = JSON.stringify([
          saved?.certificate,
          saved?.digital_certificate,
          saved?.current_certificate?.issued_at,
        ]);
        const earlier =
          printed?.certificate === certificate ? printed.changes : [];
        const all = mergeChanges(earlier, changes, saved);
        setPrinted(
          duty && all.length ? { duty, changes: all, certificate } : null,
        );
      }
      if (requestedSex) {
        const sent = await requestSexChange(
          individual.number || "",
          individual.id!,
          requestedSex,
          mode,
          sexReason.trim(),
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
        setSexReason("");
      }
      clearFormData(draftKey);
      setFormData({});
      setRestored(false);
      setIsEditing(false);
    });
  };

  const handleCancel = () => {
    clearFormData(draftKey);
    setFormData({});
    setSexReason("");
    setRestored(false);
    setIsEditing(false);
  };

  const handleCancelClick = () => {
    if (isDirty) {
      setDiscardDialogOpen(true);
      return;
    }
    // Nothing to discard here: a stored draft is another tab's.
    setFormData({});
    setRestored(false);
    setIsEditing(false);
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
        closeDeath();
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
        const msg = t(
          isOutsideGenebankHerd(herd)
            ? "individual.sell.movedOutside"
            : "individual.sell.moved",
          { name: displayName, herd },
        );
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

  const openForm = (field: FormField = "name") => {
    openAt.current = field;
    setIsEditing(true);
  };

  // Back closes what is open, the topmost first, and the page is where it was (#676). A dialog that is saving stays.
  const closeColor = React.useRef<(() => void) | null>(null);
  const navigating = React.useRef(false);
  const correctNumber = React.useRef<CorrectNumberHandle>(null);
  const asking = React.useRef(false);
  // true: it stays open (it saves, or asks first)
  const closers: [boolean, () => boolean | void][] = [
    [
      askOpen,
      () => {
        if (asking.current) return true;
        setAskOpen(false);
      },
    ],
    [correctNumberOpen, () => correctNumber.current?.back()],
    [discardDialogOpen, () => setDiscardDialogOpen(false)],
    [certificateOpen && canPrintCertificate, () => setCertificateOpen(false)],
    [sellDialogOpen && canSell, closeSale],
    [deathDialogOpen && individual.alive, closeDeath],
    [voidTarget !== null, () => setVoidTarget(null)],
    [correctionOpen, () => setCorrectionOpen(false)],
    [undoOpen, () => setUndoOpen(false)],
  ];
  const openCount = closers.filter(([open]) => open).length;
  const onBack = () => {
    if (isPending || isSaving) return true;
    const top = closers.find(([open]) => open);
    if (top) {
      return !!top[1]() || openCount > 1 || isEditing;
    }
    if (closeColor.current) {
      closeColor.current();
      return true;
    }
    handleCancelClick();
    return isDirty; // the question is open, and so is the form
  };

  const back = (
    <NextLink
      className={`sb-link sb-link-tap ${styles.back}`}
      href={
        linkHerd
          ? `/stamboken/min-besattning?herd=${encodeURIComponent(linkHerd)}&tab=individuals`
          : "/stamboken/min-besattning?tab=individuals"
      }
    >
      <span aria-hidden="true">← </span>
      {isOtherHerd
        ? t("individual.view.backHerd", {
            herd: [herdId, herdName].filter(Boolean).join(" · "),
          })
        : t("individual.view.back")}
    </NextLink>
  );

  const reportOfDeath =
    history?.death_report && !history.viewer.can_manage
      ? reportHref(history.death_report)
      : null;
  const more: RabbitAction[] = [
    // Test mating is read-only: available to every viewer, not just editors.
    testMateHref && {
      label: t("individual.edit.testMate"),
      href: testMateHref,
    },
    canEdit &&
      canPrintCertificate && {
        label: t("individual.bevis.print"),
        onClick: () => setCertificateOpen(true),
      },
    // The seller keeps this after the sale even though they can no longer edit.
    undoableSale && {
      label: t("individual.history.undoSale"),
      onClick: () => openVoid(undoableSale, "undoSale"),
    },
    mayUndo && {
      label: t("individual.registration.undoRegistration"),
      onClick: () => setUndoOpen(true),
    },
    mayCorrect && {
      label: t("individual.registration.correctRegistration"),
      onClick: openRegistration,
    },
    // Genebank manager or admin (#484)
    mayCorrectNumber && {
      label: t("individual.correction.menu"),
      onClick: () => setCorrectNumberOpen(true),
    },
    // The report that wrote the death: changed there, not undone here.
    canEdit &&
      !individual.alive &&
      (reportOfDeath
        ? { label: "Ändra i årsrapporten", href: reportOfDeath }
        : {
            label: t("individual.death.undoAction"),
            onClick: handleUndoDeath,
          }),
  ].filter((action): action is RabbitAction => !!action);
  // Whoever corrects numbers themselves has no one to ask.
  const onAsk =
    canEdit && !mayCorrectNumber ? () => setAskOpen(true) : undefined;

  const shownChanges =
    printed?.duty === "paper"
      ? paperChanges(printed.changes)
      : (printed?.changes ?? []);

  return (
    <Box sx={{ pb: isEditing ? 10 : 0 }}>
      {(openCount > 0 || isEditing) && (
        <BackStep onBack={onBack} navigating={navigating} />
      )}
      {isEditing ? (
        <Masthead
          eyebrow={individual.number || "Individ"}
          title={t("individual.edit.heading")}
          meta={back}
        />
      ) : (
        <RabbitHeader
          rabbit={individual}
          back={back}
          onEdit={canEdit ? () => openForm() : undefined}
          onSell={
            canEdit && canSell
              ? () => {
                  setSellError(null);
                  setSellDialogOpen(true);
                }
              : undefined
          }
          onReportDeath={
            canEdit && individual.alive
              ? () => {
                  setDeathError(null);
                  setDeathDialogOpen(true);
                }
              : undefined
          }
          more={more}
          onPhoto={photoRead ? () => photos.current?.show() : undefined}
          listing={
            // only where the page's environment is the database the ads are in: else its ids are another's
            user.listings === mode &&
            individual.ad &&
            individual.number &&
            individual.id != null ? (
              <RabbitListing
                listing={individual.ad}
                individualId={individual.id}
                number={individual.number}
                name={individual.name ?? null}
              />
            ) : undefined
          }
        />
      )}

      <div className={styles.body}>
        {renamedFrom && (
          <p role="status" className={styles.message}>
            {renamedFrom} är nu {individual.number}.
          </p>
        )}

        {justSold && undoableSale && (
          <div
            role="status"
            className={`sb-card ${styles.card} ${styles.message} ${styles.wrong}`}
          >
            <span>
              {t(
                undoableSale.herd.outside_genebank
                  ? "individual.sell.movedOutside"
                  : "individual.sell.moved",
                { name: displayName, herd: undoableSale.herd.label },
              )}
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
          <p role="status" className={styles.message}>
            {t("individual.edit.sexRequestSent")}
          </p>
        )}

        {individual.sex_editor && individual.sex_request && (
          <SexRequestPanel
            number={individual.number || ""}
            request={individual.sex_request}
          />
        )}

        {shownChanges.length > 0 && printed && !isEditing && (
          <CertificateNotice
            rabbit={individual}
            duty={printed.duty}
            changes={shownChanges}
            onDone={() => setPrinted(null)}
          />
        )}

        {isEditing && restored && isDirty && (
          <p role="status" className={styles.message}>
            {t("individual.edit.draftNotice")}
          </p>
        )}

        {isEditing ? (
          // What is typed while it saves would be lost with the answer.
          <div
            className={styles.form}
            inert={isSaving}
            // "Stina " that never got its second word is no change
            onBlur={() => setFormData((prev) => differing(individual, prev))}
          >
            <IdentitySection
              individual={individual}
              formData={formData}
              onFieldChange={handleFieldChange}
              sexReason={sexReason}
              onSexReasonChange={setSexReason}
              onDialogOpen={(close) => {
                closeColor.current = close;
              }}
            />
            <NotesSection
              individual={individual}
              formData={formData}
              onFieldChange={handleFieldChange}
            />
            <LockedFacts
              rabbit={individual}
              onAsk={onAsk}
              onCorrect={
                mayCorrectNumber ? () => setCorrectNumberOpen(true) : undefined
              }
            />
          </div>
        ) : (
          <>
            {individual.number && individual.id != null && (
              <RabbitPhotos
                key={individual.id} // a number passed to another rabbit leaves no chosen photo behind
                ref={photos}
                number={individual.number}
                individualId={individual.id}
                mayEdit
                certificate={certificate}
                hasPhoto={individual.has_photo}
                mayExpect={!!canEdit}
                version={`${herdId}|${individual.updated_at}`}
                onRead={setPhotoRead}
              />
            )}
            <div className={styles.columns}>
              <RabbitFacts
                rabbit={individual}
                onFillIn={canEdit ? openForm : undefined}
                breederHerd={user.is_owner?.find(
                  (herd) => herd === individual.origin_herd?.herd,
                )}
                certificate={
                  <>
                    {/* In a row of their own, above the digital certificate's buttons */}
                    {digitalCertificate
                      ? paperCopy && (
                          // the paper copy of a rabbit whose row already shows the digital one
                          <div>
                            <a
                              className={`${styles.textButton} ${styles.paperLink}`}
                              href={paperCopy}
                              target="_blank"
                              rel="noopener"
                            >
                              {t("individual.view.showPaperCertificate")}{" "}
                              <span className="sb-meta">
                                {t("individual.certificate.newTab")}
                              </span>
                            </a>
                          </div>
                        )
                      : certificate && (
                          <div>
                            <button
                              type="button"
                              className={styles.textButton}
                              onClick={openCertificate}
                            >
                              {t("individual.view.showCertificate")}
                            </button>
                          </div>
                        )}
                    <DigitalCertificate
                      individual={individual}
                      onView={digitalCertificate ? openCertificate : undefined}
                      // the new certificate has the new details
                      onUpdated={() => setPrinted(null)}
                    />
                    <PaperCertificatePhoto
                      key={individual.id} // a number passed to another rabbit leaves no photo or tick behind
                      individual={individual}
                    />
                  </>
                }
              />
              <PedigreeSection
                individual={individual}
                pedigree={pedigree ?? null}
                geneticsSlot={geneticsSlot}
              />
            </div>
            {/* null: could not be read, which the section says */}
            {offspring !== undefined &&
              (offspring === null || offspring.litter_count > 0) && (
                <div className={styles.section}>
                  <OffspringSection data={offspring} />
                </div>
              )}
            <div className={styles.section}>
              <HerdHistorySection
                history={history}
                dead={!individual.alive}
                deathDate={individual.death_date}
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
            </div>
            {onAsk && (
              <div className={`${styles.section} ${styles.wrong}`}>
                <span>{t("individual.locked.wrong")}</span>
                <button
                  type="button"
                  className={`sb-btn sb-btn-secondary ${styles.button}`}
                  onClick={onAsk}
                >
                  {t("individual.locked.button")}
                </button>
              </div>
            )}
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
            {(user?.is_admin ||
              (user?.is_manager && user.is_manager.length > 0)) &&
              (auditEntries.length > 0 || withoutPhoto) && (
                <details className={styles.details}>
                  <summary>{t("individual.view.changes")}</summary>
                  <AuditTimeline
                    tableName="individual"
                    recordId={individual.id!}
                    entries={auditEntries}
                    refs={auditRefs}
                    withoutPhoto={withoutPhoto}
                    revalidatePath={`/stamboken/individ/${individual.number}`}
                  />
                </details>
              )}
          </>
        )}
      </div>

      <AskHelpDialog
        open={askOpen}
        onClose={() => setAskOpen(false)}
        intro={
          <p>
            {t("individual.locked.intro", {
              rabbit: [individual.name, individual.number]
                .filter(Boolean)
                .join(", "),
            })}
          </p>
        }
        failed={(status) => (
          <>
            Frågan kunde inte skickas på grund av ett fel hos oss. Det du skrev
            finns kvar. Försök igen om en stund, eller rapportera felet via{" "}
            <TyckTillLink /> (felkod {status ?? "KS-01"}).
          </>
        )}
        send={async (text) => {
          asking.current = true;
          try {
            return await askAboutRabbit(
              individual.number || "",
              individual.id!,
              text,
              mode,
            );
          } finally {
            asking.current = false;
          }
        }}
      />

      {isEditing && (
        <EditSaveBar
          isDirty={isDirty}
          isSaving={isSaving}
          onSave={handleSave}
          onCancel={handleCancelClick}
        />
      )}

      <Dialog
        open={discardDialogOpen}
        onClose={() => setDiscardDialogOpen(false)}
        aria-labelledby="discard-dialog-title"
        aria-describedby="discard-dialog-description"
        // Enter must never throw the draft away. Not autoFocus: the focus trap takes it back.
        slotProps={{
          transition: { onEntered: () => keepEditingRef.current?.focus() },
        }}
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
          <Button
            ref={keepEditingRef}
            onClick={() => setDiscardDialogOpen(false)}
          >
            {t("individual.edit.keepEditing")}
          </Button>
          {/* sx: the theme's text buttons are dark whatever their color prop says. */}
          <Button onClick={handleConfirmDiscard} sx={{ color: "error.main" }}>
            {t("individual.edit.discardConfirm")}
          </Button>
        </DialogActions>
      </Dialog>

      <ReportDeathDialog
        open={deathDialogOpen && individual.alive}
        onClose={closeDeath}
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
        initial={saleLink ?? { herd: null, date: null }}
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
        countPhotos={photoCount}
        ownHerds={user.is_owner}
        advertised={user.listings === mode && individual.ad?.state === "publik"}
        memberLookup={memberLookup}
        onPrintCertificate={
          canPrintCertificate ? () => setCertificateOpen(true) : undefined
        }
      />
      {/* Mounted only while open: it asks the server about the litter when it opens */}
      {correctNumberOpen && (
        <CorrectNumberDialog
          ref={correctNumber}
          rabbit={{
            id: individual.id as number,
            number: individual.number || "",
            name: individual.name ?? null,
          }}
          genebankId={individual.genebank_id ?? null}
          onClose={(newNumber) => {
            navigating.current = !!newNumber;
            setCorrectNumberOpen(false);
          }}
        />
      )}
      {/* Mounted only while open: it loads the herd's rabbits, which the page has no other use for */}
      {certificateOpen && canPrintCertificate && (
        <SalesCertificateDialog
          open
          onClose={() => setCertificateOpen(false)}
          herd={herdId}
          individualNumber={individual.number || ""}
          addressRequired={
            !user.is_admin && !user.is_manager?.includes(individual.genebank_id)
          }
        />
      )}
    </Box>
  );
}
