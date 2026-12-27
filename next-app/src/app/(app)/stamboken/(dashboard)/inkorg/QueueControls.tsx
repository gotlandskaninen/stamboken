"use client";

import { useRouter } from "next/navigation";
import { useMode } from "@/lib/mode-context";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import {
  assignFrom,
  assignHerd,
  assignItem,
  previewHerd,
  type AssignPreview,
} from "./actions";
import { QueueUndoStatus, useQueueUndo } from "./QueueUndo";
import { queueHref, shownAssignment, type InboxItem, type Person } from "./lib";
import styles from "./inkorg.module.css";

function PersonSelect({
  people,
  value,
  onChange,
  label,
}: {
  people: Person[];
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  const { t } = useTranslation();
  return (
    <select
      className="sb-input"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
      data-tyck-till="ifyllt"
    >
      <option value="">{t("queueAssignment.choose")}</option>
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

export function AssignItem({
  item,
  people,
  location,
}: {
  item: Pick<
    InboxItem,
    "id" | "assigned_to" | "assigned_at" | "state" | "state_changed_at"
  >;
  people: Person[];
  /** Where the undo shows: in the case, or above the list. */
  location?: "list";
}) {
  const { id } = item;
  const { t } = useTranslation();
  const env = useMode();
  const { offerUndo } = useQueueUndo();
  const [pending, start] = useTransition();
  const [to, setTo] = useState("");
  const [error, setError] = useState("");
  const person = people.find((p) => p.id === Number(to));
  const assign = () => {
    if (!person) return;
    start(async () => {
      // what the page shows: a newer assignment is refused, not overwritten (#741)
      const res = await assignItem(id, person.id, env, {
        ...shownAssignment(item),
        state: item.state,
        state_changed_at: item.state_changed_at,
      });
      if (!res.ok) {
        if (res.problem.status === 409) {
          setTo("");
          // the list is read again, and the row may be gone with what it says
          if (location === "list")
            return offerUndo(
              null,
              t("queueAssignment.notAssigned", {
                id,
                detail: res.problem.detail,
              }),
              location,
            );
        }
        return setError(res.problem.detail);
      }
      setError("");
      offerUndo(
        res.data.undo,
        t("queueAssignment.assignedItem", { id, name: person.name }),
        location,
      );
    });
  };
  return (
    <div className={styles.rowActions}>
      {location === "list" && (
        <span aria-hidden="true">{t("queueAssignment.giveTo")}</span>
      )}
      <PersonSelect
        people={people}
        value={to}
        onChange={setTo}
        label={t("queueAssignment.assignTo", { id })}
      />
      {/* in the list only once there is someone to give it to: a grey button on every row says nothing */}
      {(location !== "list" || person) && (
        <button
          type="button"
          className="sb-btn sb-btn-secondary"
          disabled={pending || !person}
          onClick={assign}
        >
          {t("queueAssignment.assign")}
        </button>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}

/** #743 "Är någon borta?": the list then shows what that person has. */
export function ChooseAway({
  people,
  chosen,
  query,
}: {
  people: Person[];
  chosen: number | null;
  query: string;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [next, setNext] = useState("");
  return (
    <div className={styles.away} id="borta">
      <h2>{t("queueAssignment.awayTitle")}</h2>
      <p>{t("queueAssignment.awayWhy")}</p>
      <PersonSelect
        people={people}
        value={pending ? next : chosen ? String(chosen) : ""}
        onChange={(value) => {
          setNext(value);
          start(() =>
            router.push(
              queueHref(query, {
                ansvarig: value || null,
                // from the closed cases to the open ones
                mode: null,
                order: null,
                offset: null,
                arende: null,
                grupp: null,
                herd: null,
                bought: null,
                exact: null,
                visa: null,
              }),
            ),
          );
        }}
        label={t("queueAssignment.awayTitle")}
      />
      <p aria-live="polite">{pending && t("queueAssignment.awayLoading")}</p>
    </div>
  );
}

/** Above that person's cases: all of them to someone else, in one step that can be undone. */
export function GiveAll({
  from,
  people,
  preview,
  listed,
}: {
  from: Person;
  people: Person[];
  preview: AssignPreview;
  /** How many the list shows: also those of a genebank the user only helps in. */
  listed: number;
}) {
  const { t } = useTranslation();
  const env = useMode();
  const { offerUndo } = useQueueUndo();
  const [pending, start] = useTransition();
  const [to, setTo] = useState("");
  const [error, setError] = useState("");
  const person = people.find((p) => p.id === Number(to));
  const { total } = preview;
  const give = () => {
    if (!person) return;
    start(async () => {
      const res = await assignFrom(from.id, person.id, preview.revision, env);
      setError(res.ok ? "" : res.problem.detail);
      if (res.ok)
        offerUndo(
          res.data.undo,
          t("queueAssignment.assignedCount", {
            count: res.data.assigned.length,
            name: person.name,
          }),
          "list",
        );
    });
  };
  return (
    <div className={styles.giveAll}>
      <h2>
        {listed
          ? t("queueAssignment.awayHas", { count: listed, name: from.name })
          : t("queueAssignment.awayNone", { name: from.name })}
      </h2>
      {total > 0 && (
        <div className={styles.rowActions}>
          <span aria-hidden="true">{t("queueAssignment.giveAll")}</span>
          <PersonSelect
            people={people}
            value={to}
            onChange={setTo}
            label={t("queueAssignment.giveAll")}
          />
          <button
            type="button"
            className="sb-btn"
            disabled={pending || !person}
            onClick={give}
          >
            {t("queueAssignment.assignCount", { count: total })}
          </button>
        </div>
      )}
      {total < listed && (
        <p>{t("queueAssignment.awayOthers", { count: listed - total })}</p>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}

type PreviewResult = Awaited<ReturnType<typeof previewHerd>>;

export function AssignHerd({
  people,
  defaultHerd = "",
}: {
  people: Person[];
  /** "Tilldela alla öppna ärenden i besättningen" from a case (#404): opened with the herd filled in. */
  defaultHerd?: string;
}) {
  const { t, i18n } = useTranslation();
  const env = useMode();
  const { offerUndo, revision } = useQueueUndo();
  const [pending, start] = useTransition();
  const [herd, setHerd] = useState(defaultHerd);
  // it stands below the groups: the link from a case leads to the form, not to the top of the list
  const form = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!defaultHerd) return;
    form.current?.querySelector("select")?.focus({ preventScroll: true });
    form.current?.scrollIntoView?.({ block: "center" });
  }, [defaultHerd]);
  const [to, setTo] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loaded, setLoaded] = useState<{
    key: string;
    result: PreviewResult;
  } | null>(null);
  const code = herd.trim().toUpperCase();
  const key = `${code}/${revision}/${refresh}`;
  const result = loaded?.key === key ? loaded.result : null;
  const preview = result?.ok ? result.data : null;
  const person = people.find((p) => p.id === Number(to));
  const others = preview?.assignees.filter((p) => p.id !== Number(to)) ?? [];
  const othersCount = others.reduce((sum, p) => sum + p.count, 0);

  // Look up the whole herd, independently of the list's pagination and filters.
  useEffect(() => {
    if (!code) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      const result = await previewHerd(code);
      if (active) setLoaded({ key, result });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [key, code]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!preview?.total || !person || pending) return;
    setError("");
    start(async () => {
      const res = await assignHerd(code, person.id, preview.revision, env);
      if (!res.ok) {
        setError(res.problem.detail);
        if (res.problem.status === 409) setRefresh((v) => v + 1);
        return;
      }

      offerUndo(
        res.data.undo,
        t("queueAssignment.assignedCount", {
          count: res.data.assigned.length,
          name: person.name,
        }),
        "herd",
      );
    });
  }

  return (
    <details
      ref={form}
      className={styles.assignHerd}
      open={defaultHerd ? true : undefined}
    >
      <summary>{t("queueAssignment.herdTitle")}</summary>
      <form className={styles.filters} onSubmit={submit}>
        <label>
          {t("queueAssignment.herd")}
          <input
            className="sb-input"
            value={herd}
            onChange={(e) => {
              setHerd(e.target.value);
              setError("");
            }}
            placeholder={t("queueAssignment.example")}
            autoComplete="off"
            required
          />
        </label>
        <label>
          {t("queueAssignment.to")}
          <PersonSelect
            people={people}
            value={to}
            onChange={(value) => {
              setTo(value);
              setError("");
            }}
            label={t("queueAssignment.to")}
          />
        </label>
        <div className={styles.assignPreview} aria-live="polite">
          {preview &&
            (preview.total ? (
              <>
                <strong>
                  {t("queueAssignment.count", {
                    count: preview.total,
                    herd: code,
                  })}
                </strong>
                {othersCount > 0 &&
                  t("queueAssignment.others", {
                    count: othersCount,
                    names: new Intl.ListFormat(i18n.language).format(
                      others.map((p) => p.name),
                    ),
                  })}
                .
              </>
            ) : (
              t("queueAssignment.none")
            ))}
        </div>
        {result && !result.ok && (
          <div>
            <p role="alert" className={styles.error}>
              {result.problem.detail}
            </p>
            <button
              type="button"
              className="sb-btn sb-btn-secondary"
              onClick={() => setRefresh((v) => v + 1)}
            >
              {t("queueAssignment.retry")}
            </button>
          </div>
        )}
        <button
          type="submit"
          className="sb-btn"
          disabled={pending || !person || !preview?.total}
        >
          {preview?.total
            ? t("queueAssignment.assignCount", { count: preview.total })
            : t("queueAssignment.assign")}
        </button>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <QueueUndoStatus location="herd" />
      </form>
    </details>
  );
}
