// The search in the manual (#817). It runs in the reader's browser over text the page has fetched, so what someone
// types is never sent anywhere. It knows the members' own words, inflected forms and misspellings.

/** A paragraph, step or table row of the manual. */
export type Block = {
  text: string;
  /** The heading above it, where that is not the page's title. */
  heading?: string;
};
export type SearchPage = {
  title: string;
  href: string;
  /** The first page's questions that lead here. */
  questions: string;
  /** Under 1 for a page that describes a screen: the steps come before it. */
  weight: number;
  blocks: Block[];
};
export type SearchHit = { title: string; href: string; excerpt: Mark[] };
type Mark = { text: string; hit: boolean };

// Each row is words that mean the same to a reader.
const SYNONYMS = [
  "död dött avliden avlida avled avlivad avliva dog borta",
  "slakt slaktad slaktat slakta",
  "sälja såld sålt sålde försäljning ägarbyte överlåta överlåtelse",
  "flytta flytt",
  "köpa köpt köpte köpare inköp",
  "papper pappersintyg pappret papperet stamtavla",
  "intyg certifikat bevis stamtavla",
  "stamtavla släktträd anor härstamning",
  "syskon släkt inavel provpara",
  "bevis kvitto försäljningsbevis",
  "foto bild fotografi kort fota fotografera",
  "adress adressändring flyttat gatuadress postadress",
  "telefon mobil mobilnummer telefonnummer",
  "mejl mail epost email e-post",
  "lösenord password inloggningsuppgifter",
  "kod engångskod",
  "logga inloggning login",
  "namn heter döpa",
  "ändra byta rätta korrigera redigera uppdatera",
  "fel felaktig felaktigt misstag råkade tokigt",
  "ångra radera avbryta återställa",
  "kull ungar födsel fött född valpar",
  "unge ungar",
  "parning para parat betäckning betäckt",
  "dräktig dräktighet",
  "inavel inavelsgrad släkt släktskap",
  "provpara provparning",
  "färg pälsfärg kulör",
  "familjemedlem familj fru man sambo make maka barn son dotter hustru",
  "skötare passa sköta hjälpa",
  "annons annonsera annonsen utannonsera",
  "årsrapport rapport årsredovisning inventering",
  "testmiljö öva prova träna demo",
  "rundtur visa",
  "nummer individnummer öronnummer",
  "förening föreningen utanför sällskapsdjur sällskap gx1 mx1",
  "hjälp kontakt support fråga ringa kontakta",
  "besättning kaninstall",
  "registrera anmäla lägga",
  "medlem medlemskap konto",
  "video film",
  "sidan skärm",
  "notis meddelande avisering",
];
const STOP =
  "jag du vi man en ett den det de som och eller att i på av till från för med om min mitt mina din ditt dina sin har hade är var vara blir blev ska skall kan kunna vill hur vad när vilken vilket gör göra gjort får få inte nu då så här där också redan min någon något några man ju nog bara mig dig sig hos vid ta tar funka funkar fungera fungerar in ut upp ner under efter innan står säger";

// Words that mean something else together than each on its own.
const PHRASES: [string, string][] = [
  ["skriv\\S* ut", "utskrift"],
  ["ta(r|git)? bort", "radera"],
  ["ladda\\S* upp", "uppladdning"],
  ["ladda\\S* (ner|ned|hem)", "nedladdning"],
  ["logga\\S* ut", "utloggning"],
];
// The same, only in what a reader types.
const TYPED_PHRASES: [string, string][] = [
  ["skriva? in", "registrera"],
  ["(funkar|fungerar) (inte|ej)|krånglar", "felmeddelanden"],
  ["väg(a|er)", "vikt"],
  ["säg(a|er) upp|gå(r|tt)? ur( föreningen)?", "avsluta"],
  ["komm(er|a)( inte| ej)? in", "logga in"],
];
const joined = (s: string, phrases: [string, string][]) =>
  phrases.reduce(
    (all, [phrase, word]) =>
      all.replace(new RegExp(`(?<!\\S)(${phrase})(?!\\S)`, "g"), word),
    s,
  );

const normal = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/(?<![ao])[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .replace(/e-post/g, "epost")
    .replace(/[^a-z0-9åäö]+/g, " ")
    .trim();
/** For a reader who types without the dots. */
const plainLetters = (s: string) => s.replace(/[åä]/g, "a").replace(/ö/g, "o");
const words = (s: string) =>
  joined(normal(s), PHRASES).split(" ").filter(Boolean);

// A rough Swedish stem: the ending goes, never so that less than three letters are left.
const ENDINGS =
  "ningarna ningar ningen ning ingar ingen ing arnas ernas orna arna erna ades ande ade ten ter are ens ets ar er or en et ad at an na ne a e t s n".split(
    " ",
  );
const stem = (w: string) => {
  const ending = ENDINGS.find(
    (e) =>
      w.length - e.length >= 3 &&
      w.endsWith(e) &&
      // "barn" and "kanin" have no ending
      !(e === "n" && /[^aeouyåäö]n$/.test(w)),
  );
  return ending ? w.slice(0, -ending.length) : w;
};
const stems = (s: string) => words(s).map(stem);

const stopWords = new Set(words(STOP));
const plainStopWords = new Set([...stopWords].map(plainLetters));
function synonymsOf(rows: string[]) {
  const synonyms = new Map<string, Set<string>>();
  for (const row of rows) {
    const same = stems(row);
    for (const w of same)
      synonyms.set(w, new Set([...(synonyms.get(w) ?? []), ...same]));
  }
  return synonyms;
}

/** Misspellings between two words, where two letters that changed places count as one; 9 when over max. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return 9;
  let before: number[] = [];
  let last = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        last[j] + 1,
        row[j - 1] + 1,
        last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = last;
    last = row;
  }
  return last[b.length] <= max ? last[b.length] : 9;
}

/** How well a word in the manual answers a word that was typed, 0 to 1. */
function likeness(typed: string, word: string): number {
  if (typed === word) return 1;
  if (word.length > 3 && typed.length > 3 && word.startsWith(typed))
    return 0.75;
  if (typed.length > 4 && word.includes(typed)) return 0.5;
  // most of it: "medlemsavgift" is not about "medlem"
  if (
    word.length > typed.length * 0.55 &&
    word.length > 4 &&
    typed.startsWith(word)
  )
    return 0.5;
  return 0;
}

/** The manual's words that answer one typed word, each with how well. */
type Term = Map<string, number>;

/** What the page fetches for its search. */
export type SearchSource = {
  pages: SearchPage[];
  /** Rows of words that mean the same, beyond the members' own. */
  words?: string[];
};

export function manualSearch({ pages, words: rows = [] }: SearchSource) {
  const synonyms = synonymsOf([...SYNONYMS, ...rows]);
  const index = pages.map((page) => ({
    page,
    title: new Set(stems(`${page.title} ${page.questions}`)),
    name: new Set(
      words(page.title)
        .filter((w) => !stopWords.has(w))
        .map(stem),
    ),
    blocks: page.blocks.map((block) => {
      const count = new Map<string, number>();
      for (const w of stems(block.text)) count.set(w, (count.get(w) ?? 0) + 1);
      return { block, heading: new Set(stems(block.heading ?? "")), count };
    }),
  }));
  // A word that few pages have says more than one that is everywhere.
  const pagesWith = new Map<string, number>();
  for (const { title, blocks } of index)
    for (const w of new Set([
      ...title,
      ...blocks.flatMap((b) => [...b.heading, ...b.count.keys()]),
    ]))
      pagesWith.set(w, (pagesWith.get(w) ?? 0) + 1);
  const value = (w: string) => Math.log(1 + index.length / pagesWith.get(w)!);

  function termOf(typed: string): Term {
    const term: Term = new Map();
    const add = (w: string, v: number) => {
      if (pagesWith.has(w) && v > (term.get(w) ?? 0)) term.set(w, v);
    };
    for (const w of pagesWith.keys()) {
      const like = likeness(typed, w);
      if (like) add(w, like);
    }
    for (const w of synonyms.get(typed) ?? []) add(w, 0.8);
    if ([...term.values()].some((v) => v >= 0.75)) return term;
    // No word fits: take the nearest spelling, also of a synonym.
    const max = typed.length > 6 ? 2 : typed.length > 3 ? 1 : 0;
    let best = max;
    let nearest: string[] = [];
    for (const w of new Set([...pagesWith.keys(), ...synonyms.keys()])) {
      const d =
        plainLetters(w) === typed
          ? 0
          : w.length > 2
            ? distance(typed, w, max)
            : 9;
      if (d > best) continue;
      if (d < best) nearest = [];
      best = d;
      nearest.push(w);
    }
    for (const w of nearest) {
      add(w, 0.7);
      for (const s of synonyms.get(w) ?? []) add(s, 0.55);
    }
    return term;
  }

  function termsOf(query: string): Term[] {
    const all = words(joined(normal(query), TYPED_PHRASES));
    const said = all.filter(
      (w) =>
        !stopWords.has(w) &&
        !(plainStopWords.has(w) && !pagesWith.has(stem(w))),
    );
    const typed = said.length ? said : all;
    // written apart: "pappers intyg", "års rapport"
    for (let i = 0; i < typed.length - 1; i++)
      if (pagesWith.has(stem(typed[i] + typed[i + 1])))
        typed.splice(i, 2, typed[i] + typed[i + 1]);
    return typed.map((w) => termOf(stem(w)));
  }

  return (query: string, max = 6): SearchHit[] => {
    const terms = termsOf(query);
    if (!terms.length) return [];
    const best = (term: Term, has: { has(w: string): boolean }) =>
      Math.max(
        0,
        ...[...term].map(([w, v]) => (has.has(w) ? v * value(w) : 0)),
      );
    const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

    const found = index
      .map(({ page, title, name, blocks }) => {
        const scored = blocks.map((b) => ({
          ...b,
          scores: terms.map((term) => {
            const times = sum([...term.keys()].map((w) => b.count.get(w) ?? 0));
            return (
              best(term, b.heading) * 1.5 +
              best(term, b.count) * (1 + Math.min(times, 4) * 0.12)
            );
          }),
        }));
        const top = scored.reduce(
          (a, b) => (sum(b.scores) > sum(a.scores) ? b : a),
          scored[0],
        );
        const each = terms.map(
          (term, i) =>
            Math.max(
              best(term, title) * 5,
              ...scored.map((b) => best(term, b.heading) * 3),
            ) + Math.max(0, ...scored.map((b) => b.scores[i])),
        );
        const covered = each.filter(Boolean).length / terms.length;
        const named =
          [...name].filter((w) => terms.some((t) => (t.get(w) ?? 0) >= 0.55))
            .length / (name.size || 1);
        const score =
          (1 + named * 0.5) *
          (sum(each) + sum(top?.scores ?? []) * page.weight) *
          covered ** 2 *
          page.weight;
        // The title says all that was asked for: the answer starts at the top.
        const whole = terms.every((t) =>
          [...name].some((w) => (t.get(w) ?? 0) >= 0.55),
        );
        return { page, top: whole ? blocks[0] : top, whole, covered, score };
      })
      .filter((p) => p.score > 0)
      .sort((a, b) => b.score - a.score);
    if (!found.length || found[0].covered < 0.5) return [];
    return found
      .filter((p) => p.score > found[0].score * 0.12)
      .slice(0, max)
      .map(({ page: { title, href, blocks }, top, whole }) => {
        if (!top) return { title, href, excerpt: [] };
        // A heading says little, and is in the page's list of contents too: go to the text below it.
        let at = blocks.indexOf(top.block);
        while (blocks[at].text === blocks[at].heading && blocks[at + 1]) at++;
        const { text } = top.block;
        const shown = blocks[at].text;
        return {
          title,
          href: whole ? href : href + textFragment(shown, blocks.slice(0, at)),
          excerpt: excerpt(text === shown ? text : `${text}: ${shown}`, terms),
        };
      });
  };
}

/** Lets the browser show the paragraph itself; one that cannot opens the page from the top. */
function textFragment(text: string, before: Block[]): string {
  const all = text.split(" · ")[0].split(" ");
  const start = (length: number) => all.slice(0, length).join(" ");
  let length = 8;
  // the browser stops at the first place that has it
  while (
    length < all.length &&
    before.some((b) => b.text.includes(start(length)))
  )
    length += 4;
  return `#:~:text=${encodeURIComponent(start(length)).replace(/-/g, "%2D")}`;
}

/** Some twenty words around the first hit, with the hits marked. */
function excerpt(text: string, terms: Term[]): Mark[] {
  const isHit = (w: string) => {
    const s = stem(normal(w).replace(/ /g, ""));
    return terms.some((t) => (t.get(s) ?? 0) >= 0.5);
  };
  const mark = (s: string) =>
    s
      .split(/([\p{L}\p{N}-]+)/u)
      .filter(Boolean)
      .map((part) => ({ text: part, hit: isHit(part) }));
  if (text.length < 150) return mark(text);
  const all = text.split(" ");
  const first = all.findIndex((w) => mark(w).some((m) => m.hit));
  const from = Math.max(0, first - 6);
  const cut = all.slice(from, from + 22).join(" ");
  return [
    ...(from ? [{ text: "… ", hit: false }] : []),
    ...mark(cut),
    ...(from + 22 < all.length ? [{ text: " …", hit: false }] : []),
  ];
}

const plain = (markdown: string) =>
  markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<([^<>\s]+[@:][^<>\s]+)>/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The paragraphs, steps and table rows of a section's Markdown. */
export function searchBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  let heading: string | undefined;
  let open = false; // whether the next line goes on with the last block
  for (const line of markdown.replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
    const title = /^#{2,4} (.+)$|^\*\*([^*]+)\*\*$/.exec(line);
    if (title) {
      heading = plain(title[1] ?? title[2]);
      blocks.push({ text: heading, heading });
      open = false;
    } else if (/^\|/.test(line)) {
      const cells = line.split("|").slice(1, -1).map(plain);
      // the row of dashes under a table's head, which takes the head with it
      if (cells.every((c) => /^:?-+:?$/.test(c))) blocks.pop();
      else blocks.push({ text: cells.join(" · "), heading });
      open = false;
    } else if (!line.trim()) open = false;
    else {
      const item = /^\s*(?:[-*]|\d+\.) (.*)$|^> ?(.*)$/.exec(line);
      const text = item ? (item[1] ?? item[2]) : line;
      if (open && !item?.[1]) blocks.at(-1)!.text += `\n${text}`;
      else blocks.push({ text, heading });
      open = true;
    }
  }
  return blocks
    .map((b) => ({ ...b, text: plain(b.text) }))
    .filter((b) => b.text.length > 2);
}
