"use server";

import { revalidatePath } from "next/cache";
import type { Mode } from "@/lib/mode";
import type { PaginatedIndividualItem } from "@/redux/api/apiSlice";
import type { SaleBuyer } from "@/components/individual/BuyerFields";
import { fetchApi, ApiError } from "@/lib/api";
import { crops, toApiFrame } from "./image";
import {
  CERT_FORMAT_LABEL,
  DIGITAL_FORMATS,
  UNMASKED_FORMATS,
  normalNumber,
  type ItemState,
} from "./lib";
import type {
  InboxDocument,
  InboxItem,
  Problem,
  Reconciliation,
  Rect,
  shownAssignment,
  TrialSave,
} from "./lib";

// Every mutation of the queue, as docs/inkorg.md describes it. Flask decides;
// a refusal comes back as the whole problem so the form can place it.
export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; problem: Problem };
type DocResult = { item: InboxItem; document: InboxDocument };
type AssignmentResult = InboxItem & { undo: string | null };
export type AssignPreview = {
  total: number;
  assignees: { id: number; name: string; count: number }[];
  revision: string;
  items: number[];
  /** Those who may have every one of them (#743). */
  can_take: number[];
};

const LIST = "/stamboken/inkorg";
const STATES = [
  "tagen",
  "vantar_foralder",
  "hos_genbanksansvarig",
  "ofullstandig",
  "klar",
  "dubblett",
  "skrap",
];
const DOCUMENT_FIELDS = [
  "doc_type",
  "cert_format",
  "rotation",
  "straighten",
  "dismissed",
  // the format the view showed as stored: changed since, the API changes nothing (409)
  "seen_cert_format",
  // #870: likewise the save that said the certificate is wrong
  "seen_wrong",
];

const refused = (detail: string): ActionResult<never> => ({
  ok: false,
  problem: { status: 400, title: "Ogiltig begäran", detail },
});

// Server actions take any arguments from the browser: ids go into the URL.
const isId = (n: unknown): n is number =>
  Number.isSafeInteger(n) && (n as number) > 0;

async function call<T>(
  itemId: number | null,
  path: string,
  method: string,
  env: Mode | undefined,
  body?: unknown,
  refreshConflict = true,
): Promise<ActionResult<T>> {
  const refresh = () => {
    if (method === "GET") return;
    if (itemId === null) revalidatePath(LIST, "layout");
    else {
      revalidatePath(LIST);
      revalidatePath(`${LIST}/${itemId}`);
    }
  };
  try {
    const data = await fetchApi<T>(`/v2/inkorg${path}`, {
      method,
      expectedMode: env,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    refresh();
    return { ok: true, data };
  } catch (e) {
    if (e instanceof ApiError) {
      // Someone else changed the item: the view must show how it stands now.
      if (e.status === 409 && refreshConflict) refresh();
      return {
        ok: false,
        problem: {
          status: e.status,
          title: e.title,
          detail: e.detail,
          extensions: e.extensions,
        },
      };
    }
    // A timeout or a dropped connection to the API: a refusal the form can
    // show, so that what the handler typed stays on the screen.
    return {
      ok: false,
      problem: {
        status: 502,
        title: "Bad Gateway",
        detail: "Det gick inte att nå servern. Försök igen.",
      },
    };
  }
}

/**
 * "Jag tar den" and "Arbeta vidare", or with `over` "Ta över", with what the page shows of the case, so that an old
 * page ends no newer wait (#740).
 */
export async function takeItem(
  id: number,
  env: Mode,
  expected: ReturnType<typeof shownAssignment>,
  over = false,
) {
  if (!isId(id)) return refused("Ogiltigt ärende.");
  return over
    ? call<AssignmentResult>(id, `/${id}/ta-over`, "PUT", env, expected)
    : call<AssignmentResult>(id, `/${id}/ta`, "POST", env, expected);
}

export async function releaseItem(id: number, env: Mode) {
  if (!isId(id)) return refused("Ogiltigt ärende.");
  return call<AssignmentResult>(id, `/${id}/slapp`, "POST", env);
}

export async function assignItem(
  id: number,
  userId: number,
  env: Mode,
  expected: ReturnType<typeof shownAssignment>,
) {
  if (!isId(id) || !isId(userId)) return refused("Välj en person.");
  return call<AssignmentResult>(id, `/${id}/tilldela`, "POST", env, {
    user_id: userId,
    ...expected,
  });
}

export async function previewHerd(herd: string) {
  if (typeof herd !== "string" || !herd.trim())
    return refused("Ange besättningsnummer.");
  const query = new URLSearchParams({ herd: herd.trim().toUpperCase() });
  return call<AssignPreview>(null, `/tilldela?${query}`, "GET", undefined);
}

/** #743 "Är någon borta?": all the open cases of `from` that the user may assign. */
export async function assignFrom(
  from: number,
  userId: number,
  revision: string,
  env: Mode,
) {
  if (!isId(from) || !isId(userId) || typeof revision !== "string")
    return refused("Välj en person.");
  return call<{ assigned: number[]; undo: string | null }>(
    null,
    "/tilldela",
    "POST",
    env,
    { from_user: from, user_id: userId, revision },
  );
}

export async function assignHerd(
  herd: string,
  userId: number,
  revision: string,
  env: Mode,
) {
  if (typeof herd !== "string" || !herd.trim() || !isId(userId))
    return refused("Ange besättningsnummer och välj en person.");
  if (typeof revision !== "string" || !revision)
    return refused("Kontrollera vilka ärenden som ska tilldelas.");
  return call<{ assigned: number[]; undo: string | null }>(
    null,
    "/tilldela",
    "POST",
    env,
    {
      herd: herd.trim().toUpperCase(),
      user_id: userId,
      revision,
    },
  );
}

export async function undoAssignment(undo: string, env: Mode) {
  if (typeof undo !== "string" || !undo) return refused("Ogiltig ändring.");
  return call<{ restored: number[]; warning?: string }>(
    null,
    "/angra",
    "POST",
    env,
    { undo },
  );
}

export async function changeState(
  id: number,
  state: string,
  env: Mode,
  extra: { note?: string; duplicate_of?: number; without_sale?: string[] } = {},
) {
  if (!isId(id) || !STATES.includes(state)) return refused("Okänt läge.");
  const body: Record<string, unknown> = { state };
  if (Array.isArray(extra.without_sale)) body.without_sale = extra.without_sale;
  if (typeof extra.note === "string") body.note = extra.note;
  if (extra.duplicate_of !== undefined) {
    if (!isId(extra.duplicate_of))
      return refused("Ange numret på det andra ärendet.");
    body.duplicate_of = extra.duplicate_of;
  }
  return call<InboxItem>(id, `/${id}/lage`, "POST", env, body);
}

/** An internal note on the item (#403). */
export async function addNote(
  id: number,
  text: string,
  about: string,
  env: Mode,
  /** The colleague asked to look at the case (#409). */
  ask: number | null = null,
) {
  if (
    !isId(id) ||
    typeof text !== "string" ||
    typeof about !== "string" ||
    (ask !== null && !isId(ask))
  )
    return refused("Ogiltig anteckning.");
  return call<InboxItem>(id, `/${id}/anteckning`, "POST", env, {
    text,
    about,
    ask,
  });
}

/** The answer to a colleague's question, the note `question` (#409). It concerns whom the question did. */
export async function answerColleague(
  id: number,
  question: number,
  text: string,
  env: Mode,
) {
  if (!isId(id) || !isId(question) || typeof text !== "string")
    return refused("Ogiltigt svar.");
  return call<InboxItem>(id, `/${id}/anteckning`, "POST", env, {
    text,
    answers: question,
  });
}

/** "Påminn mig" (#743): a day as YYYY-MM-DD, or null for no reminder, with what the page shows of the case. */
export async function setFollowUp(
  id: number,
  day: string | null,
  env: Mode,
  expected: ReturnType<typeof shownAssignment>,
) {
  if (!isId(id)) return refused("Ogiltigt ärende.");
  return call<InboxItem>(id, `/${id}/paminnelse`, "PUT", env, {
    ...expected,
    on: day,
  });
}

/** "Välj besättning": one of the sender's herds for an item without one. */
export async function chooseHerd(id: number, herd: string, env: Mode) {
  if (!isId(id) || typeof herd !== "string" || !herd)
    return refused("Välj besättning.");
  return call<InboxItem>(id, `/${id}/besattning`, "POST", env, { herd });
}

export async function moveItem(id: number, genebank: number, env: Mode) {
  if (!isId(id) || !isId(genebank)) return refused("Välj en genbank.");
  return call<InboxItem>(id, `/${id}/genbank`, "POST", env, {
    genebank_id: genebank,
  });
}

/** #412: the mail's text and photos become an answer in the case `to`, and its own case closes. */
export async function moveAnswer(id: number, to: number, env: Mode) {
  if (!isId(id) || !isId(to)) return refused("Okänt ärende.");
  const res = await call<InboxItem>(id, `/${id}/flytta-svar`, "POST", env, {
    to,
  });
  if (res.ok) revalidatePath(`${LIST}/${to}`);
  return res;
}

export async function undoMovedAnswer(id: number, event: number, env: Mode) {
  if (!isId(id) || !isId(event)) return refused("Okänt svar.");
  const res = await call<InboxItem>(id, `/${id}/angra-flytt`, "POST", env, {
    event,
  });
  if (res.ok) revalidatePath(`${LIST}/${res.data.id}`);
  return res;
}

export async function updateDocument(
  id: number,
  doc: number,
  changes: Record<string, unknown>,
  env: Mode,
) {
  if (!isId(id) || !isId(doc)) return refused("Ogiltigt dokument.");
  const body = Object.fromEntries(
    Object.entries(changes ?? {}).filter(([k]) => DOCUMENT_FIELDS.includes(k)),
  );
  return call<DocResult>(id, `/${id}/dokument/${doc}`, "PATCH", env, body);
}

/** "Ta bort kopian" (Jonas 2026-12-09): a photo of a digital certificate comes off the rabbit, with its format. */
export async function removeCopy(
  id: number,
  doc: number,
  format: string,
  env: Mode,
  // the format the view showed as stored: corrected since, the API removes nothing (409)
  seen: string | null = null,
) {
  if (!isId(id) || !isId(doc)) return refused("Ogiltigt dokument.");
  if (!DIGITAL_FORMATS.includes(format)) return refused("Ogiltigt format.");
  return call<
    DocResult & {
      // the copy the rabbit's page shows now
      now_shown: { item_id: number; document_id: number } | null;
    }
  >(id, `/${id}/dokument/${doc}/kopia`, "DELETE", env, {
    cert_format: format,
    seen_cert_format: seen,
  });
}

/** "Väntar på förälder": the parent's number on the document, then the state. */
export async function waitForParent(
  id: number,
  doc: number,
  numbers: string[],
  env: Mode,
) {
  if (!isId(id) || !isId(doc)) return refused("Ogiltigt dokument.");
  if (!Array.isArray(numbers) || numbers.some((n) => typeof n !== "string"))
    return refused("Ange förälderns nummer.");
  const waiting = await call<DocResult>(
    id,
    `/${id}/dokument/${doc}`,
    "PATCH",
    env,
    {
      waiting_for: numbers.map((n) => n.trim().toUpperCase()).filter(Boolean),
    },
  );
  if (!waiting.ok) return waiting;
  return call<InboxItem>(id, `/${id}/lage`, "POST", env, {
    state: "vantar_foralder",
  });
}

/**
 * "Hitta pappret": the straighten that lines up the photo's writing, and the
 * paper (with a margin, and tight) in fractions of the photo turned by
 * `rotation`, the turn the view shows, plus that angle: the API refuses a
 * rotation that is not the saved one (409). With `straighten` (the masking
 * step) the angle is that one and is not looked for. Nothing is changed: the
 * view applies it.
 */
export async function findPaper(
  id: number,
  doc: number,
  rotation: number,
  env: Mode,
  straighten?: number,
) {
  if (!isId(id) || !isId(doc)) return refused("Ogiltigt dokument.");
  if (![0, 90, 180, 270].includes(rotation))
    return refused("Ogiltig vridning.");
  if (
    straighten !== undefined &&
    (!Number.isFinite(straighten) || Math.abs(straighten) > 15)
  )
    return refused("Ogiltig vinkel.");
  return call<{
    angle: number;
    paper: Rect | null;
    paper_tight: Rect | null;
  }>(
    id,
    `/${id}/dokument/${doc}/hitta-pappret`,
    "POST",
    env,
    straighten === undefined ? { rotation } : { rotation, straighten },
  );
}

/** "Tolka igen": the certificate waits for the image reading again, after a turn. */
export async function reinterpretDocument(id: number, doc: number, env: Mode) {
  if (!isId(id) || !isId(doc)) return refused("Ogiltigt dokument.");
  return call<DocResult>(id, `/${id}/dokument/${doc}/tolka-igen`, "POST", env);
}

export async function saveCertificate(
  id: number,
  doc: number,
  payload: Record<string, unknown>,
  env: Mode,
) {
  if (!isId(id) || !isId(doc)) return refused("Ogiltigt dokument.");
  return call<DocResult>(
    id,
    `/${id}/dokument/${doc}/spara`,
    "POST",
    env,
    payload,
  );
}

// Keep the identity from the confirmation: the same document can be saved on a different rabbit after an undo.
export async function undoDocument(
  itemId: number,
  doc: { id: number; individual_id: number; number: string; reason?: string },
  env: Mode,
) {
  const { id, ...body } = doc;
  if (!isId(itemId) || !isId(id)) return refused("Ogiltigt dokument.");
  return call<DocResult>(
    itemId,
    `/${itemId}/dokument/${id}/angra`,
    "POST",
    env,
    body,
    false, // Keep the open form and its refusal, even if another tab changed the document.
  );
}

export async function correctDocument(
  itemId: number,
  docId: number,
  body: Record<string, unknown>,
  env: Mode,
) {
  if (!isId(itemId) || !isId(docId)) return refused("Ogiltigt dokument.");
  return call<DocResult>(
    itemId,
    `/${itemId}/dokument/${docId}/ratta`,
    "POST",
    env,
    body,
    false, // Keep the open form and its refusal, even if another tab changed the document.
  );
}

export async function tryCorrect(
  itemId: number,
  docId: number,
  body: Record<string, unknown>,
  env: Mode,
) {
  return trialDocument(itemId, docId, body, env, "provratta");
}

/**
 * What Spara would write (…/provspara): the save run with this payload and
 * rolled back. A read, so nothing is revalidated; null when it could not be had.
 */
export async function trySave(
  id: number,
  doc: number,
  payload: Record<string, unknown>,
  env: Mode,
) {
  return trialDocument(id, doc, payload, env, "provspara");
}

async function trialDocument(
  id: number,
  doc: number,
  payload: Record<string, unknown>,
  env: Mode,
  action: "provspara" | "provratta",
): Promise<TrialSave | null> {
  if (!isId(id) || !isId(doc) || typeof payload !== "object" || !payload)
    return null;
  try {
    return await fetchApi<TrialSave>(
      `/v2/inkorg/${id}/dokument/${doc}/${action}`,
      { method: "POST", expectedMode: env, body: JSON.stringify(payload) },
    );
  } catch {
    return null;
  }
}

/**
 * The reconciliation table (…/avstamning): what the handler typed beside the
 * registry. A read, recomputed as she types, so nothing is revalidated (not
 * through call()); null when it could not be had.
 */
export async function reconcileDocument(
  id: number,
  doc: number,
  typed: Record<string, string>,
  env: Mode,
): Promise<Reconciliation | null> {
  if (!isId(id) || !isId(doc) || typeof typed !== "object" || !typed)
    return null;
  const body = Object.fromEntries(
    Object.entries(typed).filter(([, v]) => typeof v === "string"),
  );
  try {
    return await fetchApi<Reconciliation>(
      `/v2/inkorg/${id}/dokument/${doc}/avstamning`,
      { method: "POST", expectedMode: env, body: JSON.stringify(body) },
    );
  } catch {
    return null;
  }
}

/** A report photo compared with its rabbit: "Stämmer", or "Rättat" when the rabbit was corrected; it closes. */
export async function checkReportPhoto(
  id: number,
  doc: number,
  outcome: "stammer" | "rattat",
  env: Mode,
  seenCorrection?: number,
  seenIndividualId?: number | null,
) {
  if (!isId(id) || !isId(doc)) return refused("Ogiltigt dokument.");
  if (outcome !== "stammer" && outcome !== "rattat")
    return refused("Välj Stämmer eller Rättat.");
  return call<DocResult>(
    id,
    `/${id}/dokument/${doc}/kontrollerad`,
    "POST",
    env,
    {
      outcome,
      seen_individual_id: seenIndividualId,
      seen_correction: seenCorrection,
    },
  );
}

export async function registerSale(
  id: number,
  doc: number,
  payload: {
    individual: string;
    herd: string;
    date: string;
    /** The proof's second rabbit (#507): both are saved with the same buyer and date, or neither. */
    second_individual?: string;
    buyer?: SaleBuyer;
    /** Filled from the photo's reading (rule 5 b): refused once the document no longer has it. */
    from_photo?: true;
  },
  env: Mode,
) {
  if (!isId(id) || !isId(doc)) return refused("Ogiltigt dokument.");
  return call<DocResult>(
    id,
    `/${id}/dokument/${doc}/overlat`,
    "POST",
    env,
    payload,
  );
}

/**
 * The rectangles and the frame come with the rotation and the straighten they
 * were drawn in (fractions of the image as turned by both): the API stores
 * them together and makes the copy from them, cropped to the frame (null: the
 * whole photo).
 * Neither boxes nor a frame needs `noPersonalData`, the handler's explicit
 * "nothing to hide".
 * `matchesRegistry`: the handler found the certificate and the registry in agreement.
 */
export async function confirmMask(
  id: number,
  doc: number,
  rotation: number,
  straighten: number,
  rects: Rect[],
  frame: Rect | null,
  env: Mode,
  noPersonalData = false,
  matchesRegistry = false,
  // The format the view showed as stored, and the one the masking card names if it changed it: the API
  // refuses a stale view, checks the displayed correction and stores the named format with the copy
  view?: {
    stored: string | null;
    chosen?: string | null;
    seenIndividualId?: number | null;
    seenCorrection?: number;
    /** The masking the boxes and the frame started from: another stored since is not replaced (409). */
    seenMask?: string;
  },
) {
  if (!isId(id) || !isId(doc) || !Array.isArray(rects))
    return refused("Ogiltig maskning.");
  if (![0, 90, 180, 270].includes(rotation))
    return refused("Ogiltig vridning.");
  if (!Number.isFinite(straighten) || Math.abs(straighten) > 15)
    return refused("Ogiltig vinkel.");
  const named = view?.chosen !== undefined ? view.chosen : view?.stored;
  if (named != null && !Object.hasOwn(CERT_FORMAT_LABEL, named))
    return refused("Ogiltigt format.");
  const empty = rects.length === 0 && !crops(frame);
  const whole = UNMASKED_FORMATS.includes(named ?? "");
  if (empty && noPersonalData !== true && !whole)
    return refused("Bekräfta att fotot inte visar några uppgifter.");
  return call<DocResult>(id, `/${id}/dokument/${doc}/maskning`, "POST", env, {
    rotation,
    straighten,
    mask_rects: rects,
    copy_frame: frame && toApiFrame(frame),
    ...(empty && noPersonalData === true ? { no_personal_data: true } : {}),
    ...(view ? { seen_cert_format: view.stored } : {}),
    ...(view?.chosen !== undefined ? { cert_format: view.chosen } : {}),
    seen_correction: view?.seenCorrection,
    seen_individual_id: view?.seenIndividualId,
    seen_mask_version: view?.seenMask,
    matches_registry: matchesRegistry === true,
  });
}

export type RegistryRabbit = {
  name: string | null;
  color: string | null;
  mother: { number: string; name: string | null } | null;
  father: { number: string; name: string | null } | null;
};

/** An active move of a rabbit, and its buyer outside the association: there, none, or removed (never asked again). */
export type RegistrySale = {
  herd: string;
  date: string | null;
  kind: string;
  buyer: "present" | "none" | "removed" | "member";
};

/** The rabbit's active sales, read through the queue item (helpers too); an error when it cannot be read. */
export async function rabbitSales(id: number, number: string) {
  if (!isId(id) || !/^[A-Za-z]+\d+-\d{4,}$/.test(number.trim()))
    return refused("Ogiltigt individnummer.");
  return call<{ sales: RegistrySale[] }>(
    null,
    `/${id}/kanin/${encodeURIComponent(number.trim().toUpperCase())}/forsaljningar`,
    "GET",
    undefined,
  );
}

/** A rabbit as its card shows it (#268), from GET /v2/individual: null when the reader may not see it. */
export type CardRabbit = {
  number: string;
  name: string | null;
  color: string | null;
  herd: { herd: string; herd_name: string | null } | null;
  certificate: string | null;
  digital_certificate: number | null;
  alive: boolean;
  mother: { number: string | null; name: string | null };
  father: { number: string | null; name: string | null };
};

export async function rabbitCard(
  number: string,
  env: Mode,
): Promise<CardRabbit | null> {
  if (typeof number !== "string" || !/^[A-Za-z]+\d+-\d{4,}$/.test(number))
    return null;
  try {
    return await fetchApi<CardRabbit>(
      `/v2/individual/${encodeURIComponent(number.toUpperCase())}`,
      { expectedMode: env },
    );
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

/** "Sök kanin" in the case (#268): by number or name, among the rabbits the reader may see. */
export async function searchRabbits(
  text: string,
  env: Mode,
  sex?: "female" | "male",
): Promise<{ items: PaginatedIndividualItem[]; total: number }> {
  if (typeof text !== "string") return { items: [], total: 0 };
  const query = new URLSearchParams({
    // a whole number typed as on the paper ("g9001 2511") is searched as the registry writes it
    search: (normalNumber(text) ?? text.trim()).slice(0, 50),
    per_page: "20",
    sort: "number",
  });
  if (sex === "female" || sex === "male") query.set("sex", sex);
  const found = await fetchApi<{
    items: PaginatedIndividualItem[];
    total_count: number;
  }>(`/individuals?${query}`, { expectedMode: env });
  return { items: found.items, total: found.total_count };
}
