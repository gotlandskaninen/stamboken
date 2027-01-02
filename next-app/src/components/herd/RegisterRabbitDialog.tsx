"use client";

import {
  NumberVerdict,
  PaperNumberBoxes,
} from "@/components/register/PaperNumberBoxes";
import { netFailed } from "@/lib/net-failed";
import React, {
  useState,
  useEffect,
  useId,
  useRef,
  useTransition,
  useCallback,
} from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  FormHelperText,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Popover,
  Select,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import LockIcon from "@mui/icons-material/Lock";
import LockOpenIcon from "@mui/icons-material/LockOpen";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import CloseIcon from "@mui/icons-material/Close";
import { DatePicker } from "@mui/x-date-pickers/DatePicker";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";
import { sv } from "date-fns/locale";
import { useTranslation } from "react-i18next";
import { CheckPageNameHint } from "@/components/herd/CheckPageNameHint";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  CorrectionValues,
  RegistrationStatus,
} from "@/components/individual/RegistrationBox";
import { UndoRegistrationDialog } from "@/components/individual/UndoRegistrationDialog";
import dynamic from "next/dynamic";
import type { Mode } from "@/lib/mode";
import { useMode } from "@/lib/mode-context";
import { useFirstLitter } from "@/components/herd/useFirstLitter";
import { useUser } from "@/lib/user-context";
import { afterBackStep, BackStep, useBackStep } from "@/hooks/useBackStep";
import type { PaginatedIndividualItem } from "@/redux/api/apiSlice";
import { IndividualAutocomplete } from "@/components/herd/IndividualAutocomplete";
import { MarkDead, useMarkDead } from "@/components/herd/MarkDead";
import {
  NumberConflictDialog,
  PAPER_NUMBER,
  numberForm,
} from "@/components/herd/NumberConflictDialog";
import { RenumberExplanation } from "@/components/herd/RenumberExplanation";
import { PhotoThumb } from "@/components/register/PhotoThumb";
import { prepare } from "@/app/(app)/stamboken/(dashboard)/inskick/ny/prepare";
import { MAX_BYTES } from "@/lib/inkorg";
import { CoatChoice } from "@/components/herd/CoatChoice";
import { ColorPicker, colorsFor } from "@/components/herd/ColorPicker";
import {
  checkIndividualNumber,
  correctRegistration,
  getCorrectionLitters,
  getReceiptRegistration,
  type CorrectionBody,
  checkLitterOrder,
  type LitterOrderConflict,
  getColors,
  type ColorOption,
  promoteBunny,
  registerIndividual,
  renumberLitters,
  suggestIndividualNumber,
  updateBreeding,
  type IndividualNumberSuggestion,
  type RegistrationClosed,
  type RenumberLitterRef,
  type NumberCheck,
  type NumberResolution,
  type RosterBunny,
  uploadCertificatePhoto,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";
import { renumberView, type RenumberFlow } from "./renumberFlow";
import { BackDialog } from "@/components/BackDialog";

const LitterNumberConflictDialog = dynamic(
  () =>
    import("./LitterNumberConflictDialog").then(
      (m) => m.LitterNumberConflictDialog,
    ),
  { ssr: false },
);

const LitterNumberUnlockDialog = dynamic(
  () =>
    import("./LitterNumberUnlockDialog").then(
      (m) => m.LitterNumberUnlockDialog,
    ),
  { ssr: false },
);

interface Breeding {
  id: number;
  registration_closed?: RegistrationClosed;
  mother?: string | null;
  mother_name?: string | null;
  father?: string | null;
  father_name?: string | null;
  birth_date?: string | null;
  breeding_herd?: string | null;
  litter_number?: number | null;
  litter_size?: number | null;
  litter_size6w?: number | null;
  litter_size6w_preliminary?: boolean;
}

export interface RegistrationCorrection {
  individualId: number;
  number: string;
  values: CorrectionValues;
  litters: Breeding[];
  needsReason: boolean;
}

export async function openRegistrationCorrection(
  individualId: number,
  values: CorrectionValues,
  needsReason: boolean,
  mode: Mode,
): Promise<RegistrationCorrection> {
  const litters = await getCorrectionLitters(values.number.split("-")[0], mode);
  if (!litters.some((litter) => litter.id === values.breeding_id))
    throw new Error("Missing registered litter");
  return { individualId, number: values.number, values, needsReason, litters };
}

interface RegisterRabbitDialogProps {
  correct?: RegistrationCorrection;
  open: boolean;
  onClose: () => void;
  /** The litter the rabbit is born in. Without it ("Lägg till kanin") the form
   *  asks for the litter, and the API reuses or creates it. */
  breeding?: Breeding;
  /** A roster row to register (with `breeding`): its observed sex, colour and label prefill the form. */
  bunny?: RosterBunny;
  /** The row's Nr in the litter list, shown in the title; the row's slot_order without it */
  position?: number;
  /** Row mode: opens the next kit to register; without it the dialog offers none */
  onRegisterAnother?: () => void;
  herdId: string;
  /** Needed by the parent pickers when there is no `breeding`. */
  genebankId?: number | null;
  /** Registrera utan foto (#334): why the certificate is not photographed, sent with each registration. */
  withoutPhotoReason?: string;
}

interface ConflictState {
  conflicts: LitterOrderConflict[];
  // false: the owner may not confirm, the dialog offers a message to the genebank manager (#490)
  mayRenumber: boolean;
  // the year the server checked the litter in, renumbered on confirm
  year: number;
  // the list shown, as check-order's digest: the confirm renumbers only that list
  digest: string;
  // done: how Klar's registration follows the renumber
  after?: Renumbered;
}

interface Renumbered {
  /** The number shown before, with the litter's number of the list the user approved */
  number: (shown: string) => string;
  /** By this renumber: the answer about the litter's number (#513) is used up */
  given: boolean;
}

interface SuccessData {
  id: number;
  number: string;
  name: string | null;
  certificate_type: string;
  digital_certificate: string | null;
  certificate_error: string | null;
  litter_full: boolean;
  /** The server answered the registration's key with the rabbit it already made */
  replayed: boolean;
}

function formatDate(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function longDate(iso?: string | null) {
  // a local midnight: an ISO date alone parses as UTC, a day early west of it
  return iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString("sv-SE", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "?";
}

// The key of a registration whose answer was lost, kept per litter (herd, mother, birth date: the same from
// the litter card, a roster row and "Lägg till kanin") so that a reopened dialog retries it. One per database:
// the mode is in the name, so a success in the test environment never clears a production key.
const keyName = (
  mode: string,
  herdId: string,
  mother: string | null | undefined,
  birthDate: string | null | undefined,
  breedingId?: number,
) =>
  mother && birthDate
    ? `registration-key:${mode}:${herdId}:${mother}:${birthDate}`
    : `registration-key:${mode}:${herdId}:${breedingId ?? ""}`;
// A v4 UUID; crypto.randomUUID is missing in older browsers and on plain http
const newKey = () => {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
const storage = {
  get: (name: string) => {
    try {
      return sessionStorage.getItem(name);
    } catch {
      return null;
    }
  },
  set: (name: string, key: string) => {
    try {
      sessionStorage.setItem(name, key);
    } catch {}
  },
  remove: (name: string) => {
    try {
      sessionStorage.removeItem(name);
    } catch {}
  },
};

// The photo of the paper certificate: sent as soon as it is chosen, held until Registrera names it
type Photo = {
  status: "tom" | "skickar" | "klar" | "fel";
  item_id?: number;
  error?: string;
};
const noPhoto: Photo = { status: "tom" };

interface RowAsk {
  entry: NonNullable<IndividualNumberSuggestion["rows"]>[number];
  sexDiff: boolean;
  colorDiff: boolean;
  fateDiff: boolean;
  /** The answer to a number conflict that the question interrupts */
  resolution?: NumberResolution;
  /** The individual number the registration will send, shown in the question */
  number: string;
}

const isSex = (s: string | null | undefined): s is "male" | "female" =>
  s === "male" || s === "female";

export function RegisterRabbitDialog(props: RegisterRabbitDialogProps) {
  if (props.correct)
    return (
      props.open && (
        <CorrectRegistrationDialog
          correct={props.correct}
          onClose={props.onClose}
        />
      )
    );
  return <NewRegistrationDialog {...props} />;
}

function NewRegistrationDialog({
  open,
  onClose,
  breeding,
  bunny,
  position,
  onRegisterAnother,
  herdId,
  genebankId,
  withoutPhotoReason,
}: RegisterRabbitDialogProps) {
  const { t } = useTranslation();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const [isPending, startTransition] = useTransition();
  const mode = useMode();
  // Demo reads certificates from /api-test when configured (as modeAwareBaseQuery).
  const apiBase =
    mode === "demo" && process.env.NEXT_PUBLIC_API_TEST_URL
      ? process.env.NEXT_PUBLIC_API_TEST_URL
      : "/api";
  const shortcut = !breeding;
  // A roster row: registered through promoteBunny, with the number the row holds
  const rowMode = !!bunny;
  const breedingId = breeding?.id;

  // Shortcut mode: the litter the rabbit is born in
  const [mother, setMother] = useState<PaginatedIndividualItem | null>(null);
  const [father, setFather] = useState<PaginatedIndividualItem | null>(null);
  const [birthDate, setBirthDate] = useState<Date | null>(null);
  const [litterSize, setLitterSize] = useState("");
  const motherNumber = mother?.number ?? null;
  const fatherNumber = father?.number ?? null;
  const birthDateIso =
    birthDate && !isNaN(birthDate.getTime()) ? formatDate(birthDate) : null;
  // The litter an explanation of a litter number conflict is about (#484): an existing one by id, else parents and date
  const explainBirth = breeding?.birth_date ?? birthDateIso;
  const explainSize = Number(litterSize) || null;
  const explainLitter: RenumberLitterRef | undefined = explainBirth
    ? {
        herd: herdId,
        birthDate: explainBirth,
        breedingId,
        mother: motherNumber,
        father: fatherNumber,
        litterSize: breeding?.litter_size ?? explainSize,
      }
    : undefined;
  // A registration whose answer was lost waits for its retry under this name
  const storeName = keyName(
    mode,
    herdId,
    breeding?.mother ?? motherNumber,
    breeding?.birth_date ?? birthDateIso,
    breedingId,
  );

  // Form state
  // A kit without an observed sex stays unset: the breeder must choose
  const initialSex = bunny
    ? isSex(bunny.observed_sex)
      ? bunny.observed_sex
      : ""
    : "female";
  const [sex, setSex] = useState<string>(initialSex);
  const [color, setColor] = useState(bunny?.observed_color || "");
  const [colorOptions, setColorOptions] = useState<ColorOption[]>([]);
  const [colorsLoading, setColorsLoading] = useState(true);
  const [name, setName] = useState(bunny?.label || "");
  const [colorNote, setColorNote] = useState(bunny?.color_note || "");
  const [eyeColor, setEyeColor] = useState("");
  const [clawColor, setClawColor] = useState("");
  const [bellyColor, setBellyColor] = useState("");
  const [hairNotes, setHairNotes] = useState("");
  const [rex, setRex] = useState(false);
  // Only the herd attests a digital certificate, in its own name: the server refuses it to others, also to the
  // genebank manager in a member's herd (digital_certificate_forbidden, #141), and to an account without a name
  // (attester_name_missing), whatever a retried key says. A new litter is the mother's current herd's.
  const { is_owner, fullname } = useUser();
  const litterHerd = (shortcut && mother?.herd) || herdId;
  const inHerd =
    !!is_owner?.includes(litterHerd) && !["GX1", "MX1"].includes(litterHerd);
  const mayAttest = inHerd && !!fullname?.trim();
  const defaultCertificate = mayAttest ? "digital" : "paper";
  // A rabbit is only registered with a certificate; Stamboken issues the digital one at once
  const [certificateType, setCertificateType] = useState<"paper" | "digital">(
    defaultCertificate,
  );
  // Another mother can move the litter out of the user's herds; a paper choice stays when it moves back
  if (!mayAttest && certificateType === "digital") setCertificateType("paper");
  const litterYear = (breeding?.birth_date ?? birthDateIso)?.slice(2, 4);
  const [paperCertificate, setPaperCertificate] = useState("");
  // What the paper says, typed by the breeder before Stamboken's number is shown; never prefilled
  const [paperNumber, setPaperNumber] = useState("");
  const [numberCheck, setNumberCheck] = useState<NumberCheck | null>(null);
  const [numberRefusal, setNumberRefusal] = useState<string | null>(null);
  // Row mode: the number the dialog shows and sends; a number_changed refusal brings the row's current one
  const [rowNumber, setRowNumber] = useState(bunny?.provisional_number ?? null);
  const [conflict, setConflict] = useState<NumberCheck | null>(null);
  const [litterSize6w, setLitterSize6w] = useState("");
  const paper = certificateType === "paper";
  // #463: a paper certificate is photographed and attested, unless a manager registers without a photo (#334)
  const needsPhoto = paper && !withoutPhotoReason;
  const [photo, setPhoto] = useState<Photo>(noPhoto);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [attested, setAttested] = useState(false);
  // What does not match the paper and what is right, for the one who checks the photo (#463); optional
  const [mismatch, setMismatch] = useState("");
  // Registrera without the photo or the tick says so at the field, which takes the focus
  const [asked, setAsked] = useState<{ photo: boolean; attested: boolean }>({
    photo: false,
    attested: false,
  });
  const [askFocus, setAskFocus] = useState<"photo" | "attested" | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const attestedInput = useRef<HTMLInputElement>(null);
  // An answer from an earlier choice of photo is dropped
  const photoAttempt = useRef(0);
  // The server answers a retry with its rabbit, or refuses it: also when the numbers say the litter is full
  const pendingKey = storage.get(storeName) !== null;
  const paperNumberReady = PAPER_NUMBER.test(paperNumber.trim());
  const bareCertificateNumber =
    !!paperNumber.trim() && paperNumber.trim() === paperCertificate.trim();

  // Number suggestion state
  const [suggestion, setSuggestion] =
    useState<IndividualNumberSuggestion | null>(null);
  // A new litter born before a numbered one gets no suggestion (409); on paper the
  // registration's number check still answers, with what the breeder must do
  const [litterOrder, setLitterOrder] = useState<string | null>(null);
  // Lägg till kanin: the parents' open mating that gets the birth (#352), also named on a number conflict
  const [openMating, setOpenMating] =
    useState<IndividualNumberSuggestion["open_mating"]>(undefined);
  const [isLoadingSuggestion, setIsLoadingSuggestion] = useState(false);
  // The numbers could not be read (a refusal of the litter is an answer): Registrera is Försök igen until they are
  const [unread, setUnread] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [unlockDialogOpen, setUnlockDialogOpen] = useState(false);
  const [litterUnlockOpen, setLitterUnlockOpen] = useState(false);
  // Bumped when the litter number changes: the paper's check is asked again
  const [litterVersion, setLitterVersion] = useState(0);
  // The kullista row that holds the number has other details: asked before it is replaced
  const [rowAsk, setRowAsk] = useState<RowAsk | null>(null);
  // The question (rowKey) the user already said yes to: not asked again after a number conflict
  const confirmedRow = useRef<string | null>(null);
  const [selectedPosition, setSelectedPosition] = useState<number | null>(null);
  const [renumber, setRenumber] = useState<RenumberFlow<ConflictState>>({
    phase: "closed",
  });

  // Touch-friendly info popover state: tracks which field's popover is open
  const [infoAnchor, setInfoAnchor] = useState<{
    el: HTMLElement;
    key: string;
  } | null>(null);

  // Result state
  const [error, setError] = useState<string | null>(null);
  // The selects' accessible names: MUI links the label only through labelId
  const sexLabelId = useId();
  const certificateLabelId = useId();
  // The refusal shows at the top of the form: brought into view, or the button looks dead (#449)
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);
  // A refusal that names the rabbit the registration already made (registration_key_reused)
  const [existingNumber, setExistingNumber] = useState<string | null>(null);
  const [success, setSuccess] = useState<SuccessData | null>(null);
  const canRegisterAnother =
    (rowMode ? !!onRegisterAnother : true) && !success?.litter_full;

  const [receiptPending, startReceipt] = useTransition();
  const [receiptBlocked, setReceiptBlocked] = useState(false);
  const [receiptUndo, setReceiptUndo] = useState<RegistrationStatus | null>(
    null,
  );
  const [receiptCorrection, setReceiptCorrection] =
    useState<RegistrationCorrection | null>(null);
  const openReceipt = (action: "undo" | "correct") => {
    if (!success) return;
    startReceipt(async () => {
      setError(null);
      try {
        const status = await getReceiptRegistration(success.id, mode);
        if (
          !status.values ||
          status.values.number !== success.number ||
          !(action === "undo" ? status.can_undo : status.can_correct)
        ) {
          setReceiptBlocked(true);
          setError(
            status.blocked?.detail ?? t("individual.registration.changed"),
          );
        } else if (action === "undo") setReceiptUndo(status);
        else
          setReceiptCorrection(
            await openRegistrationCorrection(
              success.id,
              status.values,
              status.needs_reason,
              mode,
            ),
          );
      } catch {
        setError(t("individual.registration.loadFailed"));
      }
    });
  };

  // "Är det årets första kull?" (#513): a digital certificate that gives the litter its number. A paper says its own.
  const firstLitter = useFirstLitter(
    litterHerd,
    breeding?.birth_date ?? birthDateIso,
    !open || paper || success
      ? null
      : breeding
        ? breeding.litter_number == null
          ? { breeding_id: breeding.id }
          : null
        : motherNumber && fatherNumber
          ? { mother: motherNumber, father: fatherNumber }
          : null,
    litterVersion,
  );
  const { litterNumber } = firstLitter;
  // The refusal that the year's numbers changed stays while the new suggestion is read
  const numbersChanged = useRef(false);
  useEffect(() => {
    numbersChanged.current = false; // another litter: the refusal was not about it
  }, [motherNumber, fatherNumber, birthDateIso]);

  const pickedPosition = useRef<number | null>(null);
  useEffect(() => {
    pickedPosition.current = unlocked ? selectedPosition : null;
  }, [unlocked, selectedPosition]);

  // Monotonic request id: an older response must not overwrite a newer one.
  const suggestionReq = useRef(0);

  const fetchSuggestion = useCallback(async () => {
    const req = ++suggestionReq.current;
    setUnread(false);
    if (rowMode) return; // the row holds its number; the server refuses what cannot be registered
    const litter =
      breedingId ??
      (motherNumber && fatherNumber && birthDateIso
        ? {
            mother: motherNumber,
            father: fatherNumber,
            birth_date: birthDateIso,
          }
        : null);
    if (litter === null) {
      setSuggestion(null);
      setOpenMating(undefined);
      setLitterOrder(null);
      setIsLoadingSuggestion(false);
      return;
    }
    setIsLoadingSuggestion(true);
    // Lägg till kanin: the last answer named other parents or another date (its mating, its number), so it goes
    // until this one comes and Registrera waits for it; so does one for another choice of litter number
    if (breedingId == null || litterNumber != null) {
      setSuggestion(null);
      setOpenMating(undefined);
      setLitterOrder(null);
    }
    let result;
    try {
      result = await suggestIndividualNumber(litter, litterNumber);
    } catch {
      result = {
        success: false as const,
        error: t("litterRoster.suggestionError"),
        errorTitle: undefined,
        errorStatus: undefined,
      };
    }
    if (req !== suggestionReq.current) return;
    setIsLoadingSuggestion(false);
    if (result.success) {
      setSuggestion(result.data);
      setOpenMating(result.data.open_mating);
      // a digit the user picked (the tattoo's) stays while the litter has it free, also for another litter number
      const picked = pickedPosition.current;
      const free =
        picked != null && result.data.available_positions.includes(picked);
      setSelectedPosition(free ? picked : result.data.suggested_position);
      if (!free) setUnlocked(false);
      setLitterOrder(null);
      if (!numbersChanged.current) setError(null);
      return result.data;
    } else {
      setSuggestion(null);
      const status = result.errorStatus;
      setUnread(!status || status === 408 || status >= 500); // 408: our own timeout
      setOpenMating("openMating" in result ? result.openMating : undefined);
      setLitterOrder(
        result.errorTitle === "litter_order_conflict" ? result.error : null,
      );
      setError(result.error);
    }
  }, [
    rowMode,
    breedingId,
    motherNumber,
    fatherNumber,
    birthDateIso,
    litterNumber,
    t,
  ]);

  // Fetch suggestion when dialog opens
  useEffect(() => {
    if (open && !success) {
      fetchSuggestion();
    }
  }, [open, success, fetchSuggestion]);

  // Official colour list; empty (free text) if it cannot be loaded
  useEffect(() => {
    if (!open) return;
    getColors()
      .then((all) => {
        const options = colorsFor(all, undefined, herdId);
        setColorOptions(options);
        // Text typed in the free-text fallback while loading must be on the list
        setColor((prev) =>
          options.length && prev && !options.some((o) => o.name === prev)
            ? ""
            : prev,
        );
      })
      .catch(() => setColorOptions([]))
      .finally(() => setColorsLoading(false));
  }, [open, herdId]);

  // Paper: Stamboken's number for what the paper says (the dry run), shown once it is typed
  const checkReq = useRef(0);
  const runNumberCheck = useCallback(async () => {
    const litter = breedingId
      ? { breeding_id: breedingId }
      : motherNumber && fatherNumber && birthDateIso
        ? {
            mother: motherNumber,
            father: fatherNumber,
            birth_date: birthDateIso,
          }
        : null;
    // the verdict of another litter or number is not shown while this one is asked
    setNumberCheck(null);
    if (!paper || !paperNumberReady || litter === null) return;
    const req = ++checkReq.current;
    const result = await checkIndividualNumber(
      {
        ...litter,
        paper_number: paperNumber.trim(),
        paper_certificate: paperCertificate.trim() || undefined,
        ...(bunny ? { bunny_id: bunny.id } : {}),
      },
      mode,
    ).catch(() => null); // dropped connection: as a failed check
    if (req !== checkReq.current) return;
    setNumberCheck(result?.success ? result.data : null);
    // the certificate number typed as the individual number (#927)
    setNumberRefusal(
      result && !result.success && result.error.startsWith("Det här är intygs")
        ? result.error
        : null,
    );
  }, [
    paper,
    paperCertificate,
    paperNumber,
    paperNumberReady,
    breedingId,
    motherNumber,
    fatherNumber,
    birthDateIso,
    bunny,
    mode,
    litterVersion,
  ]);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(runNumberCheck, 400);
    return () => {
      clearTimeout(timer);
      checkReq.current++; // an answer still on its way is for an older paper number
    };
  }, [open, runNumberCheck]);

  const readAgain = async () => {
    numbersChanged.current = false;
    await fetchSuggestion();
    await runNumberCheck(); // the paper's answer may have named the row that moved
  };

  // A litter's count alive at 6 weeks is asked for when missing or only preliminary: the certificate's replaces it
  const needsCount =
    !!breeding &&
    (breeding.litter_size6w == null || !!breeding.litter_size6w_preliminary);
  // A litter without a count born: the registration writes the count asked for here
  const needsBorn = !!breeding && breeding.litter_size == null;
  const bornOk = /^\d+$/.test(litterSize) && Number(litterSize) >= 1; // "5.9" is no count
  // The litter_size6w field lifts "litter_size6w_required": it is saved with the registration
  const canIssueCertificate =
    rowMode || // the server refuses a certificate the litter cannot get
    pendingKey || // the original registration may be sent again, whatever the numbers say now
    !!suggestion?.can_issue_certificate ||
    (suggestion?.certificate_blocked_reason === "litter_size6w_required" &&
      litterSize6w !== "");

  const resetPhoto = () => {
    photoAttempt.current++;
    setPhoto(noPhoto);
    setPhotoFile(null);
    setAttested(false);
    setAsked({ photo: false, attested: false });
  };

  const sendPhoto = async (file: File, attempt: number) => {
    setPhotoFile(file);
    let next: Photo;
    if (file.size > MAX_BYTES) {
      next = { status: "fel", error: t("addRabbit.photoTooBig") };
    } else {
      const data = new FormData();
      data.set("file", file);
      try {
        const res = await uploadCertificatePhoto(herdId, data, mode);
        next = res.success
          ? { status: "klar", item_id: res.data.item_id }
          : {
              status: "fel",
              error:
                res.error === "unexpected_error"
                  ? t("addRabbit.photoFailed")
                  : res.error,
            };
      } catch {
        next = { status: "fel", error: t("addRabbit.photoFailed") };
      }
    }
    if (photoAttempt.current === attempt) setPhoto(next);
  };
  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    const attempt = ++photoAttempt.current;
    setPhoto({ status: "skickar" });
    const prepared = await prepare(file);
    if (photoAttempt.current === attempt) await sendPhoto(prepared, attempt);
  };
  // after the render that shows the field's error
  useEffect(() => {
    if (!askFocus || isPending) return; // the locked form takes no focus
    const el = (askFocus === "photo" ? photoInput : attestedInput).current;
    el?.scrollIntoView?.({ block: "center" });
    el?.focus();
    setAskFocus(null);
  }, [askFocus, isPending]);
  // Registrera: the photo is uploaded and the tick is set, or the first missing one says so
  const photoAndTickReady = () => {
    // A retry after a lost answer: the server answers with the rabbit it made, or asks for the photo at the field
    if (!needsPhoto || (pendingKey && photo.status === "tom")) return true;
    const missing = {
      photo: photo.status !== "klar",
      attested: !attested,
    };
    if (!missing.photo && !missing.attested) return true;
    setAsked(missing);
    setAskFocus(missing.photo ? "photo" : "attested");
    return false;
  };

  // The rabbit's fields; a shortcut litter stays for "Lägg till en till i kullen"
  const resetForm = () => {
    resetPhoto();
    setMismatch("");
    setSex(initialSex);
    setColor(bunny?.observed_color || "");
    setName("");
    setColorNote(bunny?.color_note || "");
    setEyeColor("");
    setClawColor("");
    setBellyColor("");
    setHairNotes("");
    setRex(false);
    setCertificateType(defaultCertificate);
    setPaperCertificate("");
    setPaperNumber("");
    setNumberCheck(null);
    setConflict(null);
    if (!shortcut) setLitterSize6w("");
    setError(null);
    setExistingNumber(null);
    setSuccess(null);
    setReceiptBlocked(false);
    setReceiptUndo(null);
    setReceiptCorrection(null);
    setRenumber({ phase: "closed" });
    setUnlocked(false);
    setSuggestion(null);
    setSelectedPosition(null);
  };

  // Captured once at mount, as the litter list does: the age in a refusal needs no clock tick
  const [nowMs] = useState(Date.now);

  // What the server's refusal says: its Swedish sentence where nothing here words it better
  const translateError = (raw: string, title?: string): string => {
    switch (title || raw) {
      case "litter_size_required":
        return t("litterRoster.errorLitterSizeRequired");
      case "certificate_quota_exceeded":
        return t("litterRoster.errorCertificateQuota");
      case "too_young": {
        const birthMs = breeding?.birth_date
          ? new Date(breeding.birth_date).getTime()
          : NaN;
        if (!Number.isNaN(birthMs)) {
          const days = Math.max(
            0,
            42 - Math.floor((nowMs - birthMs) / 86400000),
          );
          return t("litterRoster.registerDisabledAge", { days });
        }
        return t("litterRoster.registerTooYoung");
      }
      case "sex_required":
        return t("addRabbit.errorSexRequired");
      case "color_required":
        return t("addRabbit.errorColorRequired");
      case "unknown_color":
        return t("addRabbit.errorUnknownColor");
      case "litter_size6w_required":
        return t("addRabbit.errorLitterSize6wRequired");
      case "unexpected_error":
        return t("litterRoster.promoteError");
      default:
        return raw;
    }
  };

  // The number that would be assigned right now (suggested or manually picked);
  // on paper Stamboken's number for what the paper says, never before it is typed
  const showUnlocked = unlocked && !paper;
  const previewNumber = (() => {
    if (bunny)
      return paper ? (numberCheck?.stamboken_number ?? null) : rowNumber;
    if (!suggestion || firstLitter.waiting) return null; // the number follows the answer
    if (paper) return numberCheck?.stamboken_number ?? null;
    if (showUnlocked && selectedPosition != null) {
      // Compose locally from prefix knowledge: suggestion.suggested has format "{prefix}{pos}"
      // but if no suggested position exists we have no prefix. Strip last digit from any used position number.
      const sample = suggestion.suggested;
      if (sample) {
        return sample.slice(0, -1) + selectedPosition;
      }
      return null;
    }
    return suggestion.suggested;
  })();

  // #931: the kits too many are told for this litter, count and number, and asked about anew for others
  const markDead = useMarkDead(
    JSON.stringify([
      [litterHerd, mother?.number, father?.number, birthDateIso],
      [litterSize6w, paper, paper && paperNumber.trim()],
      !paper && unlocked && selectedPosition,
    ]),
  );

  // The registration as the user approved it: its row, position, number and form. A renumber sends the same one again
  // with the litter's new number, whatever the numbers read since say, and the server refuses any other change (#548)
  const approved = useRef<{
    position: number | null;
    send: (
      after?: Renumbered,
    ) => ReturnType<typeof registerIndividual | typeof promoteBunny>;
  } | null>(null);
  const approve = (resolution?: NumberResolution) => {
    const row = rowNow(resolution);
    // Digital: the number shown. Paper: the one the user said yes to; the paper's own is sent and checked as such (#548)
    const paperNo = paperNumber.trim();
    const shownNumber = paper
      ? row &&
        confirmedRow.current === rowKey(row) &&
        (numberCheck?.stamboken_number || row.number !== paperNo)
        ? row.number
        : null
      : suggestion && previewNumber;
    const position = unlocked && !paper ? selectedPosition : null;
    // One key per registration, saved before the call: a retry after a lost answer reuses it, so the server
    // finds its rabbit
    const registration_key = storage.get(storeName) ?? newKey();
    storage.set(storeName, registration_key);
    const fields = {
      color,
      name: name || undefined,
      // from a row, "" too: left out, the server takes the row's, maybe one written since it was shown
      color_note: bunny ? colorNote : colorNote || undefined,
      eye_color: eyeColor || undefined,
      claw_color: clawColor || undefined,
      belly_color: bellyColor || undefined,
      hair_notes: hairNotes || undefined,
      rex,
      certificate_type: certificateType,
      paper_certificate: paper ? paperCertificate : undefined,
      paper_number: paper ? paperNo : undefined,
      resolution,
      litter_size6w: litterSize6w ? parseInt(litterSize6w, 10) : undefined,
      registration_key,
      ...markDead.body,
      photo_item_id: needsPhoto ? photo.item_id : undefined,
      // the box as it is now: the conflict dialogs send again without asking (the server refuses an unticked one)
      attested:
        needsPhoto && photo.item_id !== undefined ? attested : undefined,
      photo_note:
        needsPhoto && photo.item_id !== undefined && mismatch.trim()
          ? mismatch.trim()
          : undefined,
    };
    const send = (after?: Renumbered) => {
      // someone else renumbered: the answer about the number (#513) is sent again, and the number shown was for it
      const given = after?.given || litterNumber == null;
      const now = (n: string | null) =>
        n && after && given ? after.number(n) : n;
      const litter_number = after?.given ? undefined : litterNumber;
      return bunny
        ? promoteBunny(
            bunny.id,
            {
              ...fields,
              litter_number,
              expected_number: now(rowNumber),
              sex: sex || undefined,
              litter_size: needsBorn ? Number(litterSize) : undefined,
            },
            mode,
          )
        : registerIndividual(
            {
              ...(breedingId
                ? {
                    breeding_id: breedingId,
                    ...(needsBorn ? { litter_size: Number(litterSize) } : {}),
                  }
                : {
                    mother: motherNumber!,
                    father: fatherNumber!,
                    birth_date: birthDateIso!,
                    litter_size: parseInt(litterSize, 10),
                    // the mating the dialog named, or none: another one at the API is a 409 (#352)
                    open_mating_id: openMating?.id ?? null,
                  }),
              ...fields,
              litter_number,
              sex: sex || null,
              // A paper certificate takes the paper's position (the API decides)
              position: position ?? undefined,
              // the row with its details, and the number, as the dialog showed them
              ...(suggestion ? { expected_row: row?.entry.id ?? 0 } : {}),
              ...(row
                ? {
                    expected_row_details: {
                      fate: row.entry.fate,
                      label: row.entry.label,
                      observed_sex: row.entry.observed_sex,
                      observed_color: row.entry.observed_color,
                    },
                  }
                : {}),
              expected_number: now(shownNumber) ?? undefined,
              without_photo_reason: withoutPhotoReason,
            },
            mode,
          );
    };
    approved.current = { position, send };
  };
  const doRegister = async (after?: Renumbered): Promise<boolean> => {
    numbersChanged.current = false;
    setError(null);
    setExistingNumber(null);
    let result;
    try {
      result = await approved.current!.send(after);
    } catch {
      // The connection to Next was lost: no answer, the key stays
      result = { success: false as const, error: "unexpected_error" };
    }
    // The key goes only when the server answered it: with its rabbit, or with registration_key_reused. Any other
    // answer came before or without the key being used, and an unknown key is harmless on the next try
    const status = result.success ? undefined : result.errorStatus;
    if (result.success || result.errorTitle === "registration_key_reused")
      storage.remove(storeName);
    const unsure =
      !result.success &&
      (status === 408 ||
        // no problem title (a machine key such as unexpected_error) is no answer of ours: a rejected
        // action, a network error or the HTML page of a 502 from nginx
        (!/^[a-z][a-z0-9_]*$/.test(result.errorTitle ?? "") &&
          (!status || status >= 500)));

    if (result.success) {
      markDead.tell(null);
      setError(null); // the one above is in the transition, which can end after the receipt is shown
      setConflict(null);
      const ind = result.data.individual;
      setSuccess({
        id: ind.id as number,
        number: ind.number as string,
        name: (ind.name as string) || null,
        certificate_type: certificateType,
        digital_certificate:
          certificateType === "digital" ? result.data.certificate : null,
        certificate_error: result.data.certificate_error,
        litter_full:
          "litter_full" in result.data && result.data.litter_full === true,
        replayed: result.replayed,
      });
      return true;
    }
    if (result.numberCheck) {
      setConflict(result.numberCheck);
      return false;
    }
    setConflict(null);
    if (result.markDead) {
      // told now, and marked when the breeder registers again; only a change since is an error
      markDead.tell(result.markDead);
      setError(result.errorStatus === 409 ? result.error : null);
      return false;
    }
    // the mating changed since it was named: show the current one before the user saves again
    if (result.errorTitle === "mating_changed") await fetchSuggestion();
    if (
      result.errorTitle === "row_changed" ||
      (!rowMode && result.errorTitle === "number_changed")
    )
      await readAgain();
    if (!paper && result.errorTitle === "litter_numbers_changed") {
      numbersChanged.current = true;
      setLitterVersion((v) => v + 1); // whether to ask, and up to which number, is read again
      await fetchSuggestion();
    }
    if (rowMode && result.errorTitle === "number_changed") {
      if (result.errorNumber) setRowNumber(result.errorNumber);
      await runNumberCheck();
    }
    if (result.errorTitle === "litter_order_conflict" && breeding?.birth_date) {
      const year = Number(String(breeding.birth_date).substring(0, 4));
      // The server answers the renumber's own list for this litter, in the litter's own year (#397)
      const orderResult = await checkLitterOrder(
        herdId,
        year,
        false,
        breeding.id,
      ).catch(() => null); // dropped connection: the refusal is shown
      if (orderResult?.success && !orderResult.data.consistent) {
        setRenumber({
          phase: "conflict",
          data: {
            conflicts: orderResult.data.conflicts,
            mayRenumber: orderResult.data.may_renumber ?? true,
            year: orderResult.data.year ?? year,
            digest: orderResult.data.digest,
          },
        });
        return false;
      }
    }
    // A refusal about the photo or the tick is said at that field
    if (needsPhoto && result.errorField === "photo") {
      setPhoto({ status: "fel", error: result.error });
      setAskFocus("photo");
      return false;
    }
    if (needsPhoto && result.errorField === "attested") {
      setAttested(false);
      setAsked((a) => ({ ...a, attested: true }));
      setAskFocus("attested");
      return false;
    }
    if (result.errorTitle === "registration_key_reused" && result.errorNumber)
      setExistingNumber(result.errorNumber);
    if (
      rowMode &&
      breeding &&
      result.errorTitle === "roster_alive_exceeds_6w" &&
      litterSize6w
    ) {
      // Kept on the litter after all, so the roster offers the kits to mark dead
      try {
        await updateBreeding(
          breeding.id,
          { litter_size6w: parseInt(litterSize6w, 10) },
          mode,
        );
      } catch {} // the refusal is shown either way
    }
    setError(
      unsure
        ? t("addRabbit.answerLost")
        : translateError(result.error, result.errorTitle),
    );
    return false;
  };

  // Without a named row: the row that holds the number the rabbit will get, if its details differ
  // The kullista row (if any) that holds the position the rabbit will get
  const targetRow = (resolution?: NumberResolution) => {
    const stamboken = numberCheck?.stamboken_number;
    const paperPos = Number(paperNumber.trim().slice(-1));
    // A number conflict was answered: the row is the one that number stands on
    const accepted = resolution
      ? resolution.choice === "use_stamboken_number"
        ? resolution.expected_number
        : paperNumber.trim()
      : null;
    const pos = accepted
      ? Number(accepted.slice(-1))
      : showUnlocked && selectedPosition != null
        ? selectedPosition
        : paper
          ? stamboken
            ? Number(stamboken.slice(-1))
            : suggestion?.available_positions.includes(paperPos)
              ? paperPos
              : suggestion?.suggested_position
          : suggestion?.suggested_position;
    return suggestion?.rows?.find((r) => r.position === pos);
  };

  // That row, the number the rabbit gets on it, and what differs from the form
  const rowNow = (resolution?: NumberResolution): RowAsk | null => {
    const entry = targetRow(resolution);
    if (!entry) return null;
    const sexDiff = !!entry.observed_sex && entry.observed_sex !== sex;
    const colorDiff =
      !!entry.observed_color &&
      entry.observed_color.trim().toLowerCase() !== color.trim().toLowerCase();
    const fateDiff = entry.fate !== "undecided";
    // The number the registration sends: the accepted one, the paper check's, or the row's in this litter
    // (before the paper check has answered, the paper's own number: an unnumbered litter takes its litter from it)
    // as Stamboken writes it, without zeros before the litter's number: the paper check answers with that form
    const paperNo = paperNumber
      .trim()
      .toUpperCase()
      .replace(/(-\d\d)0+(?=\d\d$)/, "$1");
    const number =
      (resolution?.choice === "use_stamboken_number"
        ? resolution.expected_number
        : resolution
          ? paperNo
          : paper
            ? (numberCheck?.stamboken_number ??
              (paperNo.slice(-1) === String(entry.position) ? paperNo : null))
            : null) ??
      (suggestion?.suggested ?? previewNumber ?? "").slice(0, -1) +
        entry.position;
    return { entry, sexDiff, colorDiff, fateDiff, resolution, number };
  };
  // Both shown: a row that changes from one differing colour to another is another question
  const rowDetails = ({ observed_sex, observed_color }: RowAsk["entry"]) => {
    const kit = observed_sex === "male" ? "kitMale" : "kitFemale";
    const details = [observed_sex && t(`litterRoster.${kit}`), observed_color];
    const shown = details.filter(Boolean).join(", ");
    return shown && ` (${shown})`;
  };
  // What a yes to the question is for: the row with its details, the number and the form's sex and colour
  const rowKey = ({ entry, number }: RowAsk) =>
    JSON.stringify([entry, number, sex, color]);

  const handleSubmit = (resolution?: NumberResolution, rowChecked = false) => {
    if (!rowMode && !rowChecked) {
      const mismatch = rowNow(resolution);
      if (
        mismatch &&
        (mismatch.sexDiff || mismatch.colorDiff || mismatch.fateDiff) &&
        confirmedRow.current !== rowKey(mismatch)
      ) {
        setRowAsk(mismatch);
        return;
      }
    }
    approve(resolution);
    startTransition(async () => {
      await doRegister();
    });
  };

  const goOn = (after: Renumbered) =>
    startTransition(async () => {
      await doRegister(after);
    });
  // The renumber took it: the registration waits for the user to see the new number
  const positionLost = () => {
    setUnlocked(false);
    numbersChanged.current = true; // a later read of the suggestion keeps the message
    setError(t("addRabbit.conflict.positionGone"));
  };
  // From the list of what to do after a renumber, the registration goes on; otherwise back to the form
  const closeRenumber = () => {
    setRenumber({ phase: "closed" });
    if (renumber.phase !== "done") return;
    // the position the user chose; a read since the renumber may have found it taken
    const kept = approved.current?.position;
    if (kept == null || (unlocked && selectedPosition === kept))
      goOn(renumber.data.after!);
    else positionLost();
  };

  const handleRenumberConfirm = async () => {
    if (renumber.phase !== "conflict") return;
    const { data } = renumber;
    setRenumber({ phase: "renumbering", data });
    let gone = false;
    const moved = data.conflicts.find((c) => c.breeding_id === breedingId);
    const renumbered = (n: string) =>
      moved
        ? n.replace(/(-\d\d)\d+(\d)$/, `$1${moved.suggested_litter_number}$2`)
        : n;
    let result;
    try {
      // The list shown: the server renumbers only that list, or refuses (renumber_changed).
      result = await renumberLitters(
        herdId,
        data.year,
        true,
        mode,
        data.digest,
      );
    } catch {
      result = null; // dropped connection: back to the dialog with an error
    }
    // Changed since it was shown: ask about the litter again.
    const fresh =
      result?.success === false && result.errorTitle === "renumber_changed"
        ? await checkLitterOrder(herdId, data.year, false, breedingId).catch(
            () => null,
          )
        : null;
    if (result?.success || (fresh?.success && fresh.data.consistent)) {
      // the litter's number changed: the paper's check and the suggestion are read again, as after an unlock,
      // and the position the user chose stays when the litter still has it free
      const kept = approved.current?.position;
      // the row's number follows its litter; not known when someone else renumbered: a refusal brings it
      setRowNumber((n) => (result?.success ? n && renumbered(n) : null));
      setNumberCheck(null);
      setLitterVersion((v) => v + 1);
      const next = await fetchSuggestion(); // before the registration goes on: it would replace its error
      if (kept != null && next && !next.available_positions.includes(kept)) {
        // no answer (a failed or a newer read) says nothing about the position: the server checks it
        gone = true;
        positionLost();
      }
    }
    const after = { number: renumbered, given: result?.success === true };
    if (
      result?.success &&
      data.conflicts.some((c) => (c.rabbits ?? []).length > 0)
    ) {
      // registered rabbits moved: the dialog lists what to do now, and Klar goes on with the registration
      setRenumber({ phase: "done", data: { ...data, after } });
    } else if (result?.success || (fresh?.success && fresh.data.consistent)) {
      setRenumber({ phase: "closed" });
      if (!gone) goOn(after);
    } else if (fresh?.success) {
      // The new list, renumbered on the next confirm
      setRenumber({
        phase: "conflict",
        data: {
          conflicts: fresh.data.conflicts,
          mayRenumber: fresh.data.may_renumber ?? true,
          year: fresh.data.year ?? data.year,
          digest: fresh.data.digest,
        },
        error: t("addRabbit.conflict.renumberChanged"),
      });
    } else {
      setRenumber({
        phase: "conflict",
        data,
        error:
          result?.errorStatus === 403
            ? t("addRabbit.conflict.renumberManagerRequired")
            : t("addRabbit.conflict.renumberFailed"),
      });
    }
  };

  const handleRegisterAnother = () => {
    if (rowMode) {
      leave(); // the next kit's dialog takes an entry of its own
      onRegisterAnother?.();
      return;
    }
    resetForm();
    // useEffect will re-fetch suggestion since success becomes null
  };

  const handleUnlockClick = () => {
    setUnlockDialogOpen(true);
  };

  const handleUnlockConfirm = () => {
    setUnlocked(true);
    setUnlockDialogOpen(false);
  };

  const handleUnlockCancel = () => {
    setUnlockDialogOpen(false);
  };

  const handleRelock = () => {
    setUnlocked(false);
    setSelectedPosition(suggestion?.suggested_position ?? null);
  };

  const close = () => {
    resetForm();
    setMother(null);
    setFather(null);
    setBirthDate(null);
    setLitterSize("");
    setLitterSize6w("");
    onClose();
  };
  // The colour guide or card, while one is open over the form
  const colorOpen = useRef<(() => void) | null>(null);
  // Back on a phone: from a question to the form, with what was typed; from the form out
  const leave = useBackStep(() => {
    if (isPending || receiptPending || renumber.phase === "renumbering")
      return true;
    if (receiptUndo) {
      setReceiptUndo(null);
      setError(null);
    } else if (receiptCorrection) setReceiptCorrection(null);
    else if (rowAsk) setRowAsk(null);
    else if (conflict) setConflict(null);
    else if (renumber.phase === "conflict") setRenumber({ phase: "closed" });
    else if (renumber.phase === "done") closeRenumber();
    else if (unlockDialogOpen) setUnlockDialogOpen(false);
    else if (litterUnlockOpen) setLitterUnlockOpen(false);
    else if (infoAnchor) setInfoAnchor(null);
    else if (colorOpen.current) colorOpen.current();
    else {
      close();
      return false;
    }
    return true;
  });
  const handleClose = () => {
    leave();
    close();
  };

  const motherDisplay =
    breeding?.mother_name ||
    breeding?.mother ||
    mother?.name ||
    motherNumber ||
    t("pedigree.unknown");
  const fatherDisplay =
    breeding?.father_name ||
    breeding?.father ||
    father?.name ||
    fatherNumber ||
    t("pedigree.unknown");

  // "Lås upp kullnumret" (#490): a litter that exists and has a number, not from a row. Also on paper: the
  // genebank manager registers on paper in a member's herd, and only they may change it once rabbits are registered.
  const litterId = breedingId ?? suggestion?.breeding_id ?? null;
  const shownPosition =
    paper && paperNumberReady
      ? Number(paperNumber.trim().slice(-1))
      : showUnlocked && selectedPosition != null
        ? selectedPosition
        : (suggestion?.suggested_position ?? null);
  const litterPrefix =
    suggestion?.suggested &&
    suggestion.litter_number != null &&
    suggestion.suggested_position != null
      ? suggestion.suggested.slice(
          0,
          -(
            String(suggestion.litter_number).length +
            String(suggestion.suggested_position).length
          ),
        )
      : null;
  // a litter added without a certificate gets its number from the first one (L4), not from here
  const canUnlockLitter =
    !rowMode &&
    litterId != null &&
    litterPrefix != null &&
    !suggestion?.litter_number_pending;

  // With a row the title names the kit, so it is clear which one is registered
  const kit = { position: position ?? bunny?.slot_order, label: bunny?.label };
  const dialogTitle = bunny
    ? t(bunny.label ? "addRabbit.titleKitLabel" : "addRabbit.titleKit", kit)
    : success || previewNumber
      ? t("addRabbit.titleWithNumber", {
          number: success?.number ?? previewNumber,
        })
      : shortcut
        ? t("addRabbit.shortcutTitle")
        : t("addRabbit.title");

  // The photo field's error: from a refused Registrera, an upload that failed, or one the server refused
  const photoAsk =
    photo.status === "fel"
      ? photo.error
      : asked.photo && photo.status !== "klar"
        ? photo.status === "skickar"
          ? t("addRabbit.photoSending")
          : t("addRabbit.photoFirst")
        : null;
  const attestedAsk = asked.attested && !attested;
  const focusWithin = {
    "&:focus-within": { outline: "2px solid", outlineOffset: 2 },
  };
  // A visually hidden input inside its label button: the label names it, a click or a tap opens the chooser
  const fileInput = (
    props: React.InputHTMLAttributes<HTMLInputElement> & {
      ref?: React.Ref<HTMLInputElement>;
    },
  ) => (
    <input
      type="file"
      accept="image/*,.heic,.pdf"
      style={{
        position: "absolute",
        width: 1,
        height: 1,
        overflow: "hidden",
        clipPath: "inset(50%)",
      }}
      onChange={(e) => {
        pickPhoto(e.target.files?.[0]);
        e.target.value = "";
      }}
      {...props}
    />
  );

  // Renders an info icon next to a field, opens touch-friendly Popover on click
  const FieldInfo = ({
    tooltipKey,
    label,
  }: {
    tooltipKey: string;
    label: string;
  }) => (
    <IconButton
      size="small"
      onClick={(e) => setInfoAnchor({ el: e.currentTarget, key: tooltipKey })}
      aria-label={label}
      sx={{ color: "text.secondary", p: 0.25, ml: 0.5 }}
    >
      <InfoOutlinedIcon fontSize="small" />
    </IconButton>
  );

  return (
    <Dialog
      open={open}
      onClose={(_event, reason) => {
        if (reason === "backdropClick" || reason === "escapeKeyDown") return;
        handleClose();
      }}
      maxWidth="sm"
      fullWidth
      fullScreen={isMobile}
      aria-labelledby="register-rabbit-title"
    >
      <DialogTitle id="register-rabbit-title" sx={{ pr: 6 }}>
        {dialogTitle}
        {isMobile && (
          <IconButton
            onClick={handleClose}
            disabled={isPending}
            aria-label={t("addRabbit.cancel")}
            sx={{
              position: "absolute",
              right: 8,
              top: 8,
              color: "text.secondary",
            }}
          >
            <CloseIcon />
          </IconButton>
        )}
      </DialogTitle>
      <DialogContent dividers={isMobile} sx={{ pt: isMobile ? 2 : undefined }}>
        {!success && (
          <>
            {breeding ? (
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                  mb: 2.5,
                }}
              >
                <Typography
                  variant="body2"
                  sx={{
                    color: "text.secondary",
                  }}
                >
                  {t("addRabbit.litterContext", {
                    mother: motherDisplay,
                    father: fatherDisplay,
                    date: longDate(breeding.birth_date),
                  })}
                  {/* the suggestion's: it follows a change made with Lås upp kullnumret */}
                  {!firstLitter.waiting &&
                    (suggestion?.litter_number ?? breeding.litter_number) !=
                      null &&
                    ` | ${t("addRabbit.litterNumber")}: ${suggestion?.litter_number ?? breeding.litter_number}`}
                </Typography>
                <FieldInfo
                  tooltipKey="addRabbit.litterNumberTooltip"
                  label={t("addRabbit.litterNumber")}
                />
              </Box>
            ) : (
              // the notice below says where the birth goes instead
              !openMating && (
                <Typography
                  variant="body2"
                  sx={{ color: "text.secondary", mb: 2.5 }}
                >
                  {t("addRabbit.shortcutHelp")}
                </Typography>
              )
            )}

            <Divider sx={{ mb: 2.5 }} />

            {error && (
              <Alert
                ref={errorRef}
                severity="error"
                sx={{ mb: isMobile ? 3.5 : 3 }}
              >
                {explainLitter && litterOrder && error === litterOrder ? (
                  <RenumberExplanation
                    litter={explainLitter}
                    fallback={error}
                  />
                ) : (
                  error
                )}
                {existingNumber && (
                  <>
                    {" "}
                    <Link
                      href={`/stamboken/individ/${encodeURIComponent(existingNumber)}`}
                      replace // the rabbit's page takes the dialog's history entry
                      onNavigate={close}
                    >
                      {t("addRabbit.viewExisting", { number: existingNumber })}
                    </Link>
                  </>
                )}
              </Alert>
            )}
          </>
        )}

        {success ? (
          /* Success card */
          <Box sx={{ overflowWrap: "anywhere" }}>
            <Alert severity="success" sx={{ mb: 2 }}>
              {success.replayed
                ? t("addRabbit.successReplayed", { number: success.number })
                : success.name
                  ? t("addRabbit.success", {
                      name: success.name,
                      number: success.number,
                    })
                  : t("addRabbit.successNoName", { number: success.number })}
            </Alert>
            {success.certificate_error && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                {/^[a-z0-9_]+$/.test(success.certificate_error)
                  ? t("litterRoster.certificateErrorRetry")
                  : t("litterRoster.certificateError", {
                      error: success.certificate_error,
                    })}
              </Alert>
            )}
            <Button
              variant="contained"
              fullWidth={isMobile}
              disabled={receiptPending}
              onClick={canRegisterAnother ? handleRegisterAnother : handleClose}
            >
              {t(
                canRegisterAnother
                  ? "addRabbit.registerAnother"
                  : "addRabbit.done",
              )}
            </Button>
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 2, my: 2 }}>
              <Link
                href={`/stamboken/individ/${encodeURIComponent(success.number)}`}
                replace // the rabbit's page takes the dialog's history entry
                onNavigate={close} // not on a click that opens a new tab
                className="sb-link sb-link-tap"
              >
                {t("addRabbit.viewRabbit")}
              </Link>
              {success.digital_certificate && (
                <a
                  href={`${apiBase}/v2/certificates/${encodeURIComponent(success.number)}`}
                  target="_blank"
                  rel="noopener"
                  className="sb-link sb-link-tap"
                >
                  {t("addRabbit.viewCertificate")}
                </a>
              )}
            </Box>
            {success.id != null && !receiptBlocked && (
              <Box
                sx={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 1,
                  alignItems: "center",
                }}
              >
                <Typography variant="body2">
                  {t("addRabbit.wrongQuestion")}
                </Typography>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={receiptPending}
                  onClick={() => openReceipt("undo")}
                >
                  {t("individual.registration.undo")}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={receiptPending}
                  onClick={() => openReceipt("correct")}
                >
                  {t("individual.registration.correct")}
                </Button>
              </Box>
            )}
            {error && !receiptUndo && (
              <Alert severity="error" sx={{ mt: 1, overflowWrap: "anywhere" }}>
                {error}
              </Alert>
            )}
          </Box>
        ) : (
          /* Registration form, locked while the server answers: a renumber sends the same registration again.
             The error stands above it, so that a screen reader reads it at once */
          <Box
            inert={isPending}
            sx={{
              display: "flex",
              flexDirection: "column",
              gap: isMobile ? 2.5 : 2,
              pb: isMobile ? 3 : 0,
            }}
          >
            {/* Shortcut: the litter, reused or created by the API */}
            {shortcut && (
              <LocalizationProvider
                dateAdapter={AdapterDateFns}
                adapterLocale={sv}
              >
                <IndividualAutocomplete
                  label={t("breeding.mother")}
                  sex="female"
                  genebankId={genebankId}
                  herdId={herdId}
                  value={mother}
                  onChange={setMother}
                  required
                />
                <IndividualAutocomplete
                  label={t("breeding.father")}
                  sex="male"
                  genebankId={genebankId}
                  herdId={herdId}
                  value={father}
                  onChange={setFather}
                  required
                />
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
                <Box sx={{ display: "flex", gap: 2 }}>
                  <TextField
                    label={t("breeding.totalBorn")}
                    value={litterSize}
                    onChange={(e) => setLitterSize(e.target.value)}
                    type="number"
                    size="small"
                    fullWidth
                    required
                    slotProps={{ htmlInput: { min: 1 } }}
                  />
                  <TextField
                    label={t("addRabbit.litterSize6w")}
                    value={litterSize6w}
                    onChange={(e) => setLitterSize6w(e.target.value)}
                    type="number"
                    size="small"
                    fullWidth
                    required
                    slotProps={{ htmlInput: { min: 1 } }}
                  />
                </Box>
                {suggestion?.breeding_id != null && !firstLitter.waiting && (
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    {t("addRabbit.shortcutLitterFound", {
                      number: suggestion.litter_number,
                    })}
                  </Typography>
                )}
                {openMating && (
                  <Alert severity="info">
                    {t("addRabbit.shortcutMatingFound", {
                      date: longDate(openMating.breed_date),
                    })}
                  </Alert>
                )}
              </LocalizationProvider>
            )}

            {firstLitter.field}

            {/* Individual number (locked or unlocked) */}
            {(rowMode
              ? !!previewNumber
              : suggestion &&
                suggestion.can_register &&
                !firstLitter.waiting &&
                (!paper || previewNumber)) && (
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1.5,
                  px: 1.5,
                  py: 1,
                  borderRadius: 1,
                  bgcolor: "action.hover",
                  border: 1,
                  borderColor: "divider",
                }}
              >
                <Typography
                  variant="caption"
                  sx={{
                    color: "text.secondary",
                    textTransform: "uppercase",
                    letterSpacing: 0.5,
                  }}
                >
                  {t("addRabbit.individualNumber")}
                </Typography>
                <Typography
                  variant="body1"
                  sx={{
                    fontFamily: "monospace",
                    fontWeight: 600,
                    flexShrink: 0,
                  }}
                >
                  {showUnlocked && previewNumber
                    ? previewNumber.slice(0, -1)
                    : previewNumber}
                </Typography>
                {showUnlocked && suggestion && (
                  <FormControl size="small" sx={{ minWidth: 80 }}>
                    <Select
                      value={selectedPosition ?? ""}
                      onChange={(e) =>
                        setSelectedPosition(Number(e.target.value))
                      }
                      sx={{
                        fontFamily: "monospace",
                        fontWeight: 600,
                        "& .MuiSelect-select": { py: 0.5 },
                      }}
                      aria-label={t("addRabbit.positionLabel")}
                    >
                      {suggestion.available_positions.map((pos) => (
                        <MenuItem
                          key={pos}
                          value={pos}
                          sx={{ fontFamily: "monospace" }}
                        >
                          {pos}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                )}
                <Box sx={{ flexGrow: 1 }} />
                {!paper && !rowMode && (
                  <Tooltip
                    title={
                      unlocked
                        ? t("addRabbit.individualNumberLock")
                        : t("addRabbit.individualNumberUnlock")
                    }
                    arrow
                  >
                    <IconButton
                      onClick={unlocked ? handleRelock : handleUnlockClick}
                      size="small"
                      aria-label={
                        unlocked
                          ? t("addRabbit.individualNumberLock")
                          : t("addRabbit.individualNumberUnlock")
                      }
                    >
                      {unlocked ? (
                        <LockOpenIcon fontSize="small" />
                      ) : (
                        <LockIcon fontSize="small" />
                      )}
                    </IconButton>
                  </Tooltip>
                )}
              </Box>
            )}

            {canUnlockLitter && suggestion?.can_register && (
              <Button
                variant="text"
                size="small"
                startIcon={<LockIcon fontSize="small" />}
                onClick={() => setLitterUnlockOpen(true)}
                sx={{ alignSelf: "flex-start", mt: -1 }}
              >
                {t("addRabbit.litterUnlock")}
              </Button>
            )}

            {/* Capacity warning if litter is full */}
            {suggestion && !suggestion.can_register && !isLoadingSuggestion && (
              <Alert severity="warning">
                {suggestion.limited_by === "litter_size"
                  ? t("addRabbit.errorLitterSize")
                  : t("addRabbit.errorMaxReached")}
              </Alert>
            )}

            {/* Sex */}
            <FormControl size="small" fullWidth required>
              <InputLabel id={sexLabelId}>{t("addRabbit.sex")}</InputLabel>
              <Select
                labelId={sexLabelId}
                value={sex}
                onChange={(e) => setSex(e.target.value)}
                label={t("addRabbit.sex")}
              >
                <MenuItem value="female">{t("addRabbit.sexFemale")}</MenuItem>
                <MenuItem value="male">{t("addRabbit.sexMale")}</MenuItem>
              </Select>
            </FormControl>

            {/* Color */}
            <Box
              sx={{
                display: "flex",
                alignItems: "flex-start",
              }}
            >
              <ColorPicker
                options={colorOptions}
                loading={colorsLoading}
                value={color}
                onChange={setColor}
                genebank={
                  herdId.startsWith("M") ? "Mellerudskanin" : "Gotlandskanin"
                }
                label={t("addRabbit.color")}
                required
                onDialogOpen={(close) => {
                  colorOpen.current = close;
                }}
              />
              <FieldInfo
                tooltipKey="addRabbit.colorTooltip"
                label={t("addRabbit.color")}
              />
            </Box>

            {/* Name */}
            <TextField
              label={t("addRabbit.name")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              size="small"
              fullWidth
            />

            {/* Color note */}
            <TextField
              label={t("addRabbit.colorNote")}
              value={colorNote}
              onChange={(e) => setColorNote(e.target.value)}
              size="small"
              fullWidth
            />

            {/* Eye color */}
            <TextField
              label={t("addRabbit.eyeColor")}
              value={eyeColor}
              onChange={(e) => setEyeColor(e.target.value)}
              size="small"
              fullWidth
            />

            {/* Claw color */}
            <TextField
              label={t("addRabbit.clawColor")}
              value={clawColor}
              onChange={(e) => setClawColor(e.target.value)}
              size="small"
              fullWidth
            />

            {/* Belly color */}
            <TextField
              label={t("addRabbit.bellyColor")}
              value={bellyColor}
              onChange={(e) => setBellyColor(e.target.value)}
              size="small"
              fullWidth
            />

            {/* Coat: Normal or Rex */}
            <CoatChoice rex={rex} onChange={setRex} />

            {/* Hair notes */}
            <TextField
              label={t("addRabbit.hairNotes")}
              value={hairNotes}
              onChange={(e) => setHairNotes(e.target.value)}
              size="small"
              fullWidth
            />

            {/* Count born: the litter has none yet, and the registration saves it */}
            {needsBorn && (
              <TextField
                label={t("breeding.totalBorn")}
                value={litterSize}
                onChange={(e) => setLitterSize(e.target.value)}
                type="number"
                size="small"
                fullWidth
                required
                slotProps={{ htmlInput: { min: 1 } }}
              />
            )}

            {/* Litter size 6w: missing, or preliminary until the certificate confirms it */}
            {needsCount && (
              <Box
                sx={{
                  display: "flex",
                  alignItems: "flex-start",
                }}
              >
                <TextField
                  label={t("addRabbit.litterSize6w")}
                  helperText={t("addRabbit.errorLitterSize6wRequired")}
                  value={litterSize6w}
                  onChange={(e) => setLitterSize6w(e.target.value)}
                  type="number"
                  size="small"
                  fullWidth
                  required
                  slotProps={{
                    htmlInput: { min: 0 },
                  }}
                />
                <FieldInfo
                  tooltipKey="addRabbit.litterSize6wTooltip"
                  label={t("addRabbit.litterSize6w")}
                />
              </Box>
            )}

            {/* Certificate type */}
            <Box>
              <Box
                sx={{
                  display: "flex",
                  alignItems: "flex-start",
                }}
              >
                <FormControl size="small" fullWidth required>
                  <InputLabel id={certificateLabelId}>
                    {t("addRabbit.certificate")}
                  </InputLabel>
                  <Select
                    labelId={certificateLabelId}
                    value={certificateType}
                    onChange={(e) => {
                      setCertificateType(e.target.value as "paper" | "digital");
                      if (e.target.value !== "paper") {
                        resetPhoto();
                        // it stops a digital registration, and a try on paper cleared the text that says so
                        if (litterOrder) setError(litterOrder);
                      }
                    }}
                    label={t("addRabbit.certificate")}
                  >
                    <MenuItem
                      value="paper"
                      disabled={!canIssueCertificate && !litterOrder}
                    >
                      {t("addRabbit.certificatePaper")}
                    </MenuItem>
                    <MenuItem
                      value="digital"
                      disabled={!canIssueCertificate || !mayAttest}
                    >
                      {t("addRabbit.certificateDigital")}
                    </MenuItem>
                  </Select>
                </FormControl>
                <FieldInfo
                  tooltipKey="addRabbit.certificateTooltip"
                  label={t("addRabbit.certificate")}
                />
              </Box>
              {certificateType === "digital" && (
                <Typography
                  variant="caption"
                  sx={{
                    color: "text.secondary",
                    display: "block",
                    mt: 0.5,
                    ml: 1.5,
                  }}
                >
                  {t("addRabbit.certificateAttester")}
                </Typography>
              )}
              {certificateType === "digital" && <CheckPageNameHint />}
              {!mayAttest && (
                <Typography
                  variant="caption"
                  sx={{
                    color: "text.secondary",
                    display: "block",
                    mt: 0.5,
                    ml: 1.5,
                  }}
                >
                  {inHerd
                    ? t("addRabbit.certificateNoName")
                    : t("addRabbit.certificateNotAttester")}
                </Typography>
              )}
              {suggestion && !canIssueCertificate && (
                <Typography
                  variant="caption"
                  sx={{
                    color: "text.secondary",
                    display: "block",
                    mt: 0.5,
                    ml: 1.5,
                  }}
                >
                  {suggestion.certificate_blocked_reason ===
                  "litter_size6w_required"
                    ? t("addRabbit.errorLitterSize6wRequired")
                    : t("addRabbit.certificateQuotaFull", {
                        mother: motherDisplay,
                        father: fatherDisplay,
                        date: longDate(breeding?.birth_date ?? birthDateIso),
                        n: suggestion.certified_max_count,
                      })}
                </Typography>
              )}
            </Box>

            {/* Paper certificate number */}
            {certificateType === "paper" && (
              <Box
                sx={{
                  display: "flex",
                  alignItems: "flex-start",
                }}
              >
                <TextField
                  label={t("addRabbit.paperCertificateNumber")}
                  value={paperCertificate}
                  onChange={(e) => setPaperCertificate(e.target.value)}
                  size="small"
                  fullWidth
                  required
                />
                <FieldInfo
                  tooltipKey="addRabbit.paperCertificateNumberTooltip"
                  label={t("addRabbit.paperCertificateNumber")}
                />
              </Box>
            )}
            {certificateType === "paper" && (
              <PaperNumberBoxes
                // the herd at the birth is in the server's suggestion; a mother who has moved since is elsewhere now
                prefix={
                  litterYear
                    ? `${suggestion?.suggested?.split("-")[0] ?? litterHerd}-${litterYear}`
                    : null
                }
                value={paperNumber}
                onChange={(number) => {
                  setPaperNumber(number);
                  setNumberCheck(null); // the check of the previous text
                  setNumberRefusal(null);
                }}
                error={
                  numberRefusal ??
                  (bareCertificateNumber
                    ? t("numberConflict.isCertificateNumber")
                    : null)
                }
                note={<NumberVerdict check={numberCheck} typed={paperNumber} />}
              />
            )}

            {/* #463: the photo of the paper certificate, checked by the genebank manager, and the member's tick */}
            {needsPhoto && (
              <Box>
                {photo.status === "klar" && photoFile ? (
                  <Box
                    sx={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 1.5,
                      alignItems: "flex-end",
                    }}
                  >
                    <PhotoThumb file={photoFile} />
                    <Button
                      variant="outlined"
                      component="label"
                      sx={focusWithin}
                    >
                      {t("addRabbit.photoChange")}
                      {fileInput({})}
                    </Button>
                  </Box>
                ) : (
                  <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
                    <Button
                      variant="contained"
                      component="label"
                      sx={{ flex: "1 1 12em", ...focusWithin }}
                    >
                      {t("addRabbit.photoTake")}
                      {/* the camera at once on a phone; a computer gets its file chooser */}
                      {fileInput({
                        ref: photoInput,
                        accept: "image/*",
                        capture: "environment",
                        "aria-invalid": photoAsk !== null,
                        "aria-describedby": photoAsk ? "photo-ask" : undefined,
                      })}
                    </Button>
                    <Button
                      variant="outlined"
                      component="label"
                      sx={{ flex: "1 1 12em", ...focusWithin }}
                    >
                      {t("addRabbit.photoChoose")}
                      {fileInput({})}
                    </Button>
                  </Box>
                )}
                {photo.status === "skickar" && (
                  <LinearProgress
                    aria-label={t("addRabbit.photoUploading")}
                    sx={{ mt: 1 }}
                  />
                )}
                {photo.status === "klar" && (
                  <Typography
                    variant="caption"
                    role="status"
                    sx={{ color: "text.secondary", display: "block", mt: 0.5 }}
                  >
                    {t("addRabbit.photoDone")}
                  </Typography>
                )}
                {photoAsk && (
                  <FormHelperText id="photo-ask" error role="alert">
                    {photoAsk}
                  </FormHelperText>
                )}
                <Typography
                  variant="caption"
                  sx={{ color: "text.secondary", display: "block", mt: 0.5 }}
                >
                  {t("addRabbit.photoNote")}
                </Typography>
                <FormControlLabel
                  sx={{ mt: 1, alignItems: "flex-start" }}
                  control={
                    <Checkbox
                      checked={attested}
                      onChange={(e) => setAttested(e.target.checked)}
                      slotProps={{
                        input: {
                          ref: attestedInput,
                          "aria-describedby": attestedAsk
                            ? "attested-ask"
                            : undefined,
                        },
                      }}
                    />
                  }
                  label={t("addRabbit.attested")}
                />
                {attestedAsk && (
                  <FormHelperText id="attested-ask" error role="alert">
                    {t("addRabbit.attestedFirst")}
                  </FormHelperText>
                )}
                <TextField
                  label={t("addRabbit.mismatch")}
                  value={mismatch}
                  onChange={(e) => setMismatch(e.target.value)}
                  helperText={t("addRabbit.mismatchHelp")}
                  multiline
                  minRows={2}
                  slotProps={{ htmlInput: { maxLength: 500 } }}
                  size="small"
                  fullWidth
                  sx={{ mt: 1.5 }}
                />
              </Box>
            )}
            {markDead.offer && (
              <Box sx={{ mt: 2 }}>
                <MarkDead
                  offer={markDead.offer}
                  chosen={markDead.chosen}
                  onChange={markDead.setChosen}
                  disabled={isPending}
                  button={t(
                    openMating ? "addRabbit.saveWithBirth" : "addRabbit.save",
                  )}
                />
              </Box>
            )}
          </Box>
        )}
      </DialogContent>

      {!success && (
        <DialogActions
          sx={
            isMobile
              ? {
                  position: "sticky",
                  bottom: 0,
                  bgcolor: "background.paper",
                  borderTop: 1,
                  borderColor: "divider",
                  boxShadow: "0 -2px 8px rgba(0,0,0,0.06)",
                  py: 1.5,
                  px: 2,
                  gap: 1,
                }
              : undefined
          }
        >
          <Button
            onClick={handleClose}
            disabled={isPending}
            fullWidth={isMobile}
            size={isMobile ? "large" : "medium"}
          >
            {t("addRabbit.cancel")}
          </Button>
          <Button
            onClick={() =>
              unread ? readAgain() : photoAndTickReady() && handleSubmit()
            }
            variant="contained"
            disabled={
              isPending ||
              (!unread &&
                (firstLitter.waiting ||
                  !markDead.ready ||
                  !color ||
                  !sex ||
                  (!rowMode &&
                    // a lost answer is retried even when the litter now looks full or out of certificates; the father and
                    // the loaded suggestion are still needed
                    !(pendingKey
                      ? !!suggestion && (!shortcut || !!fatherNumber)
                      : suggestion?.can_register && canIssueCertificate) &&
                    !(litterOrder && paper)) ||
                  (shortcut && (!litterSize || !litterSize6w)) ||
                  (needsCount && !litterSize6w) ||
                  (needsBorn && !bornOk) ||
                  (paper && (!paperCertificate || !paperNumberReady)) ||
                  (showUnlocked && selectedPosition == null)))
            }
            fullWidth={isMobile}
            size={isMobile ? "large" : "medium"}
          >
            {isPending
              ? t("addRabbit.saving")
              : unread
                ? t("common.retry")
                : openMating
                  ? t("addRabbit.saveWithBirth")
                  : t("addRabbit.save")}
          </Button>
        </DialogActions>
      )}
      {success && canRegisterAnother && (
        <DialogActions>
          <Button onClick={handleClose} disabled={receiptPending}>
            {t("common.close")}
          </Button>
        </DialogActions>
      )}

      {receiptCorrection && receiptCorrection.individualId === success?.id && (
        <CorrectRegistrationDialog
          correct={receiptCorrection}
          onSaved={close}
          onClose={() => setReceiptCorrection(null)}
        />
      )}
      {receiptUndo && success && (
        <UndoRegistrationDialog
          open
          number={success.number}
          individualId={success.id}
          status={{
            ...receiptUndo,
            currentCertificateNumber: success.certificate_error
              ? null
              : success.digital_certificate,
          }}
          busy={isPending}
          error={error}
          onClose={() => {
            setReceiptUndo(null);
            setError(null);
          }}
          onConfirm={(reason) =>
            startTransition(async () => {
              const { undoRegistration } = await import(
                "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions"
              );
              const result = await undoRegistration(
                success.id,
                { number: success.number, reason },
                mode,
              ).catch(netFailed);
              if (!result.success)
                setError(
                  result.error === "unexpected_error"
                    ? t("individual.registration.failed")
                    : result.error,
                );
            })
          }
        />
      )}
      {conflict && (
        <NumberConflictDialog
          check={conflict}
          litter={explainLitter}
          isSaving={isPending}
          onUseStambokenNumber={() =>
            handleSubmit({
              expected_number: conflict.stamboken_number,
              choice: "use_stamboken_number",
            })
          }
          onClose={() => setConflict(null)}
        />
      )}

      {/* Litter numbering conflict: renumber, then register again */}
      {renumber.phase !== "closed" && (
        <LitterNumberConflictDialog
          open
          conflicts={renumber.data.conflicts}
          year={renumber.data.year}
          herd={herdId}
          mayRenumber={renumber.data.mayRenumber}
          onConfirm={handleRenumberConfirm}
          onClose={closeRenumber}
          {...renumberView(renumber)}
        />
      )}

      {/* Unlock confirmation sub-dialog */}
      <Dialog
        open={unlockDialogOpen}
        onClose={handleUnlockCancel}
        aria-labelledby="unlock-individual-number-title"
      >
        <DialogTitle id="unlock-individual-number-title">
          {t("addRabbit.unlockTitle")}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t("addRabbit.unlockBody", {
              number: suggestion?.suggested ?? "?",
            })}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleUnlockCancel} variant="contained">
            {t("addRabbit.unlockCancel", {
              number: suggestion?.suggested ?? "?",
            })}
          </Button>
          <Button onClick={handleUnlockConfirm} color="warning">
            {t("addRabbit.unlockConfirm")}
          </Button>
        </DialogActions>
      </Dialog>

      {litterUnlockOpen && litterId != null && litterPrefix != null && (
        <LitterNumberUnlockDialog
          breedingId={litterId}
          prefix={litterPrefix}
          position={shownPosition}
          onChanged={async () => {
            setLitterUnlockOpen(false);
            setNumberCheck(null);
            setLitterVersion((v) => v + 1);
            await fetchSuggestion(); // keeps the position the user chose while the litter has it free
          }}
          onClose={() => setLitterUnlockOpen(false)}
        />
      )}

      {/* Another row's details: Registrera ändå replaces its sex and colour */}
      {rowAsk && (
        <Dialog
          open
          onClose={() => setRowAsk(null)}
          aria-labelledby="row-ask-title"
        >
          <DialogTitle id="row-ask-title">
            {t("addRabbit.rowTitle")}
          </DialogTitle>
          <DialogContent>
            <DialogContentText>
              {t("addRabbit.rowHolds", {
                number: rowAsk.number,
                row: rowAsk.entry.row,
                kit: rowAsk.entry.label || t("addRabbit.rowKit"),
                details: rowDetails(rowAsk.entry),
              })}
            </DialogContentText>
            {rowAsk.sexDiff && (
              <DialogContentText>
                {t(
                  sex === "male"
                    ? "addRabbit.rowSexMale"
                    : "addRabbit.rowSexFemale",
                )}
              </DialogContentText>
            )}
            {rowAsk.colorDiff && (
              <DialogContentText>
                {t("addRabbit.rowColor", { color })}
              </DialogContentText>
            )}
            {rowAsk.fateDiff && (
              <DialogContentText>
                {t("addRabbit.rowFate", {
                  row: rowAsk.entry.row,
                  // "Behålls oreg." ends in a full stop, and so does the sentence
                  fate: t(`bunny.fate.${rowAsk.entry.fate}`)
                    .toLowerCase()
                    .replace(/\.$/, ""),
                })}
              </DialogContentText>
            )}
            <DialogContentText>
              {t("addRabbit.rowReplace", { row: rowAsk.entry.row })}
            </DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setRowAsk(null)} variant="outlined">
              {t("addRabbit.cancel")}
            </Button>
            <Button
              variant="contained"
              onClick={() => {
                const { resolution } = rowAsk;
                const now = rowNow(resolution);
                if (!now || rowKey(now) !== rowKey(rowAsk)) {
                  // the answer was for the row and number shown (#548): back to the form, which shows the number now
                  setRowAsk(null);
                  setConflict(null);
                  numbersChanged.current = true; // a later read of the suggestion keeps the message
                  if (suggestion || !error) setError(t("addRabbit.rowChanged"));
                  return;
                }
                confirmedRow.current = rowKey(rowAsk);
                setRowAsk(null);
                handleSubmit(resolution, true);
              }}
            >
              {t("addRabbit.rowYes")}
            </Button>
          </DialogActions>
        </Dialog>
      )}

      {/* Global info-popover for per-field help texts */}
      <Popover
        open={Boolean(infoAnchor)}
        anchorEl={infoAnchor?.el}
        onClose={() => setInfoAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        <Box sx={{ p: 2, maxWidth: 320 }}>
          <Typography variant="body2">
            {infoAnchor ? t(infoAnchor.key) : ""}
          </Typography>
        </Box>
      </Popover>
    </Dialog>
  );
}

function CorrectRegistrationDialog({
  correct,
  onClose,
  onSaved = onClose,
}: {
  correct: RegistrationCorrection;
  onSaved?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const mode = useMode();
  const fullScreen = useMediaQuery(useTheme().breakpoints.down("sm"));
  const [{ busy, dirty }, setState] = useState({ busy: false, dirty: false });
  return (
    <BackDialog
      open
      busy={busy}
      dirty={dirty}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      fullScreen={fullScreen}
      aria-labelledby="correct-registration-title"
    >
      <DialogTitle id="correct-registration-title">
        {t("individual.registration.correctTitle")}
      </DialogTitle>
      <RegistrationCorrectionForm
        onState={setState}
        correct={correct}
        onClose={onClose}
        onSave={async (body) => {
          const result = await correctRegistration(
            correct.individualId,
            body,
            mode,
          );
          if (result.success) {
            const page = (number: string) =>
              `/stamboken/individ/${encodeURIComponent(number)}`;
            // the rabbit's own page is replaced; from a receipt, the page under it stays
            const own = window.location.pathname === page(correct.number);
            afterBackStep(() =>
              router[own ? "replace" : "push"](page(result.number)),
            );
            onSaved();
          }
          return result;
        }}
      />
    </BackDialog>
  );
}

const correctionTextFields = [
  ["color_note", "addRabbit.colorNote"],
  ["eye_color", "addRabbit.eyeColor"],
  ["claw_color", "addRabbit.clawColor"],
  ["belly_color", "addRabbit.bellyColor"],
  ["hair_notes", "addRabbit.hairNotes"],
] as const;

const hint = { margin: "calc(-1 * var(--sb-s-2)) 0 0" };
const footerLine = { flexBasis: "100%", textAlign: "right" as const };
// a grid item stretches; these buttons keep their own width
const leftButton = { justifySelf: "start" } as const;

export function RegistrationCorrectionForm({
  correct,
  onSave,
  onTrial,
  onClose,
  onState,
  optionalReason,
}: {
  correct: RegistrationCorrection;
  onSave: (
    body: CorrectionBody,
  ) => Promise<
    | { success: true }
    | { success: false; error: string; numberCheck?: NumberCheck }
  >;
  /** In the inbox only the document grant can preview a correction. */
  onTrial?: (body: CorrectionBody) => Promise<string[] | null>;
  onClose: () => void;
  /** For the dialog around the form: a save on its way, and an unsaved change (#689). */
  onState?: (state: { busy: boolean; dirty: boolean }) => void;
  optionalReason?: boolean;
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const herd = correct.number.split("-")[0];
  const [colors, setColors] = useState<ColorOption[]>([]);
  useEffect(() => {
    let current = true;
    getColors()
      .then((all) => {
        if (current) setColors(colorsFor(all, undefined, herd));
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [herd]);
  // A refresh while editing must not replace the snapshot Flask compares under its lock.
  const [shown] = useState(correct.values);
  const [values, setValues] = useState(shown);
  const detailsId = useId();
  const [showDetails, setShowDetails] = useState(() =>
    correctionTextFields.some(([key]) => !!shown[key]),
  );
  const [editLitter, setEditLitter] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [conflict, setConflict] = useState<NumberCheck | null>(null);
  const [suggestion, setSuggestion] =
    useState<IndividualNumberSuggestion | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  // after the save settles: the layout can still move while it runs
  useEffect(() => {
    if (error && !busy)
      errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [error, busy]);
  const [paperPreview, setPaperPreview] = useState<{
    key: string;
    number: string | null;
  } | null>(null);
  const [trial, setTrial] = useState<string[] | null>(null);
  const dirty =
    reason.trim() !== "" || JSON.stringify(values) !== JSON.stringify(shown);
  useEffect(() => onState?.({ busy, dirty }), [onState, busy, dirty]);
  const body = React.useMemo(
    (): CorrectionBody => ({
      shown,
      values,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    }),
    [shown, values, reason],
  );
  const { breeding_id, bunny_id, paper_number, paper_certificate } = values;
  const { individualId } = correct;
  const paper = values.certificate_type === "paper";
  const set = <K extends keyof CorrectionValues>(
    key: K,
    value: CorrectionValues[K],
  ) => setValues((v) => ({ ...v, [key]: value }));

  useEffect(() => {
    if (onTrial) return;
    let active = true;
    suggestIndividualNumber(breeding_id, undefined, individualId)
      .then((result) => {
        if (!active) return;
        if (!result.success) {
          setError(
            result.error === "unexpected_error"
              ? t("individual.registration.loadFailed")
              : result.error,
          );
          return;
        }
        const data = result.data;
        setSuggestion(data);
        const position = data.suggested_position;
        if (breeding_id !== shown.breeding_id && position != null) {
          setValues((v) => ({
            ...v,
            position,
            bunny_id:
              data.rows?.find((row) => row.position === position)?.id ?? null,
          }));
        }
      })
      .catch(() => {
        if (active) setError(t("individual.registration.loadFailed"));
      });
    return () => {
      active = false;
    };
  }, [breeding_id, individualId, shown, onTrial, t]);

  const ownLitter = breeding_id === shown.breeding_id;
  const rows = (suggestion?.rows ?? []).filter((row) =>
    ownLitter && row.id === shown.bunny_id
      ? row.position === shown.position
      : row.fate === "undecided",
  );
  const hasRoster = suggestion?.has_roster ?? !!suggestion?.rows?.length;
  const positions = new Set(
    hasRoster
      ? rows.map((row) => row.position)
      : suggestion?.available_positions,
  );
  if (ownLitter) positions.add(shown.position);
  const paperPosition =
    ownLitter && bunny_id == null && values.position !== shown.position
      ? values.position
      : undefined;
  const previewKey = JSON.stringify([
    breeding_id,
    bunny_id,
    paperPosition,
    paper_number,
    paper_certificate,
  ]);
  useEffect(() => {
    if (onTrial || !paper || !paper_number || !PAPER_NUMBER.test(paper_number))
      return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await checkIndividualNumber(
          {
            breeding_id,
            individual_id: individualId,
            ...(bunny_id == null ? {} : { bunny_id }),
            position: paperPosition,
            paper_number,
            paper_certificate: paper_certificate ?? undefined,
          },
          mode,
        );
        if (active) {
          setPaperPreview(
            result.success
              ? { key: previewKey, number: result.data.stamboken_number }
              : null,
          );
          if (!result.success)
            setError(
              result.error === "unexpected_error"
                ? t("individual.registration.previewFailed")
                : result.error,
            );
        }
      } catch {
        if (active) setPaperPreview(null);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      active = false;
    };
  }, [
    onTrial,
    paper,
    paper_number,
    paper_certificate,
    previewKey,
    paperPosition,
    breeding_id,
    bunny_id,
    individualId,
    mode,
    t,
  ]);

  const invalidPaperNumber =
    paper && !!paper_number && !PAPER_NUMBER.test(paper_number);
  const missingCount =
    suggestion?.certificate_blocked_reason === "litter_size6w_required";
  // read: while the suggestion loads, nothing is said yet
  const litterBlocked =
    !onTrial &&
    !!suggestion &&
    (!suggestion.can_register ||
      !positions.has(values.position) ||
      (!suggestion.can_issue_certificate && !missingCount));
  const complete =
    !!values.sex &&
    !!values.color &&
    (!paper ||
      (!!paper_certificate?.trim() && !!paper_number && !invalidPaperNumber)) &&
    (!correct.needsReason || !!reason.trim()) &&
    (onTrial
      ? !!values.litter_size && !!values.litter_size6w
      : !!suggestion &&
        !litterBlocked &&
        (!missingCount || !!values.litter_size6w));
  useEffect(() => {
    if (!onTrial || !complete) return;
    let active = true;
    const timer = setTimeout(async () => {
      const lines = await onTrial(body).catch(() => null);
      if (active)
        setTrial(lines ?? [t("individual.registration.previewFailed")]);
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [body, onTrial, complete, t]);

  const submit = (resolution?: NumberResolution) =>
    start(async () => {
      setError(null);
      const expected = suggestion?.suggested;
      const result = await onSave({
        ...body,
        values: {
          ...values,
          ...(!paper && suggestion ? { expected_row: bunny_id ?? 0 } : {}),
          ...(!paper && expected
            ? { expected_number: expected.slice(0, -1) + values.position }
            : {}),
          ...(resolution ? { resolution } : {}),
        },
      }).catch(() => ({ success: false as const, error: "unexpected_error" }));
      if (!result.success) {
        setConflict(
          "numberCheck" in result ? (result.numberCheck ?? null) : null,
        );
        setError(
          result.error === "unexpected_error"
            ? t("individual.registration.saveFailed")
            : result.error,
        );
      }
    });
  const selectedLitter = correct.litters.find(
    (litter) => litter.id === breeding_id,
  );
  const knownCount = (field: "litter_size" | "litter_size6w") =>
    ownLitter
      ? shown[field]
      : field === "litter_size6w" && selectedLitter?.litter_size6w_preliminary
        ? null
        : selectedLitter?.[field];
  const selectLitter = (id: number) => {
    const litter = correct.litters.find((l) => l.id === id);
    if (!litter) return;
    // the same litter is not fetched again: its load error must stay
    if (id !== breeding_id) {
      setError(null);
      setSuggestion(null);
      setPaperPreview(null);
    }
    setValues((v) => ({
      ...v,
      breeding_id: id,
      position: id === shown.breeding_id ? shown.position : 1,
      bunny_id: id === shown.breeding_id ? shown.bunny_id : null,
      // In the inbox the counts are what the paper says. The trial compares them with the target litter.
      ...(!onTrial &&
        id !== breeding_id && {
          litter_size:
            id === shown.breeding_id
              ? shown.litter_size
              : (litter.litter_size ?? null),
          litter_size6w:
            id === shown.breeding_id
              ? shown.litter_size6w
              : litter.litter_size6w_preliminary
                ? null
                : (litter.litter_size6w ?? null),
        }),
    }));
  };
  const sameRow =
    ownLitter &&
    values.position === shown.position &&
    bunny_id === shown.bunny_id;
  const mustShowLitter =
    !!onTrial ||
    !!error ||
    litterBlocked ||
    invalidPaperNumber ||
    (missingCount && !values.litter_size6w);
  const showLitter = editLitter || !sameRow || mustShowLitter;
  const sameNumber =
    sameRow &&
    paper_number === shown.paper_number &&
    paper_certificate === shown.paper_certificate;
  const litterDetails = {
    mother:
      selectedLitter?.mother_name ||
      selectedLitter?.mother ||
      t("pedigree.unknown"),
    father:
      selectedLitter?.father_name ||
      selectedLitter?.father ||
      t("pedigree.unknown"),
    date: longDate(selectedLitter?.birth_date),
  };
  const showPositions = !onTrial && (ownLitter || !paper || hasRoster);
  const previewNumber =
    paper && paperPreview?.key === previewKey ? paperPreview.number : null;
  const suggestedNumber =
    paper && suggestion?.litter_number_pending
      ? previewNumber
      : suggestion?.suggested;
  const numberAt = (pos: number) =>
    ownLitter && pos === shown.position
      ? shown.number
      : suggestedNumber && suggestedNumber.slice(0, -1) + pos;
  const newNumber = sameNumber
    ? shown.number
    : showPositions &&
        (!previewNumber || paper_number === shown.paper_number) &&
        positions.has(values.position) &&
        (bunny_id != null || !paper || paperPosition != null)
      ? numberAt(values.position)
      : previewNumber;
  return (
    <form
      style={{
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        minWidth: 0,
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (complete && !busy) submit();
      }}
      onChange={() => {
        setTrial(null);
        if (onTrial) setError(null);
      }}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr)",
          gap: "var(--sb-s-3)",
          padding: onTrial ? undefined : "var(--sb-s-5)",
          minWidth: 0,
          overflowY: "auto",
          overflowWrap: "anywhere",
        }}
      >
        <p>{t("individual.registration.intro")}</p>
        <label className="sb-label">
          {t("addRabbit.sex")}
          <select
            className="sb-input"
            required
            value={values.sex ?? ""}
            onChange={(e) => set("sex", e.target.value)}
          >
            <option value="" disabled />
            <option value="female">{t("addRabbit.sexFemale")}</option>
            <option value="male">{t("addRabbit.sexMale")}</option>
          </select>
        </label>
        <ColorPicker
          options={colors}
          value={values.color ?? ""}
          onChange={(name) => set("color", name)}
          genebank={herd.startsWith("M") ? "Mellerudskanin" : "Gotlandskanin"}
          label={t("addRabbit.color")}
          required
        />
        <label className="sb-label">
          {t("addRabbit.name")}
          <input
            className="sb-input"
            value={values.name ?? ""}
            onChange={(e) => set("name", e.target.value || null)}
          />
        </label>
        <label className="sb-label">
          {t("coat.label")}
          <select
            className="sb-input"
            value={values.rex ? "rex" : "normal"}
            onChange={(e) => set("rex", e.target.value === "rex")}
          >
            <option value="normal">{t("coat.normal")}</option>
            <option value="rex">{t("coat.rex")}</option>
          </select>
        </label>
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          style={leftButton}
          aria-expanded={showDetails}
          aria-controls={detailsId}
          onClick={() => setShowDetails(!showDetails)}
        >
          {t(
            showDetails
              ? "individual.registration.fewerDetails"
              : "individual.registration.moreDetails",
          )}
        </button>
        <p className="sb-meta" style={hint}>
          {t("individual.registration.detailsHelp")}
        </p>
        <div id={detailsId} style={{ display: "contents" }}>
          {showDetails &&
            correctionTextFields.map(([key, label]) => (
              <label key={key} className="sb-label">
                {t(label)}
                <input
                  className="sb-input"
                  value={values[key] ?? ""}
                  onChange={(e) => set(key, e.target.value || null)}
                />
              </label>
            ))}
        </div>
        <h3>{t("individual.registration.litterCounts")}</h3>
        {(["litter_size", "litter_size6w"] as const).map((key) => (
          <label key={key} className="sb-label">
            {t(
              key === "litter_size"
                ? "breeding.totalBorn"
                : "addRabbit.litterSize6w",
            )}
            <input
              className="sb-input"
              type="number"
              min={1}
              required
              readOnly={!onTrial && knownCount(key) != null}
              value={values[key] ?? ""}
              onChange={(e) =>
                set(key, e.target.value ? Number(e.target.value) : null)
              }
            />
          </label>
        ))}
        <h3>{t("individual.registration.litterAndRow")}</h3>
        {!onTrial && !suggestion && !error && (
          <p role="status">{t("common.loading")}</p>
        )}
        {!showLitter && (
          <p>
            {t("individual.registration.currentLitterAndRow", {
              ...litterDetails,
              number: shown.number,
            })}
          </p>
        )}
        {!showLitter && (
          <>
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              style={leftButton}
              aria-expanded={false}
              onClick={() => setEditLitter(true)}
            >
              {t("individual.registration.changeRowOrLitter")}
            </button>
            <p className="sb-meta" style={hint}>
              {t("individual.registration.changeRowOrLitterHelp")}
            </p>
          </>
        )}
        {showLitter && (
          <>
            <label className="sb-label">
              {t("individual.registration.litter")}
              <select
                className="sb-input"
                aria-describedby="correct-litter-help"
                value={breeding_id}
                onChange={(e) => selectLitter(Number(e.target.value))}
              >
                {correct.litters
                  .filter((l) => l.birth_date)
                  .sort((a, b) => b.birth_date!.localeCompare(a.birth_date!))
                  .map((l) => {
                    const closed =
                      l.id !== shown.breeding_id && l.registration_closed;
                    return (
                      <option key={l.id} value={l.id} disabled={!!closed}>
                        {[
                          l.birth_date,
                          l.litter_number != null &&
                            t("breeding.litterChip", {
                              number: l.litter_number,
                            }),
                          l.mother,
                          l.father,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        {closed &&
                          ` (${t(closed === "no_litter_number" ? "individual.registration.noLitterNumber" : "individual.registration.litterFull")})`}
                      </option>
                    );
                  })}
              </select>
            </label>
            <p id="correct-litter-help" className="sb-meta" style={hint}>
              {t("individual.registration.litterHelp")}
            </p>
            {error && (
              <p
                role="alert"
                ref={errorRef}
                style={{
                  color: "var(--sb-danger)",
                  overflowWrap: "anywhere",
                  scrollMarginBottom: "var(--sb-s-3)",
                }}
              >
                {error}
              </p>
            )}
            {!ownLitter && newNumber && (
              <p role="status">
                {t("individual.registration.moveToLitter", {
                  ...litterDetails,
                  number: newNumber,
                })}
              </p>
            )}
            {suggestion?.certificate_blocked_reason && (
              <p role="status">
                {t(
                  missingCount
                    ? "addRabbit.certificateCountMissing"
                    : "addRabbit.certificateQuotaFull",
                  { ...litterDetails, n: suggestion.certified_max_count },
                )}
              </p>
            )}
            {hasRoster && !positions.size ? (
              <p role="status">{t("individual.registration.noOpenRows")}</p>
            ) : (
              suggestion &&
              !suggestion.can_register && (
                <p role="status">{t("addRabbit.errorLitterSize")}</p>
              )
            )}
            {invalidPaperNumber && (
              <p>
                {t(
                  paper_number === paper_certificate?.trim().toUpperCase()
                    ? "numberConflict.isCertificateNumber"
                    : "numberConflict.paperNumberHelp",
                )}
              </p>
            )}
            {showPositions && (
              <>
                <label className="sb-label">
                  {t("individual.registration.rowLabel")}
                  <select
                    className="sb-input"
                    aria-describedby="correct-row-help"
                    value={values.position}
                    disabled={!suggestion?.can_register || !positions.size}
                    onChange={(e) => {
                      const position = Number(e.target.value);
                      setValues((v) => ({
                        ...v,
                        position,
                        bunny_id:
                          ownLitter && position === shown.position
                            ? shown.bunny_id
                            : (rows.find((r) => r.position === position)?.id ??
                              null),
                      }));
                    }}
                  >
                    {Array.from(positions)
                      .sort((a, b) => a - b)
                      .map((pos) => {
                        const row = rows.find((r) => r.position === pos);
                        return (
                          <option key={pos} value={pos}>
                            {[numberAt(pos), row?.label]
                              .filter(Boolean)
                              .join(" · ")}
                          </option>
                        );
                      })}
                  </select>
                </label>
                <p id="correct-row-help" className="sb-meta" style={hint}>
                  {t("individual.registration.rowHelp")}
                </p>
              </>
            )}
            {!onTrial && (editLitter || !sameRow) && (
              <button
                type="button"
                className="sb-btn sb-btn-ghost sb-btn-sm"
                style={leftButton}
                onClick={() => {
                  selectLitter(shown.breeding_id);
                  setEditLitter(false);
                }}
              >
                {t("individual.registration.keepLitterAndRow")}
              </button>
            )}
          </>
        )}
        <div>
          {t("addRabbit.certificate")} ·{" "}
          {t(
            paper
              ? "addRabbit.certificatePaper"
              : "addRabbit.certificateDigital",
          )}
        </div>
        {paper && (
          <>
            <label className="sb-label">
              {t("addRabbit.paperCertificateNumber")}
              <input
                className="sb-input"
                required
                value={paper_certificate ?? ""}
                onChange={(e) => set("paper_certificate", e.target.value)}
              />
            </label>
            <PaperNumberBoxes
              prefix={`${correct.number.split("-")[0]}-${
                selectedLitter?.birth_date?.slice(2, 4) ??
                correct.number.split("-")[1].slice(0, 2)
              }`}
              value={paper_number ?? ""}
              note={
                <NumberVerdict
                  typed={paper_number ?? ""}
                  check={
                    previewNumber && paper_number
                      ? {
                          status:
                            previewNumber === paper_number
                              ? "match"
                              : "conflict",
                          stamboken_number: previewNumber,
                        }
                      : null
                  }
                />
              }
              onChange={(text) => {
                const number = text.toUpperCase().trim();
                setValues((v) => ({
                  ...v,
                  paper_number: number,
                  ...(onTrial && {
                    bunny_id:
                      ownLitter && number === shown.paper_number
                        ? shown.bunny_id
                        : null,
                  }),
                }));
              }}
            />
          </>
        )}
        {(correct.needsReason || optionalReason) && (
          <label className="sb-label">
            {t(
              correct.needsReason
                ? "individual.registration.requiredReason"
                : "individual.registration.reason",
            )}
            <textarea
              className="sb-input"
              required={correct.needsReason}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        )}
        {trial && complete && !error && (
          <div role="status">
            {trial.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        )}
      </div>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          flexShrink: 0,
          justifyContent: "flex-end",
          gap: "var(--sb-s-2)",
          padding: "var(--sb-s-3)",
        }}
      >
        {litterBlocked || invalidPaperNumber ? (
          <span role="status" style={footerLine}>
            {t("individual.registration.cannotSave")}
          </span>
        ) : (
          newNumber &&
          newNumber !== shown.number && (
            <span role="status" style={footerLine}>
              {t("individual.registration.newNumber", { number: newNumber })}
              {shown.certificate_type === "digital" &&
                ` ${t("individual.registration.certificateReplaced")}`}
            </span>
          )
        )}
        <button
          className="sb-btn sb-btn-ghost"
          type="button"
          disabled={busy}
          onClick={onClose}
        >
          {t("common.cancel")}
        </button>
        <button className="sb-btn" type="submit" disabled={!complete || busy}>
          {t("individual.registration.saveCorrection")}
        </button>
      </div>
      {conflict && (
        <NumberConflictDialog
          check={conflict}
          litter={
            selectedLitter?.birth_date
              ? {
                  herd: selectedLitter.breeding_herd ?? herd,
                  birthDate: selectedLitter.birth_date,
                  breedingId: breeding_id,
                }
              : undefined
          }
          tillbaka={`individ:${individualId}`}
          isSaving={busy}
          onClose={() => setConflict(null)}
          onUseStambokenNumber={() =>
            submit({
              choice: "use_stamboken_number",
              expected_number: conflict.stamboken_number,
            })
          }
        />
      )}
    </form>
  );
}
