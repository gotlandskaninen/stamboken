// The whole manual as a PDF: node scripts/manual-pdf.mjs <running site> <file> [version]
// .github/actions/manual-pdf runs it when a release is built.
import { chromium } from "@playwright/test";

const [site, file, version = ""] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage();
// The server has written the whole page; React would put its own header back.
await page.route(/\.js(\?|$)/, (route) => route.abort());
const answer = await page.goto(
  `${site}/stamboken-online/manual/hela-manualen`,
  { timeout: 180_000 },
);
if (!answer?.ok()) throw new Error(`The manual answered ${answer?.status()}`);

// White paper, and pictures that leave room for the text about them.
await page.addStyleTag({
  content: `
    body, main { background: #fff !important; }
    article img { max-height: 115mm !important; width: auto !important; break-inside: avoid; }
  `,
});

const lost = await page.evaluate(async (version) => {
  // A front page instead of the page's own header.
  document.title = "Manual för Stamboken";
  const title = document.querySelector("h1");
  title.textContent = "Manual för Stamboken";
  title.previousElementSibling.remove(); // the breadcrumb
  title.nextElementSibling.textContent = [
    version && `Version ${version}`,
    new Date().toLocaleDateString("sv-SE", { dateStyle: "long" }),
  ]
    .filter(Boolean)
    .join(", ");
  // Links out of the manual lead to the website, not to the machine that printed it.
  for (const a of document.querySelectorAll('a[href^="/"]'))
    a.href = `https://gotlandskaninen.se${a.getAttribute("href")}`;

  // Pictures further down load only when they are scrolled to.
  const images = [...document.querySelectorAll("article img")];
  if (!images.length) return ["every picture"];
  images.forEach((img) => (img.loading = "eager"));
  const loaded = await Promise.allSettled(images.map((img) => img.decode()));
  return images
    .filter((_, i) => loaded[i].status === "rejected")
    .map((img) => img.src);
}, version);
if (lost.length) throw new Error(`Not in the PDF: ${lost.join(", ")}`);

await page.pdf({
  path: file,
  format: "A4",
  margin: { top: "15mm", bottom: "18mm", left: "15mm", right: "15mm" },
  printBackground: true,
  tagged: true, // for screen readers
  outline: true, // the headings as bookmarks
  displayHeaderFooter: true,
  headerTemplate: "<span></span>",
  footerTemplate: `<div style="font: 8px sans-serif; color: #555; width: 100%; margin: 0 15mm; display: flex; justify-content: space-between">
    <span>Manual för Stamboken ${version}</span>
    <span>Sida <span class="pageNumber"></span> av <span class="totalPages"></span></span>
  </div>`,
});
await browser.close();
