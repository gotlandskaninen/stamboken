"use client";

// Search and filters for a server-rendered list whose filters live in the URL
// (#467). Each change replaces the URL, back on page 1, and the server page
// renders the result: the list answers while you type, as in Alla kaniner,
// and the address stays a link to the same list.

import {
  createContext,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FormControl, MenuItem, Select } from "@mui/material";
import ds from "@/styles/ds-admin.module.css";
import type { ListOption } from "@/lib/listParams";

/** How long the search waits after the last keystroke, as in Alla kaniner. */
export const SEARCH_DELAY_MS = 300;

type Filters = {
  set: (param: string, value: string) => void;
  pending: boolean;
};

const FiltersContext = createContext<Filters | null>(null);

function useFilters(): Filters {
  const filters = use(FiltersContext);
  if (!filters) throw new Error("ListFilters saknas runt filtret");
  return filters;
}

export function ListFilters({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  // The query the next change builds on. A second change made before the
  // first has rendered must keep the first, so this is ahead of `params`
  // while a change is on its way, and follows it once all have arrived
  // (back, forward, a sort or page link).
  const base = useRef(params.toString());
  useEffect(() => {
    if (!pending) base.current = params.toString();
  }, [params, pending]);

  const set = useCallback(
    (param: string, value: string) => {
      const next = new URLSearchParams(base.current);
      if (value) next.set(param, value);
      else next.delete(param);
      next.delete("page"); // a new result starts on its first page
      base.current = next.toString();
      const query = base.current;
      start(() =>
        router.replace(query ? `${pathname}?${query}` : pathname, {
          scroll: false,
        }),
      );
    },
    [pathname, router],
  );

  return <FiltersContext value={{ set, pending }}>{children}</FiltersContext>;
}

/** The toolbar. Enter never submits it: the fields apply themselves. */
export function ListToolbar({ children }: { children: ReactNode }) {
  return (
    <form
      role="search"
      className={ds["ad-grid-toolbar"]}
      onSubmit={(e) => e.preventDefault()}
    >
      {children}
    </form>
  );
}

/**
 * A value the user changes here and the URL holds. `current` is the value the
 * page applied to the list it shows, so the field never shows another one.
 * It follows `current` when the URL changes on its own (back, forward), never
 * while a change made here is on its way: a late answer must not overwrite
 * what is being typed.
 */
function useUrlValue(param: string, current: string) {
  const { set, pending } = useFilters();
  const [sent, setSent] = useState(current);
  const [value, setValue] = useState(current);
  if (!pending && current !== sent) {
    setSent(current);
    setValue(current);
  }
  const send = useCallback(
    (v: string) => {
      setSent(v);
      set(param, v);
    },
    [param, set],
  );
  return { value, setValue, sent, send };
}

export function ListSearch({
  param,
  value: applied,
  placeholder,
  label,
}: {
  param: string;
  /** The search the page applied. */
  value: string;
  placeholder: string;
  label: string;
}) {
  const { value, setValue, sent, send } = useUrlValue(param, applied.trim());
  const query = value.trim();
  useEffect(() => {
    if (query === sent) return;
    const timer = setTimeout(() => send(query), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query, sent, send]);

  return (
    <input
      type="text"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        if (query !== sent) send(query); // now, without the wait
      }}
      className={`sb-input ${ds["ad-search"]}`}
      placeholder={placeholder}
      aria-label={label}
    />
  );
}

/** A choice that applies at once. No value is always the first: "Alla" unless
 * `allLabel` names it. */
export function ListSelect({
  param,
  value: applied,
  label,
  options,
  width,
  allLabel = "Alla",
}: {
  param: string;
  /** The choice the page applied. */
  value: string;
  label: string;
  options: ListOption[];
  width: number;
  allLabel?: string;
}) {
  // A value the list does not offer shows as Alla.
  const current = options.some((o) => o.value === applied) ? applied : "";
  const { value, setValue, send } = useUrlValue(param, current);
  const labelId = `list-filter-${param}`;
  return (
    <FormControl size="small" className={ds["ad-filter"]}>
      <span className={ds["ad-filter-label"]} id={labelId}>
        {label}
      </span>
      <Select
        name={param}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          send(e.target.value);
        }}
        labelId={labelId}
        displayEmpty
        sx={{ width }}
      >
        <MenuItem value="">{allLabel}</MenuItem>
        {options.map((o) => (
          <MenuItem key={o.value} value={o.value}>
            {o.label}
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );
}

/**
 * The list and its page links, dimmed and inert while a new result is on its
 * way: a page or sort link drawn for the old result would drop the new search.
 */
export function ListResults({ children }: { children: ReactNode }) {
  const { pending } = useFilters();
  return (
    <div
      aria-busy={pending}
      inert={pending}
      className={pending ? ds["ad-pending"] : undefined}
    >
      {children}
    </div>
  );
}
