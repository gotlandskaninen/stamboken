import {
  afterEach,
  beforeEach,
  describe as suite,
  expect,
  it,
  vi,
} from "vitest";

const toSvg = vi.fn();
vi.mock("html-to-image", () => ({
  toSvg: (...a: unknown[]) => toSvg(...a),
}));

import {
  captureAround,
  captureView,
  describe,
  hideFilledIn,
  pickable,
  shrink,
} from "../pointing";

function html(markup: string): HTMLElement {
  document.body.innerHTML = markup;
  return document.body.firstElementChild as HTMLElement;
}

suite("describe", () => {
  it("names what was pointed at", () => {
    const cases: [string, string][] = [
      ["<button>Spara kull</button>", "knappen ”Spara kull”"],
      ["<a href='#'>Källkod</a>", "länken ”Källkod”"],
      ["<h2>Kaniner</h2>", "rubriken ”Kaniner”"],
      ["<ul><li>Ada G9999-2601</li></ul>", "raden ”Ada G9999-2601”"],
      [
        "<table><tbody><tr><td>Berit</td></tr></tbody></table>",
        "raden ”Berit”",
      ],
      ["<input value='Ada'>", "fältet"],
      ["<p>Några ord</p>", "texten ”Några ord”"],
    ];
    for (const [markup, want] of cases) {
      document.body.innerHTML = markup;
      const el = document.body.querySelector(
        "button, a, h2, li, tr, input, p",
      )!;
      expect(describe(el)).toBe(want);
    }
  });

  it("names a row in a facts list", () => {
    const el = html(
      "<dl class='facts'><div><dt>Född</dt> <dd>2026-11-02</dd></div></dl>",
    ).querySelector("div")!;
    expect(describe(el)).toBe("raden ”Född 2026-11-02”");
  });

  it("puts a space between blocks and a stat cell's label first", () => {
    const cell = html(
      "<div class='cell'><div>inga</div><div class='sb-stat-label'>Besättningar</div></div>",
    );
    expect(describe(cell)).toBe("texten ”Besättningar: inga”");
    document.body.innerHTML =
      "<table><tbody><tr><td>Ada</td><td>G9999-2601</td><td>Hona</td></tr></tbody></table>";
    expect(describe(document.querySelector("tr")!)).toBe(
      "raden ”Ada G9999-2601 Hona”",
    );
    const card = html(
      "<div class='card'><h2>Kullen</h2><p>Född<br>2026-11-02</p></div>",
    );
    expect(describe(card)).toBe("rutan ”Kullen Född 2026-11-02”");
  });

  it("takes a whole stat cell for a tap on its value or label, not the strip", () => {
    document.body.innerHTML =
      "<div class='strip'>" +
      "<div class='cell'><div class='v'>7</div><div class='sb-stat-label'>Aktiva kaniner</div></div>" +
      "<div class='cell'><div>3</div><div class='sb-stat-label'>Avelsdjur</div></div></div>";
    const q = (sel: string) => document.querySelector(sel)!;
    expect(describe(pickable(q(".v")))).toBe("texten ”Aktiva kaniner: 7”");
    expect(describe(pickable(q(".sb-stat-label")))).toBe(
      "texten ”Aktiva kaniner: 7”",
    );
    expect(describe(q(".strip"))).toBe("texten ”7 Aktiva kaniner 3 Avelsdjur”");
  });

  it("parts text before a nested block in a cell", () => {
    document.body.innerHTML =
      "<table><tbody><tr><td>Inloggning<div>login_handler</div></td><td>10 anrop per timme</td></tr></tbody></table>";
    expect(describe(document.querySelector("tr")!)).toBe(
      "raden ”Inloggning login_handler 10 anrop per timme”",
    );
  });

  it("leaves hidden parts of a field label out", () => {
    document.body.innerHTML =
      "<label for='f'>Kod <span data-tyck-till='dolj'>DOLD</span></label><input id='f' value='x'>" +
      "<label for='g' data-tyck-till='dolj'>DOLD</label><input id='g' placeholder='Sök' value='y'>";
    expect(describe(document.getElementById("f")!)).toBe("fältet ”Kod”");
    expect(describe(document.getElementById("g")!)).toBe("fältet ”Sök”");
  });

  it("cuts long text at 50 characters", () => {
    const el = html(`<p>${"a".repeat(60)}</p>`);
    expect(describe(el)).toBe(`texten ”${"a".repeat(50)}…”`);
  });

  it("gives no text for something hidden, nor for what is inside it", () => {
    const el = html(
      "<footer><span data-tyck-till='dolj'>token 1234</span></footer>",
    );
    const span = el.querySelector("span")!;
    expect(describe(span)).toBe("en dold uppgift");
    document.body.innerHTML =
      "<div data-tyck-till='dolj'><b>token 1234</b></div>";
    expect(describe(document.querySelector("b")!)).toBe("en dold uppgift");
  });

  it("names a field by its label, never by what is typed in it", () => {
    document.body.innerHTML =
      "<label for='e'>E-post</label><input id='e' value='anna@example.org'>" +
      "<input aria-label='Kod' value='Brokig-1234'>" +
      "<input placeholder='Sök kanin' value='G9999-2601'>" +
      "<div class='card'><h2>Anteckning</h2><textarea>hemlig text</textarea></div>";
    const q = (sel: string) => document.body.querySelector(sel)!;
    expect(describe(q("#e"))).toBe("fältet ”E-post”");
    expect(describe(q("[aria-label]"))).toBe("fältet ”Kod”");
    expect(describe(q("[placeholder]"))).toBe("fältet ”Sök kanin”");
    expect(describe(q(".card"))).toBe("rutan ”Anteckning”");
    expect(describe(q("textarea"))).toBe("fältet");
  });

  it("leaves the choices of a list out, also when the label wraps it", () => {
    document.body.innerHTML =
      "<label>Handläggare <select><option>Alla</option><option>Test Person</option></select></label>";
    const q = (sel: string) => document.body.querySelector(sel)!;
    expect(describe(q("select"))).toBe("fältet ”Handläggare”");
    expect(describe(q("label"))).toBe("texten ”Handläggare”");
  });

  it("never says what is in an editable part or an open list of suggestions", () => {
    document.body.innerHTML =
      "<div class='card'><h2>Datum</h2><span contenteditable='true'>2026</span><ul role='listbox'><li role='option'>Test Person</li></ul></div>";
    const q = (sel: string) => document.body.querySelector(sel)!;
    expect(describe(q(".card"))).toBe("rutan ”Datum”");
    expect(describe(q("li"))).toBe("en dold uppgift");
  });

  it("names a part of a date field by the field, not by the date", () => {
    document.body.innerHTML =
      "<div class='MuiFormControl-root'><label>Säljdatum</label><div class='MuiPickersSectionList-root' contenteditable='false'><span role='spinbutton' contenteditable='true' aria-valuenow='2026'>2026</span></div></div>" +
      "<p><span contenteditable='true'>Testadress 17</span></p>";
    expect(describe(document.querySelector("[role=spinbutton]")!)).toBe(
      "fältet ”Säljdatum”",
    );
    expect(
      describe(document.querySelector("span[contenteditable]:not([role])")!),
    ).toBe("fältet");
    expect(describe(document.querySelector("p")!)).toBe("texten");
    document.body.innerHTML =
      "<div class='MuiFormControl-root'><label>Säljdatum</label><div class='MuiInputAdornment-root'><button aria-label='Choose date, selected date is Dec 15, 2026'></button></div></div>";
    expect(describe(document.querySelector("button")!)).toBe(
      "fältet ”Säljdatum”",
    );
  });

  it("reads .value from nothing", () => {
    document.body.innerHTML =
      "<ul><li value='3'>Ada</li></ul><progress value='0.5'></progress><button value='x'>Spara</button>";
    const q = (sel: string) => document.body.querySelector(sel)!;
    expect(describe(q("li"))).toBe("raden ”Ada”");
    expect(describe(q("progress"))).toBe("texten");
    expect(describe(q("button"))).toBe("knappen ”Spara”");
  });

  it("leaves a hidden part out of the text of its parent", () => {
    const el = html(
      "<footer>Be säljaren <span data-tyck-till='dolj'>token 1234</span></footer>",
    );
    expect(describe(el)).not.toContain("1234");
  });
});

const FIELDS = "input, textarea, select";

// As html-to-image copies: the typed value becomes the copy's attribute or text.
function copyOf(root: Element): HTMLElement {
  const copy = root.cloneNode(true) as HTMLElement;
  const live = root.querySelectorAll<HTMLInputElement>(FIELDS);
  copy.querySelectorAll(FIELDS).forEach((n, i) => {
    if (n.matches("textarea")) n.textContent = live[i].value;
    if (n.matches("input")) n.setAttribute("value", live[i].value);
  });
  return copy;
}

suite("hideFilledIn", () => {
  const hidden = (markup: string, change?: (root: HTMLElement) => void) => {
    const root = html(`<form>${markup}</form>`);
    change?.(root);
    const before = root.innerHTML;
    const copy = copyOf(root);
    hideFilledIn(copy, [...root.querySelectorAll(FIELDS)]);
    expect(root.innerHTML).toBe(before); // the page itself is never changed
    return copy;
  };
  const values = (copy: Element) =>
    [...copy.querySelectorAll("input")].map((n) => n.getAttribute("value"));

  it("says only that a field is filled in, whatever kind it is", () => {
    const copy = hidden(
      "<input value='Test Köpare'><input type='email' value='kopare@example.com'>" +
        "<input type='date' value='2026-12-15'><input type='nytt' value='okänt'>" +
        "<textarea>Påhittade gatan 1</textarea>" +
        "<div contenteditable='true'>Påhittade gatan 2</div><div role='textbox'>Påhittade gatan 3</div>",
    );
    expect(values(copy)).toEqual(["ifyllt", "ifyllt", "ifyllt", "ifyllt"]);
    expect(copy.querySelector("[type=date]")).toBeNull(); // it could not hold the word
    expect(copy.textContent).toBe("ifylltifylltifyllt");
  });

  it("leaves an empty field empty", () => {
    const copy = hidden(
      "<input placeholder='Namn'><textarea></textarea><div contenteditable='true'></div>",
    );
    expect(values(copy)).toEqual([""]);
    expect(copy.textContent).toBe("");
  });

  it("shows ticks and choices as they are now, not as they began", () => {
    const copy = hidden(
      "<input type='checkbox' value='1'><input type='radio' value='a' checked>" +
        "<select><option value='1' selected>Hona</option><option value='2'>Hane</option></select>",
      (root) => {
        const [box, radio] = root.querySelectorAll("input");
        box.checked = true;
        radio.checked = false;
        root.querySelector("select")!.value = "2";
      },
    );
    const [box, radio] = copy.querySelectorAll("input");
    expect(box.hasAttribute("checked")).toBe(true);
    expect(radio.hasAttribute("checked")).toBe(false);
    expect(copy.querySelector("select")!.textContent).toBe("Hane");
  });

  it("hides a choice that is a person, but not that nothing is chosen", () => {
    const list = (value: string) =>
      hidden(
        "<select data-tyck-till='ifyllt'><option value=''>Välj person</option><option value='7'>Test Person</option></select>",
        (root) => (root.querySelector("select")!.value = value),
      ).textContent;
    expect(list("7")).toBe("ifyllt");
    expect(list("")).toBe("Välj person");
  });

  it("hides a date in MUI's date field and keeps the format of an empty one", () => {
    const field = (parts: string) =>
      hidden(
        `<div role='group'><div class='MuiPickersSectionList-root' contenteditable='false'>${parts}</div></div>`,
      ).textContent;
    expect(
      field(
        "<span><span role='spinbutton' contenteditable='true' aria-valuenow='2026'>2026</span>-</span><span><span role='spinbutton' contenteditable='true'>MM</span></span>",
      ),
    ).toBe("ifyllt");
    expect(
      field(
        "<span><span role='spinbutton' contenteditable='true' aria-valuetext='Tom'>ÅÅÅÅ</span></span>",
      ),
    ).toBe("ÅÅÅÅ");
  });

  it("hides what is marked, also a photo", () => {
    const copy = hidden(
      "<p>G1 (<span data-tyck-till='dolj'>Test Köpare</span>)</p><img data-tyck-till='dolj' src='data:x' alt='Foto'>",
    );
    expect(copy.querySelector("p")!.textContent).toBe("G1 (dolt)");
    expect(copy.querySelector("img")!.hasAttribute("src")).toBe(false);
  });
});

suite("captureAround", () => {
  const drawImage = vi.fn();
  let drawn = "";
  // The copy as html-to-image gives it: an SVG with the page in it, as a data URL.
  const svgOf = (root: Element) =>
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject>${new XMLSerializer().serializeToString(copyOf(root))}</foreignObject></svg>`,
    )}`;
  beforeEach(() => {
    drawImage.mockReset();
    toSvg.mockReset();
    toSvg.mockImplementation(
      async (root: HTMLElement, o: { filter: (n: Node) => boolean }) => {
        root.querySelectorAll("*").forEach((n) => o.filter(n));
        return svgOf(root);
      },
    );
    HTMLImageElement.prototype.decode = async function () {
      drawn = decodeURIComponent(this.src);
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillRect: vi.fn(),
      drawImage,
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) =>
      cb(new Blob(["x"], { type: "image/jpeg" })),
    );
  });
  afterEach(() => vi.restoreAllMocks());

  it("copies the page without what is marked hidden, and keeps its box", async () => {
    const root = html(
      "<main><p id='a'>Synligt</p><span data-tyck-till='dolj'><i id='b'>token</i></span><canvas data-tyck-till='dolj'></canvas><div data-tyck-ui=''></div><script>self.__next_f.push('Test Köpare')</script></main>",
    );
    const blob = await captureAround(root.querySelector("#a")!, document.body);
    expect(blob?.type).toBe("image/jpeg");
    const { filter } = toSvg.mock.calls[0][1] as {
      filter: (n: Node) => boolean;
    };
    const q = (sel: string) => document.querySelector(sel)!;
    expect(filter(q("#a"))).toBe(true);
    expect(filter(q("#b"))).toBe(false);
    expect(filter(q("#b").firstChild!)).toBe(false);
    expect(filter(q("span"))).toBe(true);
    expect(filter(q("span").firstChild!)).toBe(false);
    expect(filter(q("canvas"))).toBe(false);
    expect(filter(q("[data-tyck-ui]"))).toBe(false);
    expect(filter(q("script"))).toBe(false);
    expect(filter(document.createTextNode("text"))).toBe(true);
  });

  it("draws the typed text as filled in, and leaves the field alone", async () => {
    const root = html("<div><input id='a'></div>");
    const field = root.querySelector("input")!;
    field.value = "Test Köpare";
    await captureAround(field, root);
    expect(drawn).toContain('value="ifyllt"');
    expect(drawn).not.toContain("Test Köpare");
    expect(field.value).toBe("Test Köpare");
  });

  it("hides what was typed when the copy was made, also if the field is emptied after", async () => {
    const root = html("<div><input><textarea></textarea></div>");
    const [field, area] = [
      root.querySelector("input")!,
      root.querySelector("textarea")!,
    ];
    field.value = "Test Köpare";
    area.value = "Påhittade gatan 1";
    toSvg.mockImplementationOnce(
      async (r: HTMLElement, o: { filter: (n: Node) => boolean }) => {
        r.querySelectorAll("*").forEach((n) => o.filter(n));
        const svg = svgOf(r);
        field.value = area.value = "";
        return svg;
      },
    );
    await captureAround(field, root);
    expect(drawn).not.toContain("Test Köpare");
    expect(drawn).not.toContain("Påhittade");
  });

  it("draws a dialog as it is scrolled, without scrolling it", async () => {
    const root = html(
      "<div><div class='MuiDialogContent-root'><p id='a'>Mitt</p></div></div>",
    );
    const content = root.firstElementChild!;
    content.scrollTop = 250;
    await captureAround(root.querySelector("#a")!, root);
    expect(drawn).toContain("translateY(-250px)");
    expect(content.scrollTop).toBe(250);
    expect(root.innerHTML).not.toContain("translateY");
  });

  it("draws the part around the element, at the screen's scale", async () => {
    vi.stubGlobal("devicePixelRatio", 2);
    const root = html("<main><p id='a'>Mitt</p></main>");
    const rect = (el: Element, r: Partial<DOMRect>) =>
      vi.spyOn(el, "getBoundingClientRect").mockReturnValue(r as DOMRect);
    rect(root, { top: 0, left: 0, width: 375, height: 8000 });
    rect(root.querySelector("#a")!, {
      top: 4000,
      left: 0,
      width: 100,
      height: 20,
    });
    await captureAround(root.querySelector("#a")!, root);
    vi.unstubAllGlobals();
    // h = min(768, 469, 8000) = 469; top = 4010 - 234.5 = 3775.5, at scale 2.
    expect(drawImage).toHaveBeenCalledWith(
      expect.anything(),
      0,
      -7551,
      750,
      16000,
    );
  });

  it("crops where the element was when the copy was made", async () => {
    const root = html("<main><p id='a'>Mitt</p></main>");
    const p = root.querySelector("#a")!;
    let top = 4000;
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue({
      top: 0,
      left: 0,
      width: 375,
      height: 8000,
    } as DOMRect);
    vi.spyOn(p, "getBoundingClientRect").mockImplementation(
      () => ({ top, left: 0, width: 100, height: 20 }) as DOMRect,
    );
    toSvg.mockImplementationOnce(async (r: HTMLElement) => {
      top = 100; // scrolled while the copy was drawn
      return svgOf(r);
    });
    await captureAround(p, root);
    // as when nothing moved: h = 469, top = 4010 - 234.5 = 3775.5
    expect(drawImage.mock.calls[0][2]).toBeCloseTo(-3775.5);
  });

  const rect = (el: Element, r: Partial<DOMRect>) =>
    vi.spyOn(el, "getBoundingClientRect").mockReturnValue(r as DOMRect);

  it("draws the window at its scroll, what is stuck or scrolled where it shows", async () => {
    const root = html(
      "<div><header style='position: sticky'>Meny</header><div style='position: fixed'>Ruta</div><section><p>Rad</p></section><input></div>",
    );
    const [header, dialog, list, field] = [
      "header",
      "div > div",
      "section",
      "input",
    ].map((q) => root.parentElement!.querySelector<HTMLElement>(q)!);
    field.setAttribute("value", "Test Köpare");
    rect(document.body, { top: -1000, left: 0, width: 1024, height: 3000 });
    // Stuck at the top of the window; in the flow it is at the top of the page.
    vi.spyOn(header, "getBoundingClientRect").mockImplementation(
      () =>
        ({
          top: header.style.position === "static" ? -1000 : 0,
          left: 0,
        }) as DOMRect,
    );
    rect(dialog, { top: 100, left: 50, width: 400, height: 300 });
    list.scrollTop = 40;
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(
      1024,
    );
    await captureView();
    const copy = new DOMParser().parseFromString(
      drawn.split("utf-8,")[1],
      "image/svg+xml",
    );
    const style = (q: string) => copy.querySelector(q)!.getAttribute("style");
    // jsdom keeps the first of two declarations, a browser the last (e2e/tyck-till.spec.ts).
    expect(style("header")).toContain("top: 1000px");
    expect(copy.querySelector("header")!.getAttribute("data-tyck-pin")).toMatch(
      /^position:relative;top:1000px;left:0px;/,
    );
    expect(style("body > div > div")).toMatch(/top: 1100px; left: 50px/);
    expect(style("section > p")).toContain("translate(0px,-40px)");
    expect(drawn).not.toContain("Test Köpare");
    // From the scroll (1000), as high as the window (768).
    expect(drawImage).toHaveBeenCalledWith(
      expect.anything(),
      0,
      -1000,
      1024,
      3000,
    );
    // The page is left as it was, and the sheet stays out.
    expect(document.body.innerHTML).not.toContain("data-tyck-");
    expect(header.style.position).toBe("sticky");
    const { filter } = toSvg.mock.calls[0][1] as {
      filter: (n: Node) => boolean;
    };
    document.body.innerHTML = "<dialog data-tyck-own></dialog>";
    expect(filter(document.body.firstElementChild!)).toBe(false);
  });

  it("gives null when the browser cannot draw the page or read the copy", async () => {
    const root = html("<p>Hej</p>");
    toSvg.mockRejectedValueOnce(new Error("tainted"));
    expect(await captureAround(root, document.body)).toBeNull();
    toSvg.mockResolvedValueOnce("data:image/svg+xml;charset=utf-8,<svg><p>");
    expect(await captureAround(root, document.body)).toBeNull();
    expect(drawImage).not.toHaveBeenCalled();
  });
});

suite("shrink", () => {
  const sizes: [number, number][] = [];
  beforeEach(() => {
    sizes.length = 0;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      function (this: HTMLCanvasElement, cb) {
        sizes.push([this.width, this.height]);
        cb(new Blob(["x"], { type: "image/jpeg" }));
      },
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("scales to 2000 px on the longest side and gives JPEG", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({ width: 4000, height: 3000, close: vi.fn() }),
    );
    const out = await shrink(new Blob(["png"], { type: "image/png" }));
    expect(out.type).toBe("image/jpeg");
    expect(sizes).toEqual([[2000, 1500]]);
  });

  it("does not enlarge a small image", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({ width: 800, height: 600, close: vi.fn() }),
    );
    await shrink(new Blob(["png"], { type: "image/png" }));
    expect(sizes).toEqual([[800, 600]]);
  });

  it("returns the original when the browser cannot draw it (HEIC in Chrome)", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockRejectedValue(new Error("undecodable")),
    );
    const heic = new Blob(["heic"], { type: "image/heic" });
    expect(await shrink(heic)).toBe(heic);
  });
});
