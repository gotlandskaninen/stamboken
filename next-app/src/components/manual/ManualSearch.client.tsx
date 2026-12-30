"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { manualSearch, type SearchSource } from "@/lib/manualSearch";
import styles from "./ManualSearch.module.css";

type Search = ReturnType<typeof manualSearch>;

/**
 * The search field over the manual's questions, which give way to the answers
 * while something is typed. The text to search is fetched when the field is
 * first used, and the search runs here: nothing typed leaves the browser.
 */
export function ManualSearch({
  source,
  label,
  example,
  words,
  children,
}: {
  /** The address the text is fetched from. */
  source: string;
  label: string;
  /** Shown in the empty field. */
  example: string;
  /** Words that have an answer, for whoever got none. */
  words: [string, string, string];
  children: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<Search | null>(null);
  const [failed, setFailed] = useState(false);
  const loading = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const answers = useRef<HTMLUListElement>(null);

  async function load() {
    if (loading.current) return;
    loading.current = true;
    try {
      const response = await fetch(source);
      if (!response.ok) throw new Error(String(response.status));
      const found = manualSearch((await response.json()) as SearchSource);
      setSearch(() => found);
      setFailed(false);
    } catch {
      loading.current = false; // the next key tries again
      setFailed(true);
    }
  }

  // Typed before the page was ready, or back from an answer: search for it.
  useEffect(() => {
    const last: unknown =
      field.current?.value || window.history.state?.manualSearch;
    if (typeof last !== "string" || !last) return;
    setQuery(last);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function remember(manualSearch: string) {
    window.history.replaceState({ ...window.history.state, manualSearch }, "");
  }

  const asked = query.trim().length > 1;
  const hits = asked && search ? search(query) : null;
  return (
    <>
      {/* no form: Enter would reload the page, and empty the field, before the page is ready */}
      <div role="search" className={styles.search}>
        <label htmlFor="manual-search">{label}</label>
        <input
          ref={field}
          id="manual-search"
          type="search"
          autoComplete="off"
          enterKeyHint="search"
          placeholder={`Till exempel: ${example}`}
          value={query}
          onFocus={() => void load()}
          onKeyDown={(e) => {
            if (e.key === "Enter") answers.current?.querySelector("a")?.focus();
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            // an earlier search must not come back in place of this one
            if (window.history.state?.manualSearch) remember("");
            void load();
          }}
        />
      </div>
      <p role="status" className={styles.status}>
        {asked &&
          failed &&
          "Sökningen fungerar inte just nu. Välj i listan i stället."}
        {asked && !failed && !hits && "Söker …"}
        {hits && hits.length > 0 && `${hits.length} svar`}
        {hits && !hits.length && (
          <>
            Inget svar på ”{query.trim()}”. Prova ett annat ord, till exempel{" "}
            <em>{words[0]}</em>, <em>{words[1]}</em> eller <em>{words[2]}</em>.
            Du kan också välja i listan här nedanför.
          </>
        )}
      </p>
      {hits && hits.length > 0 ? (
        <ul
          ref={answers}
          className={styles.answers}
          onClickCapture={() => remember(query)}
        >
          {hits.map(({ title, href, excerpt }) => (
            <li key={href}>
              {/* a full page load: only then does the browser go to the paragraph in the address */}
              <a href={href}>
                <strong>{title}</strong>
                <span>
                  {excerpt.map(({ text, hit }, i) =>
                    hit ? <mark key={i}>{text}</mark> : text,
                  )}
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        children
      )}
    </>
  );
}
