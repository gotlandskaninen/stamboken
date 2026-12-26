import type { CollectionBeforeValidateHook } from "payload";

// Keep in sync with: top-level app routes that stay code (admin, auth, stamboken,
// stamboken-online, medlemsforum, annonser, bli-genbanksbesattning and its old address bli-genbank,
// integritetspolicy and its short address dataskydd, styrelsen, the contact page's old address,
// kopare, preview) and nginx-owned paths (api, api-test,
// cms-api, cms-graphql, v2, uppladdningar). Editorial slugs are intentionally NOT reserved
// — they are served from the CMS via [slug].
const RESERVED_SLUGS = new Set([
  "admin",
  "ansok",
  "api",
  "api-test",
  "cms-api",
  "cms-graphql",
  "auth",
  "stamboken",
  "stamboken-online",
  "medlem",
  "medlemsforum",
  "annonser",
  "rapport",
  "bli-genbank",
  "bli-genbanksbesattning",
  "integritetspolicy",
  "dataskydd",
  "styrelsen",
  "kopare",
  "v2",
  "uppladdningar",
  "_next",
  "static",
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
  "manifest.webmanifest",
  "error",
  "not-found",
  "preview",
]);

// nginx sends gotlandskaninen.se/<individnummer> (G1274-2512) to the rabbit's page.
const INDIVIDUAL_NUMBER = /^[gm]\d+-\d+\/?$/i;

export const validateSlug: CollectionBeforeValidateHook = ({ data }) => {
  if (data?.slug && INDIVIDUAL_NUMBER.test(data.slug)) {
    throw new Error(
      `Slug "${data.slug}" has the form of an individual number and cannot be used.`,
    );
  }
  if (data?.slug && RESERVED_SLUGS.has(data.slug)) {
    throw new Error(
      `Slug "${data.slug}" is reserved and cannot be used. Reserved: ${[...RESERVED_SLUGS].join(", ")}`,
    );
  }
  return data;
};
