"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { MailAddressLine, mailAddress } from "@/components/MailAddressLine";
import { useOptionalUser } from "@/lib/user-context";
import { useOptionalMode } from "@/lib/mode-context";
import { readModeCookieClient } from "@/lib/mode";
import { visibleTarget } from "@/components/tour/tour";
import { sendTyckTill, type TyckTillResult } from "./actions";
import {
  captureAround,
  captureView,
  describe,
  openDialog,
  pickable,
  shrink,
  zoomedPart,
} from "./pointing";
import { BackStep } from "@/hooks/useBackStep";
import styles from "./tyck-till.module.css";

const MAX_IMAGES = 4;
const MAX_FILE = 25 * 1024 * 1024; // a phone need not read in more than this
const MAX_TOTAL = 9 * 1024 * 1024; // the images only; the server's 9 MB also holds the form
const RETRIES = 5;
const TOO_LARGE =
  "Bilderna är för stora tillsammans. Ta bort en bild och försök igen.";
const SEND_FAILED =
  "Det gick inte att skicka just nu. Texten finns kvar, så du kan försöka igen om en stund.";
const SIGNED_OUT =
  "Du har blivit utloggad. Logga in i en ny flik och tryck sedan Skicka igen. Texten finns kvar här.";
const VIEW_FAILED =
  "Det gick inte att ta en bild i den här webbläsaren. Det går att skicka ändå, så beskriv gärna vad du ser.";
const HINT = {
  fel: "Vad gjorde du, och vad hände?",
  onskemal: "Vad vill du kunna göra, och varför?",
};

type Shot = {
  id: number;
  pending?: boolean;
  kind: "vy" | "pek" | "fil";
  blob: Blob | null;
  url: string | null;
  cap: string;
  desc?: string;
};
type Errors = Partial<
  Record<"typ" | "text" | "email" | "file" | "send", string>
>;
type Done = Extract<TyckTillResult, { ok: true }>;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function Icon({ d, children }: { d?: string; children?: React.ReactNode }) {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
      {d ? <path d={d} /> : children}
    </svg>
  );
}

function Sheet({
  open,
  onClose,
  onFinished,
}: {
  open: boolean;
  onClose: () => void;
  onFinished: () => void;
}) {
  const pathname = usePathname();
  // Each entry (menu, footer, tab) has its own sheet: ids must differ between them.
  const uid = useId();
  const id = (name: string) => `${uid}${name}`;
  const user = useOptionalUser();
  const tabMode = useOptionalMode();
  const loggedIn = user !== null;
  const address = user ? mailAddress(user) : "";
  // The account the draft was begun as: the server refuses it from another, signed in from another tab.
  const [ownerId] = useState(user?.id);
  const dlgRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const doneTitleRef = useRef<HTMLHeadingElement>(null);
  // One per sheet, kept over failures: a retry cannot make a duplicate (docs/tyck-till.md).
  const [inskickId] = useState(() => crypto.randomUUID());
  const [typ, setTyp] = useState<"fel" | "onskemal" | "">("");
  const [shots, setShots] = useState<Shot[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  // What is pointed at, the open dialog or the page; null when not pointing.
  const [host, setHost] = useState<HTMLElement | null>(null);
  const pointing = host !== null;
  const [pickMsg, setPickMsg] = useState("");
  const [canUse, setCanUse] = useState(false);
  const [capturing, setCapturing] = useState(false);
  // Read by the dialog's close event, which fires inside the effect that closes it for pointing.
  const pointingRef = useRef(false);
  // Counts the pointings: a picture finished after its pointing ended is dropped.
  const pointings = useRef(0);
  const openerRef = useRef<Element | null>(null);
  // The zoom as the sheet opened: one made in it, to reach a field, is not of the page.
  const zoomed = useRef<ReturnType<typeof zoomedPart>>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const touchY = useRef(0);
  const hovered = useRef<Element | null>(null);
  const marked = useRef<Element | null>(null);

  const markEl = (el: Element | null, state: "hover" | "picked") => {
    el?.setAttribute("data-tyck-pick", state);
  };
  const unmark = (el: Element | null) => el?.removeAttribute("data-tyck-pick");

  useEffect(() => {
    const dlg = dlgRef.current;
    if (!dlg) return;
    if (open && !pointing) {
      if (dlg.open) return;
      openerRef.current ??= document.activeElement;
      zoomed.current = zoomedPart();
      // A MUI dialog that opened after the first use has hidden this one from screen readers.
      dlg.removeAttribute("aria-hidden");
      dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
      // Not autoFocus: the bar mounts while the sheet still makes the rest inert.
      cancelRef.current?.focus();
    }
  }, [open, pointing]);

  useEffect(
    () => () => {
      unmark(hovered.current);
      unmark(marked.current);
      document.body.removeAttribute("data-tyck-pointing");
    },
    [],
  );

  // The blob URLs of the previews are freed when the sheet goes.
  const shotsRef = useRef(shots);
  useEffect(() => {
    shotsRef.current = shots;
  });
  useEffect(
    () => () =>
      shotsRef.current.forEach((s) => s.url && URL.revokeObjectURL(s.url)),
    [],
  );

  const nextId = useRef(0);
  const removedIds = useRef(new Set<number>());
  const removeShot = (s: Shot) => {
    removedIds.current.add(s.id);
    if (s.url) URL.revokeObjectURL(s.url);
    setShots((prev) => prev.filter((x) => x.id !== s.id));
  };
  const clearError = (k: keyof Errors) =>
    setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e));

  // ---- images ----
  const pek = shots.find((s) => s.kind === "pek");
  const vy = shots.find((s) => s.kind === "vy");
  const full = shots.length >= MAX_IMAGES;

  // A new picture of the window takes the place of the last one.
  const takeView = async () => {
    clearError("file");
    const old = vy;
    const id = nextId.current++;
    const taking: Shot = {
      blob: null,
      url: null,
      ...old,
      id,
      kind: "vy",
      pending: true,
      cap: "Tar bild av sidan …",
    };
    setShots((prev) =>
      old ? prev.map((x) => (x.id === old.id ? taking : x)) : [...prev, taking],
    );
    const blob = await captureView(zoomed.current);
    // Removed while it was taken: nothing to bring back.
    if (removedIds.current.has(id)) return;
    if (!blob) {
      setErrors((e) => ({ ...e, file: VIEW_FAILED }));
      setShots((prev) =>
        old
          ? prev.map((x) => (x.id === id ? { ...old, id } : x))
          : prev.filter((x) => x.id !== id),
      );
      return;
    }
    if (old?.url) URL.revokeObjectURL(old.url);
    const done: Shot = {
      id,
      kind: "vy",
      blob,
      url: URL.createObjectURL(blob),
      cap: "Bild av det som syntes i fönstret.",
    };
    setShots((prev) => prev.map((x) => (x.id === id ? done : x)));
  };

  const addFiles = async (files: FileList | null) => {
    setErrors((e) => ({ ...e, file: undefined }));
    let error: string | undefined;
    let count = shots.length;
    const queue: { f: File; id: number }[] = [];
    for (const f of Array.from(files ?? [])) {
      if (count >= MAX_IMAGES) break;
      if (!f.type.startsWith("image/")) {
        error = `”${f.name}” är ingen bild. Välj en bildfil.`;
        continue;
      }
      if (f.size > MAX_FILE) {
        error = `”${f.name}”: Bilden är för stor.`;
        continue;
      }
      count++;
      queue.push({ f, id: nextId.current++ });
    }
    // Registered at once, so Skicka waits for the shrinking.
    setShots((prev) => [
      ...prev,
      ...queue.map(
        ({ id }): Shot => ({
          id,
          pending: true,
          kind: "fil",
          blob: null,
          url: null,
          cap: "Förbereder bilden …",
        }),
      ),
    ]);
    // One at a time: decoded phone photos are large.
    for (const { f, id } of queue) {
      const blob = await shrink(f);
      // Removed while it was shrinking: nothing to bring back.
      if (removedIds.current.has(id)) continue;
      const done: Shot = {
        id,
        kind: "fil",
        blob,
        url: URL.createObjectURL(blob),
        cap: f.name,
      };
      setShots((prev) => prev.map((x) => (x.id === id ? done : x)));
    }
    if (error) setErrors((e) => ({ ...e, file: error }));
    if (fileRef.current) fileRef.current.value = "";
  };

  // ---- pointing ----
  const under = (x: number, y: number): Element | null => {
    const layer = layerRef.current;
    if (!layer) return null;
    layer.style.pointerEvents = "none";
    const hit = document.elementFromPoint(x, y);
    layer.style.pointerEvents = "";
    return hit !== host && host?.contains(hit) ? hit : null;
  };
  const pickAt = (x: number, y: number): Element | null => {
    if (capturing) return null; // the picture is of what was chosen
    const hit = under(x, y);
    return hit && !hit.closest("[data-tyck-ui]") ? pickable(hit) : null;
  };
  // The page scrolls by itself under the layer; the content of a dialog does not.
  const scrollUnder = (x: number, y: number, dy: number) => {
    if (host === document.body || capturing) return;
    for (let n = under(x, y); n && n !== host; n = n.parentElement) {
      const before = n.scrollTop;
      n.scrollTop += dy;
      if (n.scrollTop !== before) return;
    }
  };

  const startPointing = () => {
    pointingRef.current = true;
    marked.current = null;
    document.body.setAttribute("data-tyck-pointing", "");
    setPickMsg("Tryck på det som är fel på sidan.");
    setCanUse(false);
    setHost(openDialog() ?? document.body);
  };
  const stopPointing = () => {
    pointingRef.current = false;
    pointings.current++;
    setCapturing(false);
    document.body.removeAttribute("data-tyck-pointing");
    unmark(hovered.current);
    unmark(marked.current);
    hovered.current = marked.current = null;
    setHost(null);
  };
  // The sheet reopens on the next tick: a modal opened inside this keydown
  // would take the same Escape and close at once. Caught on window, before the
  // dialog pointed at closes on it and loses what is typed there.
  useEffect(() => {
    if (!pointing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") {
        // Tab stays in the bar: the dialog's own buttons (Ta bort) lie under the layer.
        const buttons = [...(barRef.current?.querySelectorAll("button") ?? [])];
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        e.preventDefault();
        buttons.at((i + (e.shiftKey ? -1 : 1)) % buttons.length)?.focus();
        return;
      }
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setTimeout(stopPointing);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stopPointing only touches refs and setters
  }, [pointing]);
  // A save that closes the dialog pointed at takes the bar with it, and a new
  // dialog covers it: back to the sheet.
  useEffect(() => {
    if (!host) return;
    const gone = new MutationObserver(
      () => (openDialog() ?? document.body) !== host && stopPointing(),
    );
    gone.observe(document.body, { childList: true });
    return () => gone.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stopPointing only touches refs and setters
  }, [host]);

  const onLayerMove = (e: React.MouseEvent) => {
    const el = pickAt(e.clientX, e.clientY);
    if (el === hovered.current) return;
    unmark(hovered.current);
    hovered.current = el && el !== marked.current ? el : null;
    markEl(hovered.current, "hover");
  };
  const onLayerClick = (e: React.MouseEvent) => {
    const el = pickAt(e.clientX, e.clientY);
    if (!el) return;
    unmark(marked.current);
    unmark(hovered.current);
    hovered.current = null;
    marked.current = el;
    markEl(el, "picked");
    setCanUse(true);
    setPickMsg(
      `Du har valt ${describe(el)}. Tryck på något annat för att byta.`,
    );
  };
  const usePicked = async () => {
    const el = marked.current;
    if (!el || !host) return;
    const desc = describe(el);
    setCapturing(true);
    unmark(hovered.current);
    hovered.current = null;
    setPickMsg("Tar bild av sidan …");
    const mine = pointings.current;
    const blob = await captureAround(el, host);
    if (mine !== pointings.current) return; // Escape while the picture was taken
    setCapturing(false);
    const shot: Shot = blob
      ? {
          id: nextId.current++,
          kind: "pek",
          blob,
          url: URL.createObjectURL(blob),
          desc,
          cap: `Bild av sidan. Du pekade på ${desc}.`,
        }
      : {
          id: nextId.current++,
          kind: "pek",
          blob: null,
          url: null,
          desc,
          cap: `Det gick inte att ta en bild i den här webbläsaren. Vi skickar vad du pekade på: ${desc}. Ta gärna en skärmdump själv och välj Bifoga bild.`,
        };
    shotsRef.current.forEach(
      (s) => s.kind === "pek" && s.url && URL.revokeObjectURL(s.url),
    );
    setShots((prev) => [shot, ...prev.filter((s) => s.kind !== "pek")]);
    stopPointing();
  };

  // ---- send ----
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const text = String(fd.get("text") ?? "").trim();
    const email = String(fd.get("email") ?? "").trim();
    const next: Errors = {};
    if (!typ)
      next.typ = "Välj om något inte fungerar eller om du önskar något.";
    if (!text) next.text = "Skriv några ord om vad det gäller.";
    const emailField = form.elements.namedItem(
      "email",
    ) as HTMLInputElement | null;
    if (
      loggedIn
        ? email && !emailField?.checkValidity()
        : !(email && emailField?.checkValidity())
    )
      next.email = "Skriv en e-postadress, till exempel namn@exempel.se.";
    if (shots.reduce((n, s) => n + (s.blob?.size ?? 0), 0) > MAX_TOTAL)
      next.file = TOO_LARGE;
    setErrors(next);
    const first = (["typ", "text", "email", "file"] as const).find(
      (k) => next[k],
    );
    if (first) {
      const target = {
        typ: "typ-fel",
        text: "tt-text",
        email: "tt-email",
        file: "tt-attach",
      }[first];
      document.getElementById(id(target))?.focus();
      return;
    }

    fd.set("inskick_id", inskickId);
    fd.set("sida", pathname);
    fd.set("version", process.env.NEXT_PUBLIC_APP_VERSION ?? "");
    fd.set(
      "enhet",
      window.matchMedia("(max-width: 719px)").matches ? "mobil" : "dator",
    );
    if (pek?.desc) fd.set("pekat", pek.desc);
    shots.forEach(
      (s, i) => s.blob && fd.append("bilder", s.blob, `bild-${i + 1}.jpg`),
    );

    // A page without an environment of its own goes where the cookie points.
    const env = tabMode ?? readModeCookieClient();
    setSending(true);
    let res: TyckTillResult;
    try {
      res = await sendTyckTill(fd, env, tabMode !== null);
      // 409: the first call is still working. Same inskick_id, so it cannot double.
      for (let n = 0; !res.ok && res.status === 409 && n < RETRIES; n++) {
        await wait(2000);
        res = await sendTyckTill(fd, env, tabMode !== null);
      }
    } catch {
      res = { ok: false, status: 0, error: "" };
    }
    setSending(false);
    if (res.ok) {
      setDone(res);
      return;
    }
    const detail = res.error;
    if (res.status === 400 && res.field === "kontakt")
      return setErrors({ send: SIGNED_OUT });
    if (
      res.status === 400 &&
      (res.field === "typ" || res.field === "text" || res.field === "email")
    )
      return setErrors({ [res.field]: detail });
    if (res.status === 400 && res.field === "bilder")
      return setErrors({ file: detail });
    if (res.status === 413) return setErrors({ file: detail || TOO_LARGE });
    if (res.status >= 400 && res.status < 500 && detail)
      return setErrors({ send: detail });
    setErrors({ send: SEND_FAILED });
  };

  // The last messages of the form lay below the edge: the answer to Skicka, and on a phone the address field's.
  useEffect(() => {
    // Only when it is the first error: the one above has the focus.
    if (errors.email && !errors.typ && !errors.text)
      document
        .getElementById(`${uid}tt-err-email`)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [errors.email, errors.typ, errors.text, uid]);
  useEffect(() => {
    if (errors.send)
      document
        .getElementById(`${uid}tt-err-send`)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [errors.send, uid]);

  useEffect(() => {
    if (done) doneTitleRef.current?.focus();
  }, [done]);

  const closeButton = (
    <button
      type="button"
      className={styles.iconBtn}
      aria-label="Stäng"
      onClick={() => dlgRef.current?.close()}
    >
      <Icon d="M6 6l12 12M18 6L6 18" />
    </button>
  );

  return (
    <>
      {open && (
        // Back closes it, also on top of another dialog; while pointing it goes back to the form
        <BackStep
          onBack={() => {
            if (!pointingRef.current) dlgRef.current?.close();
            else if (!capturing) stopPointing();
            return true;
          }}
        />
      )}
      {host &&
        createPortal(
          <>
            <div
              ref={layerRef}
              className={styles.layer}
              data-tyck-ui=""
              onMouseMove={onLayerMove}
              onClick={onLayerClick}
              onWheel={(e) => scrollUnder(e.clientX, e.clientY, e.deltaY)}
              onTouchStart={(e) => {
                touchY.current = e.touches[0].clientY;
              }}
              onTouchMove={(e) => {
                const { clientX: x, clientY: y } = e.touches[0];
                scrollUnder(x, y, touchY.current - y);
                touchY.current = y;
              }}
            />
            <div className={styles.pickbar} data-tyck-ui="">
              <p role="status" aria-live="polite">
                {pickMsg}
              </p>
              <div ref={barRef} className={styles.pickActions}>
                {canUse && (
                  <button
                    type="button"
                    className="sb-btn sb-btn-accent"
                    disabled={capturing}
                    onClick={usePicked}
                  >
                    Använd
                  </button>
                )}
                <button
                  ref={cancelRef}
                  type="button"
                  className="sb-btn sb-btn-ghost"
                  disabled={capturing}
                  onClick={stopPointing}
                >
                  Avbryt
                </button>
              </div>
            </div>
          </>,
          host,
        )}
      <dialog
        ref={dlgRef}
        className={styles.sheet}
        data-tyck-own=""
        aria-labelledby={id(done ? "tt-done-title" : "tt-title")}
        // A link to Tyck till inside a dialog is its React child: Escape must not close that one too.
        onKeyDown={(e) => e.stopPropagation()}
        onClose={() => {
          if (pointingRef.current) return;
          // After pointing the browser would give focus back to the bar, which is gone.
          // A tab moved into or out of a dialog is a new button, and hidden on a phone (#477):
          // then the menu button gets it.
          const opener = openerRef.current?.getClientRects().length
            ? openerRef.current
            : visibleTarget('[data-tour="tyck-till"], [data-tour="menu"]');
          (opener as HTMLElement | null)?.focus({ preventScroll: true });
          openerRef.current = null;
          onClose();
          if (done) onFinished();
        }}
      >
        {done ? (
          <div className={styles.done}>
            <div className={styles.head}>
              <h2 id={id("tt-done-title")} ref={doneTitleRef} tabIndex={-1}>
                Tack! Vi har fått din synpunkt.
              </h2>
              {closeButton}
            </div>
            <div className={styles.body}>
              <span className={styles.doneMark} aria-hidden="true">
                <Icon d="M5 12.5l4.5 4.5L19 7.5" />
              </span>
              {done.issueUrl ? (
                <p>
                  Den finns nu öppet på GitHub.{" "}
                  <a href={done.issueUrl} target="_blank" rel="noopener">
                    Se ärendet
                  </a>
                </p>
              ) : (
                <p>Bara föreningen kan läsa den.</p>
              )}
              {done.images > 0 && (
                <p>Bilderna skickas till föreningen med mejl.</p>
              )}
              {done.replyTo && (
                <p>Behöver vi svara skriver vi till {done.replyTo}.</p>
              )}
            </div>
            <div className={styles.foot}>
              <button
                type="button"
                className={`sb-btn ${styles.send}`}
                onClick={() => dlgRef.current?.close()}
              >
                Stäng
              </button>
            </div>
          </div>
        ) : (
          <form
            ref={formRef}
            className={styles.form}
            noValidate
            onSubmit={submit}
          >
            <div className={styles.head}>
              <h2 id={id("tt-title")}>Tyck till om Stamboken</h2>
              {closeButton}
            </div>
            <div className={styles.body}>
              <p className={styles.lead}>
                Berätta vad som krånglar eller vad du saknar. Vi läser allt.
              </p>

              <fieldset
                className={`${styles.field} ${errors.typ ? styles.invalid : ""}`}
                aria-describedby={id("tt-err-typ")}
              >
                <legend>Vad gäller det?</legend>
                <div className={styles.choice2}>
                  <label className={styles.choice}>
                    <input
                      type="radio"
                      name="typ"
                      value="fel"
                      id={id("typ-fel")}
                      checked={typ === "fel"}
                      onChange={() => {
                        setTyp("fel");
                        clearError("typ");
                      }}
                    />
                    <span>Något fungerar inte</span>
                  </label>
                  <label className={styles.choice}>
                    <input
                      type="radio"
                      name="typ"
                      value="onskemal"
                      checked={typ === "onskemal"}
                      onChange={() => {
                        setTyp("onskemal");
                        clearError("typ");
                      }}
                    />
                    <span>Jag önskar något</span>
                  </label>
                </div>
                {errors.typ && (
                  <p className={styles.err} id={id("tt-err-typ")}>
                    {errors.typ}
                  </p>
                )}
              </fieldset>

              <div className={styles.field}>
                <label htmlFor={id("tt-text")}>Beskriv med egna ord</label>
                <p className={styles.hint} id={id("tt-text-hint")}>
                  {HINT[typ || "fel"]}
                </p>
                <textarea
                  className={styles.input}
                  id={id("tt-text")}
                  name="text"
                  rows={5}
                  maxLength={5000}
                  aria-describedby={`${id("tt-text-hint")} ${id("tt-err-text")}`}
                  aria-invalid={errors.text ? true : undefined}
                  onInput={(e) =>
                    e.currentTarget.value.trim() && clearError("text")
                  }
                />
                {errors.text && (
                  <p className={styles.err} id={id("tt-err-text")}>
                    {errors.text}
                  </p>
                )}
              </div>

              {/* What is sent was read when Skicka was pressed: a change now would be lost. */}
              <fieldset className={styles.field} disabled={sending}>
                <span className={styles.label} id={id("tt-bild-label")}>
                  Bild, om du vill
                </span>
                <div
                  className={styles.imgBtns}
                  role="group"
                  aria-labelledby={id("tt-bild-label")}
                >
                  <button
                    type="button"
                    className="sb-btn sb-btn-secondary"
                    disabled={vy?.pending || (full && !vy)}
                    onClick={takeView}
                  >
                    <Icon>
                      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                      <circle cx="12" cy="13" r="3.5" />
                    </Icon>
                    <span>{vy ? "Ta om bilden" : "Ta bild av sidan"}</span>
                  </button>
                  <button
                    type="button"
                    className="sb-btn sb-btn-secondary"
                    disabled={vy?.pending || (full && !pek)}
                    onClick={startPointing}
                  >
                    <Icon>
                      <circle cx="12" cy="12" r="7" />
                      <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
                    </Icon>
                    <span>{pek ? "Peka om" : "Peka på sidan"}</span>
                  </button>
                  <button
                    type="button"
                    id={id("tt-attach")}
                    className="sb-btn sb-btn-secondary"
                    disabled={full}
                    onClick={() => fileRef.current?.click()}
                  >
                    <Icon>
                      <rect x="3" y="5" width="18" height="14" rx="2" />
                      <circle cx="9" cy="10" r="1.75" />
                      <path d="M21 16l-5-5-8 8" />
                    </Icon>
                    <span>Bifoga bild</span>
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={(e) => addFiles(e.currentTarget.files)}
                  />
                </div>
                <div className={styles.shots}>
                  {shots.map((s) => (
                    <div
                      key={s.id}
                      className={`${styles.shot} ${s.kind === "fil" || !s.url ? styles.shotSmall : ""}`}
                    >
                      {s.url && (
                        // eslint-disable-next-line @next/next/no-img-element -- a blob: preview
                        <img
                          src={s.url}
                          alt={
                            {
                              vy: "Bild av det som syntes i fönstret",
                              pek: "Bild av sidan med det du pekade på inringat",
                              fil: "Bifogad bild",
                            }[s.kind]
                          }
                        />
                      )}
                      <p className={styles.shotCap}>{s.cap}</p>
                      <div className={styles.shotActions}>
                        {s.kind === "vy" && (
                          <button
                            type="button"
                            className="sb-btn sb-btn-ghost"
                            disabled={s.pending}
                            onClick={takeView}
                          >
                            Ta om
                          </button>
                        )}
                        {s.kind === "pek" && (
                          <button
                            type="button"
                            className="sb-btn sb-btn-ghost"
                            disabled={vy?.pending}
                            onClick={startPointing}
                          >
                            Peka om
                          </button>
                        )}
                        <button
                          type="button"
                          className={styles.iconBtn}
                          aria-label="Ta bort bilden"
                          onClick={() => removeShot(s)}
                        >
                          <Icon d="M6 6l12 12M18 6L6 18" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                {errors.file && (
                  <p className={styles.err} role="alert">
                    {errors.file}
                  </p>
                )}
                <p className={styles.hint}>
                  {full
                    ? "Högst fyra bilder. Ta bort en om du vill lägga till en annan."
                    : "Bilder mejlas bara till föreningen. De läggs aldrig ut öppet."}
                </p>
                <p className={styles.hint}>
                  I bilden döljs det du har skrivit i fälten, men annan text på
                  sidan kan synas. Vill du visa vad du skrev, skriv det i
                  texten.
                </p>
              </fieldset>

              {loggedIn ? (
                <>
                  <fieldset className={styles.field}>
                    <legend>Vem får läsa det du skriver?</legend>
                    <label className={styles.radio}>
                      <input
                        type="radio"
                        name="vem"
                        value="privat"
                        defaultChecked
                      />
                      <span>
                        <strong>Bara föreningen</strong>
                        <small>De som utvecklar Stamboken läser den.</small>
                      </span>
                    </label>
                    <label className={styles.radio}>
                      <input type="radio" name="vem" value="publik" />
                      <span>
                        <strong>Alla</strong>
                        <small>
                          Den läggs ut öppet på GitHub, utan ditt namn. Skriv
                          inte andras namn eller individnummer.
                        </small>
                      </span>
                    </label>
                  </fieldset>
                </>
              ) : null}

              {user && (
                <div className={styles.field}>
                  {/* Logged in, the member's name and address always go to the association, never to GitHub. */}
                  <input
                    type="hidden"
                    name="kontakt"
                    value={`konto-${ownerId}`}
                  />
                  {address ? (
                    <>
                      <p>
                        {user.fullname
                          ? "Föreningen får ditt namn och din e-postadress, så att vi kan svara dig. De läggs aldrig ut på GitHub."
                          : "Föreningen får din e-postadress, så att vi kan svara dig. Den läggs aldrig ut på GitHub."}
                      </p>
                      <p className={styles.hint}>
                        {/* A tab of its own: what is typed here stays. */}
                        <MailAddressLine user={user} newTab />
                      </p>
                    </>
                  ) : (
                    <p>
                      {user.fullname
                        ? "Föreningen får ditt namn. Det läggs aldrig ut på GitHub."
                        : "Föreningen ser vilket konto du skickar från. Det läggs aldrig ut på GitHub."}
                    </p>
                  )}
                </div>
              )}

              {!address && (
                <div className={styles.field}>
                  <label htmlFor={id("tt-email")}>
                    {loggedIn
                      ? "Din e-postadress (frivillig)"
                      : "Din e-postadress"}
                  </label>
                  <p className={styles.hint} id={id("tt-email-hint")}>
                    {loggedIn
                      ? "Ditt konto har ingen giltig e-postadress. Skriv en om vi ska kunna svara dig."
                      : "Vi använder den bara för att svara dig."}
                  </p>
                  <input
                    className={styles.input}
                    type="email"
                    id={id("tt-email")}
                    name="email"
                    autoComplete="email"
                    inputMode="email"
                    aria-describedby={`${id("tt-email-hint")} ${id("tt-err-email")}`}
                    aria-invalid={errors.email ? true : undefined}
                    onInput={(e) =>
                      e.currentTarget.checkValidity() && clearError("email")
                    }
                  />
                  {errors.email && (
                    <p className={styles.err} id={id("tt-err-email")}>
                      {errors.email}
                    </p>
                  )}
                </div>
              )}

              <div className={styles.trap} aria-hidden="true">
                <label>
                  Lämna tomt
                  <input
                    type="text"
                    name="webbplats"
                    tabIndex={-1}
                    autoComplete="off"
                  />
                </label>
              </div>

              {errors.send && (
                <p
                  className={`${styles.err} ${styles.errSend}`}
                  id={id("tt-err-send")}
                  role="alert"
                >
                  {errors.send}
                  {errors.send === SIGNED_OUT && (
                    <>
                      {" "}
                      <a
                        href="/stamboken-online"
                        target="_blank"
                        rel="noopener"
                      >
                        Logga in
                      </a>
                    </>
                  )}
                </p>
              )}
            </div>
            <div className={styles.foot}>
              <button
                type="button"
                className="sb-btn sb-btn-ghost"
                onClick={() => dlgRef.current?.close()}
              >
                Avbryt
              </button>
              <button
                type="submit"
                className={`sb-btn ${styles.send}`}
                disabled={sending || shots.some((s) => s.pending)}
              >
                {sending ? "Skickar …" : "Skicka"}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}

export function TyckTillDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  // Nothing is built until the first opening; a new sheet (new inskick_id) after a receipt.
  const [seen, setSeen] = useState(open);
  const [generation, setGeneration] = useState(0);
  if (open && !seen) setSeen(true);
  if (!seen) return null;
  // In body: the link may sit in a footer with its own font size, or in a
  // banner that unmounts.
  return createPortal(
    <Sheet
      key={generation}
      open={open}
      onClose={onClose}
      onFinished={() => setGeneration((g) => g + 1)}
    />,
    document.body,
  );
}

/** A link-style button that owns its sheet. */
export function TyckTillLink({
  className,
  label,
  tour,
  host,
  children = "Tyck till",
}: {
  className?: string;
  label?: string;
  /** Target name for the tour (data-tour). */
  tour?: string;
  /** Where the button is shown instead of in place. */
  host?: Element | null;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const button = (
    <button
      type="button"
      className={className ?? styles.link}
      aria-label={label}
      data-tour={tour}
      onClick={() => setOpen(true)}
    >
      {children}
    </button>
  );
  return (
    <>
      {host ? createPortal(button, host) : button}
      <TyckTillDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

// Always at the right edge of every page (Jonas 2026-11-24), as the old site's feedback tab.
// While a dialog is open the tab moves into it (#537): MUI covers the rest of the page, hides it
// from screen readers and keeps focus in the dialog.
// Inside Stamboken the floating tab is left out on phones, where it covered buttons (#477); Tyck till
// is then in the menu and the footer. The row inside a dialog stays.
export function TyckTillTab({ hideOnPhone }: { hideOnPhone?: boolean }) {
  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => {
    const find = () => setHost(openDialog());
    find();
    const dialogs = new MutationObserver(find);
    dialogs.observe(document.body, { childList: true });
    return () => dialogs.disconnect();
  }, []);
  return (
    <TyckTillLink
      host={host}
      className={
        hideOnPhone && !host
          ? `${styles.sidetab} ${styles.notOnPhone}`
          : styles.sidetab
      }
      label="Tyck till om sidan"
      tour="tyck-till"
    >
      <span>Tyck till</span>
    </TyckTillLink>
  );
}
