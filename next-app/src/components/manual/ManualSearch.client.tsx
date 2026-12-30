"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { manualSearch, type SearchPage } from "@/lib/manualSearch";
import styles from "./ManualSearch.module.css";

type Search = ReturnType<typeof manualSearch>;

/**
 * The search field over the manual's questions, which give way to the answers
 * while something is typed. The text to search is fetched when the field is
 * first used, and the search runs here: nothing typed leaves the browser.
 */
export function ManualSearch({
  source,
  children,
}: {
  /** The address the text is fetched from. */
  source: string;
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
      const found = manualSearch((await response.json()) as SearchPage[]);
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
        <label htmlFor="manual-search">Sök i manualen</label>
        <input
          ref={field}
          id="manual-search"
          type="search"
          autoComplete="off"
          enterKeyHint="search"
          placeholder="Till exempel: sålt en kanin"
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
          "Sökningen fungerar inte just nu. Välj en fråga i stället."}
        {asked && !failed && !hits && "Söker …"}
        {hits && hits.length > 0 && `${hits.length} svar`}
        {hits && !hits.length && (
          <>
            Inget svar på ”{query.trim()}”. Prova ett annat ord, till exempel{" "}
            <em>sålt</em>, <em>kull</em> eller <em>lösenord</em>. Du kan också
            välja en fråga här nedanför.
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
