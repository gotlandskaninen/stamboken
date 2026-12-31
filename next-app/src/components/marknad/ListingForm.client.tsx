"use client";

import type { Photo } from "@/components/individual/photo-actions";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import { Autocomplete, createFilterOptions } from "@mui/material";
import {
  createListing,
  isPublished,
  previewListing,
  publishListing,
  updateListing,
} from "@/app/(app)/stamboken/(dashboard)/annonser/actions";
import { lost } from "@/components/individual/photoText";
import { RabbitPhotos } from "@/components/individual/RabbitPhotos";
import {
  type Answer,
  dayText,
  type EditView,
  findTown,
  type FormRabbit,
  type Listing,
  type ListingFields,
  type ListingState,
  NOT_SENT,
  type Preview,
  SEX,
  type Town,
  townLabel,
  type Underlag,
  type WantedBreed,
} from "@/lib/marknad";
import type { Mode } from "@/lib/mode";
import { draftKey, forgetDraft, keepDraft, recallDraft } from "./draft";
import { Field } from "./Field";
import { capitalized } from "./Parents";
import { ListingPreview } from "./ListingPreview.client";
import styles from "./marknad.module.css";
import { SignedOut } from "./SignedOut.client";

type Refusal = Extract<Answer, { ok: false }>;
type Audience = NonNullable<Listing["audience"]>;

const MAX_BODY = 2000;
const AUDIENCES: Audience[] = ["besattning", "medlem", "alla"];
const TICKS = ["show_phone", "show_email"] as const;
const BREEDS: WantedBreed[] = ["gotlandskanin", "mellerudskanin", "bada"];
/** The fields with a place of their own for the server's error; any other is said by the button. */
const PLACES = [
  "individuals",
  "kits",
  "litter",
  "body",
  "town",
  "price",
  "audience",
  "show_phone",
  "title",
  "breed",
  "koharen",
];

interface Values {
  title: string;
  breed: WantedBreed | "";
  koharen: boolean;
  individuals: number[];
  /** The ticked kits of a litter's ad. */
  kits: number[];
  body: string;
  town: string;
  region: string;
  price: string;
  /** undefined: not chosen, so the preselection holds. null: the seller has to choose. */
  audience?: Audience;
  show_phone: boolean;
  show_email: boolean;
  show_number: boolean;
  /** What the seller has said about photos, by id; one not named here starts as `in_ad_from_start` (#841). */
  photos: Record<string, boolean>;
}

/** Kept text, with the `updated_at` of the ad it was written on. */
type Kept = Values & { base?: string };

/** An ad that is saved on the server. */
interface Saved {
  id: number;
  state: ListingState;
  updatedAt: string;
}

const EMPTY: Values = {
  title: "",
  breed: "",
  koharen: false,
  individuals: [],
  kits: [],
  body: "",
  town: "",
  region: "",
  price: "",
  show_phone: false,
  show_email: false,
  show_number: false,
  photos: {},
};

const valuesOf = (fields: ListingFields): Values => ({
  ...EMPTY,
  body: fields.body,
  town: fields.town ?? "",
  region: fields.region ?? "",
  show_phone: fields.show_phone,
  show_email: fields.show_email,
  koharen: fields.koharen,
  ...(fields.kind === "sok"
    ? { title: fields.title ?? "", breed: fields.breed }
    : {
        ...("litter" in fields
          ? { kits: fields.kits }
          : {
              individuals: fields.individuals,
              show_number: fields.show_number,
            }),
        price: fields.price === null ? "" : String(fields.price),
        photos: fields.photos ?? {},
        // none stored: the seller has not chosen, and the form preselects as for a new ad
        audience: fields.audience ?? undefined,
      }),
});

const filterTowns = createFilterOptions<Town>({
  limit: 30,
  stringify: (town) => `${townLabel(town)} ${town[4].join(" ")}`,
});
/** A postal code is listed without its space. */
const joinCode = (text: string) =>
  /^[\d\s]+$/.test(text) ? text.replace(/\s/g, "") : text;

/** The advertiser's form, its preview, and publishing (#60). What is refused and what each reader sees is the server's. */
export function ListingForm({
  account,
  host,
  underlag,
  rabbitId,
  wanted: newWanted,
  ad,
  backHerd,
}: {
  account: number;
  /** The database of the host, where the ads are. */
  host: Mode;
  underlag: Underlag;
  /** For a new sale ad: the rabbit it was started from. */
  rabbitId?: number;
  /** For a litter's new ad: the herd it was started from. */
  backHerd?: string;
  /** A new wanted ad. */
  wanted?: boolean;
  ad?: { id: number } & Pick<EditView, "state" | "updated_at" | "fields">;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === "sv" ? "sv-SE" : i18n.language;
  const router = useRouter();
  const wanted = ad ? ad.fields.kind === "sok" : !!newWanted;
  const known = new Set(underlag.rabbits.map((rabbit) => rabbit.id));
  const litter = underlag.litter;
  // one registered, sold or dead since it was ticked is neither shown nor sent
  const forSale = litter?.kits.filter((kit) => kit.selectable) ?? [];
  const [initial] = useState<Values>(() =>
    ad
      ? valuesOf(ad.fields)
      : {
          ...EMPTY,
          individuals: rabbitId === undefined ? [] : [rabbitId],
          kits: forSale.filter((kit) => kit.preselected).map((kit) => kit.id),
          town: underlag.town ?? "",
          region: underlag.region ?? "",
        },
  );
  const [values, setValues] = useState(initial);
  const [saved, setSaved] = useState<Saved | null>(
    ad ? { id: ad.id, state: ad.state, updatedAt: ad.updated_at } : null,
  );
  // what was previewed is what is saved, whatever has been typed since
  const [preview, setPreview] = useState<{
    answers: Preview;
    fields: ListingFields;
    values: Values;
  } | null>(null);
  const [stale, setStale] = useState(false);
  const latest = useRef(initial);
  const [refused, setRefused] = useState<Refusal | null>(null);
  /** What the form itself sees is left out, all at once; `refused` is the first of them. */
  const [missing, setMissing] = useState<Record<string, string>>({});
  /** Kept text on the screen: "changed" when the ad is another one than it was written on. */
  const [restored, setRestored] = useState<"unsaved" | "changed" | null>(null);
  const writtenOn = useRef<string | undefined>(undefined);
  const [adding, setAdding] = useState(() => !initial.individuals.length);
  const [towns, setTowns] = useState<Town[]>([]);
  const [pending, startTransition] = useTransition();
  const published = !!saved && saved.state !== "utkast";
  const key = draftKey(
    account,
    host,
    saved
      ? { ad: saved.id }
      : wanted
        ? { wanted: true }
        : litter
          ? { kull: litter.id }
          : { kanin: rabbitId! },
  );

  // Only change() writes, so what is kept is never written over by the form as it was read
  useEffect(() => {
    // Back can bring up the new ad's form again, under the address of the ad it saved: fetch that one instead
    if (!ad && /^\/stamboken\/annonser\/\d+$/.test(window.location.pathname)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the address is only in the browser
      setStale(true);
      router.refresh();
      return;
    }
    // typed after a save whose answer never came: still kept under what the draft was started from
    if (ad?.state === "utkast" && !recallDraft(key)) {
      const starts = litter
        ? [{ kull: litter.id }]
        : initial.individuals.map((kanin) => ({ kanin }));
      for (const from of starts.map((of) => draftKey(account, host, of))) {
        const left = recallDraft<Kept>(from);
        if (!left) continue;
        keepDraft(key, left);
        forgetDraft(from);
      }
    }
    const recalled = recallDraft<Kept>(key);
    if (!recalled) return;
    const { base, ...kept } = recalled;
    const individuals = kept.individuals?.filter((id) => known.has(id));
    const next = {
      ...initial,
      ...kept,
      individuals: individuals?.length ? individuals : initial.individuals,
      kits: kept.kits ?? initial.kits,
      photos: { ...initial.photos, ...kept.photos },
    };
    latest.current = next;
    setValues(next);
    writtenOn.current = base;
    setRestored(ad && base && base !== ad.updated_at ? "changed" : "unsaved");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // a failed list leaves the field as it was filled in
    fetch(`${host === "demo" ? "/api-test" : "/api"}/v2/marknad/orter`, {
      credentials: "omit",
    })
      .then(async (res) => {
        if (res.ok) setTowns((await res.json()).towns);
      })
      .catch(() => {});
  }, [host]);

  const change = (patch: Partial<Values>) => {
    // the latest, as an upload answers long after the render that started it
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setValues(next);
    keepDraft(key, { ...next, base: writtenOn.current ?? saved?.updatedAt });
    // the way to be reached is Koharen's requirement too
    const answered =
      "show_phone" in patch || "show_email" in patch
        ? { ...patch, koharen: true }
        : patch;
    if (refused?.field && refused.field in answered) setRefused(null);
    setMissing((left) =>
      Object.fromEntries(
        Object.entries(left).filter(([k]) => !(k in answered)),
      ),
    );
  };

  /** `sent` is saved on the server: only what was typed after it is still kept. */
  const settle = (sent: Values, id: number, updatedAt: string) => {
    forgetDraft(key);
    if (latest.current !== sent)
      keepDraft(draftKey(account, host, { ad: id }), {
        ...latest.current,
        base: updatedAt,
      });
    writtenOn.current = undefined;
    setRestored(null);
  };

  const discard = () => {
    forgetDraft(key);
    latest.current = initial;
    setValues(initial);
    writtenOn.current = undefined;
    setRestored(null);
    setRefused(null);
    setMissing({});
    top.current?.focus();
  };

  const chosen = values.individuals
    .map((id) => underlag.rabbits.find((rabbit) => rabbit.id === id))
    .filter((rabbit): rabbit is FormRabbit => !!rabbit);
  const nameOf = (rabbit: FormRabbit) => rabbit.name || rabbit.number;
  const valuable = chosen.find((rabbit) => rabbit.valuable);
  const audience =
    values.audience === undefined
      ? valuable
        ? "besattning"
        : "alla"
      : values.audience;

  const kits = values.kits.filter((id) => forSale.some((k) => k.id === id));

  const toFields = (): ListingFields => {
    // written and not picked: the county comes from the list
    const found = values.region ? null : findTown(towns, values.town);
    const picked = typeof found === "string" ? null : found;
    const price = values.price.replace(/\s/g, "");
    const shared = {
      body: values.body,
      town: picked?.[0] ?? values.town.trim(),
      region: picked?.[1] ?? values.region,
      show_phone: values.show_phone,
      show_email: values.show_email,
      koharen: values.koharen,
    };
    if (wanted)
      return {
        ...shared,
        kind: "sok",
        title: values.title,
        breed: values.breed,
      };
    const sale = {
      ...shared,
      price: !price ? null : /^\d+$/.test(price) ? Number(price) : values.price,
      audience,
      photos: values.photos,
    };
    return litter
      ? { ...sale, litter: litter.id, kits }
      : {
          ...sale,
          individuals: chosen.map((rabbit) => rabbit.id),
          show_number: values.show_number,
        };
  };

  // `inAd`: the saved ad already has this rabbit or litter, so a photo it has no answer for came later
  const photoChoice = (inAd: boolean) => ({
    chosen: (photo: Photo) =>
      latest.current.photos[photo.id] ?? (!inAd && photo.in_ad_from_start),
    onListed: (photos: Photo[]) => {
      const added = photos.filter((p) => !(p.id in latest.current.photos));
      if (!added.length) return;
      const next = { ...latest.current.photos };
      for (const p of added) next[p.id] = !inAd && p.in_ad_from_start;
      latest.current = { ...latest.current, photos: next };
      setValues(latest.current); // not a change: no draft is kept for it
    },
    onChoose: (ids: string[], on: boolean) =>
      change({
        photos: {
          ...latest.current.photos,
          ...Object.fromEntries(ids.map((id) => [id, on])),
        },
      }),
  });

  function refuseSave(answer: Refusal, current = saved) {
    setRefused(answer);
    // a kit was registered or died while the form was open: the list is read again, what is written stays. Not once
    // this page has made the draft: its address is then the draft's, and that page would take the refusal away
    if (answer.field === "kits" && (ad || !current)) router.refresh();
  }

  function act(action: () => Promise<void>) {
    setRefused(null);
    startTransition(async () => {
      try {
        await action();
      } catch {
        const { status } = await lost();
        setRefused({ ok: false, status, error: NOT_SENT });
      }
    });
  }

  const see = () => {
    // with a tick the server decides: the number or the address may have been added in another tab
    const ticked = values.show_phone || values.show_email;
    const left = {
      ...(wanted && !values.title.trim() && { title: t("ads.form.noTitle") }),
      ...(wanted && !values.breed && { breed: t("ads.form.noBreed") }),
      ...(wanted && !values.town.trim() && { town: t("ads.form.noTown") }),
      ...(wanted &&
        !underlag.email &&
        !ticked && { show_phone: t("ads.form.noContact") }),
      ...(wanted &&
        values.koharen &&
        !ticked && { koharen: t("ads.form.noKoharenContact") }),
      ...(litter && !kits.length && { kits: t("ads.litter.chooseKits") }),
    };
    setMissing(left);
    const [first] = Object.entries(left);
    if (first)
      return setRefused({
        ok: false,
        status: 0,
        field: first[0],
        error: first[1],
      });
    act(async () => {
      const fields = toFields();
      // a preselection is not stored as the seller's choice; publishing stores it
      const draft =
        fields.kind !== "sok" && values.audience === undefined
          ? { ...fields, audience: null }
          : fields;
      let current = saved;
      if (!current) {
        const answer = await createListing(`konto-${account}`, draft);
        if (!answer.ok) return refuseSave(answer);
        current = {
          id: answer.id,
          state: answer.state,
          updatedAt: answer.updated_at,
        };
        setSaved(current);
        settle(values, current.id, current.updatedAt);
        // a reload now opens this draft rather than making another
        window.history.replaceState(
          null,
          "",
          `/stamboken/annonser/${current.id}`,
        );
      } else if (current.state === "utkast") {
        const answer = await updateListing(
          current.id,
          draft,
          current.updatedAt,
        );
        if (!answer.ok) return refuseSave(answer);
        current = { ...current, updatedAt: answer.updated_at };
        setSaved(current);
        settle(values, current.id, current.updatedAt);
        // else Back to this page shows it as it was first loaded
        if (ad) router.refresh();
      }
      const answer = await previewListing(current.id, fields);
      if (!answer.ok) return refuseSave(answer, current);
      setPreview({ answers: answer, fields, values });
    });
  };

  const finish = () =>
    act(async () => {
      const { id } = saved!;
      const { fields, values: sent } = preview!;
      let { updatedAt } = saved!;
      const done = () => {
        settle(sent, id, updatedAt);
        // no form is left behind for Back to show
        router.replace(`/annonser/${id}`);
      };
      const refuse = async (answer: Refusal) => {
        // the answer to an earlier Publicera was lost: the ad is live
        if (
          answer.status === 409 &&
          !published &&
          (await isPublished(id, fields))
        )
          return done();
        refuseSave(answer);
      };
      if (published || (!wanted && sent.audience === undefined)) {
        const answer = await updateListing(id, fields, updatedAt);
        if (!answer.ok) return refuse(answer);
        updatedAt = answer.updated_at;
        setSaved({ ...saved!, updatedAt });
      }
      if (!published) {
        const answer = await publishListing(id, updatedAt);
        if (!answer.ok) return refuse(answer);
        updatedAt = answer.updated_at;
      }
      done();
    });

  // Field takes focus for its own; the others are found by their id
  const top = useRef<HTMLHeadingElement>(null);
  const step = preview ? "preview" : "form";
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    if (!(refused?.field && document.getElementById(`falt-${refused.field}`)))
      top.current?.focus();
  }, [step, refused]);
  useEffect(() => {
    if (step === "form" && refused?.field)
      document.getElementById(`falt-${refused.field}`)?.focus();
  }, [step, refused]);

  const errorOf = (field: string) =>
    missing[field] ?? (refused?.field === field ? refused.error : undefined);
  const alert = (error?: string, id?: string) =>
    error && (
      <p id={id} role="alert" className={styles.error}>
        {error}
      </p>
    );
  const described = (field: string) =>
    errorOf(field) ? `falt-${field}-error` : undefined;
  const byButton =
    refused &&
    (preview || !PLACES.includes(refused.field ?? "")) &&
    (refused.status === 401 ? (
      <SignedOut text={t("ads.form.signedOut")} link={t("ads.remove.signIn")} />
    ) : (
      alert(refused.error)
    ));

  if (stale && !ad) return null;
  if (preview)
    return (
      <ListingPreview
        answers={preview.answers}
        headingRef={top}
        host={host}
        published={published}
        mails={!!underlag.email}
        wanted={wanted}
        pending={pending}
        refusal={byButton}
        onFinish={finish}
        onBack={() => setPreview(null)}
      />
    );

  const toggle = (id: number) =>
    change({
      individuals: values.individuals.includes(id)
        ? values.individuals.filter((other) => other !== id)
        : [...values.individuals, id],
    });
  const rabbitPage = (rabbit: FormRabbit) =>
    `/stamboken/individ/${encodeURIComponent(rabbit.number)}`;
  const townShown = values.region
    ? `${values.town}, ${values.region}`
    : values.town;
  const count = values.body.length.toLocaleString("sv-SE");

  return (
    <form
      className={`${styles.stack} ${styles.one}`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending) see();
      }}
    >
      <h1 ref={top} tabIndex={-1} className={styles.title}>
        {t(published ? "ads.form.change" : "ads.form.write")}
      </h1>
      {/* a new ad has no saved version to go back to */}
      {restored && saved && (
        <div className={styles.stack}>
          <p role="status">{t(`ads.form.${restored}`)}</p>
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.button} ${styles.clear}`}
            onClick={discard}
          >
            {t("ads.form.discard")}
          </button>
        </div>
      )}

      {wanted && (
        <>
          <Field
            id="falt-title"
            label={t("ads.form.wanted")}
            value={values.title}
            onText={(title) => change({ title })}
            error={errorOf("title")}
          />
          <fieldset
            id="falt-breed"
            tabIndex={-1}
            aria-describedby={described("breed")}
            className={styles.fieldset}
          >
            <legend className={styles.label}>{t("ads.form.breed")}</legend>
            {BREEDS.map((option) => (
              <label key={option} className={styles.pick}>
                <input
                  type="radio"
                  name="breed"
                  checked={values.breed === option}
                  onChange={() => change({ breed: option })}
                />
                <b>{t(`ads.form.breeds.${option}`)}</b>
              </label>
            ))}
            {alert(errorOf("breed"), "falt-breed-error")}
          </fieldset>
        </>
      )}

      {litter && (
        <>
          <section className={`${styles.stack} ${styles.panel}`}>
            <h2 className={styles.eyebrow}>{t("ads.form.fromStamboken")}</h2>
            <p>
              {[
                litter.born &&
                  capitalized(
                    t("ads.form.born", { date: dayText(litter.born, locale) }),
                  ),
                litter.size !== null &&
                  t("ads.litter.size", { count: litter.size }),
              ]
                .filter(Boolean)
                .join(", ")}
            </p>
            <p>
              {t("ads.form.parents", {
                mother: litter.mother ?? t("ads.form.unknown"),
                father: litter.father ?? t("ads.form.unknown"),
              })}
            </p>
            <fieldset
              id="falt-kits"
              tabIndex={-1}
              aria-describedby={described("kits")}
              className={styles.fieldset}
            >
              <legend className={styles.label}>{t("ads.litter.which")}</legend>
              <p>{t("ads.litter.fromRoster")}</p>
              {forSale.map((kit) => (
                <label key={kit.id} className={styles.pick}>
                  <input
                    type="checkbox"
                    checked={kits.includes(kit.id)}
                    onChange={() =>
                      change({
                        kits: kits.includes(kit.id)
                          ? kits.filter((other) => other !== kit.id)
                          : [...kits, kit.id],
                      })
                    }
                  />
                  <span>
                    <b>
                      {[
                        t("litterRoster.kitName", { position: kit.position }),
                        kit.label,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </b>
                    <span>
                      {[
                        kit.sex
                          ? capitalized(SEX[kit.sex]?.[1] ?? kit.sex)
                          : t("ads.litter.sexUnknown"),
                        kit.color?.toLowerCase(),
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                    {kit.fate === "kept_unregistered" && (
                      <span>{t("ads.litter.keeping")}</span>
                    )}
                  </span>
                </label>
              ))}
              {!forSale.length && <p>{t("ads.litter.noKits")}</p>}
              {alert(errorOf("kits"), "falt-kits-error")}
            </fieldset>
            <div id="falt-litter" tabIndex={-1}>
              {alert(errorOf("litter"))}
            </div>
          </section>
          <section className={styles.stack}>
            <RabbitPhotos
              litterId={litter.id}
              mayEdit
              title={t("ads.litter.photos")}
              choice={photoChoice(!!ad)}
            />
            <p>{t("ads.form.photosDirect")}</p>
            <p>{t("ads.litter.photosShown")}</p>
            <p>{t("ads.form.photosChoose")}</p>
          </section>
        </>
      )}

      {!wanted && !litter && (
        <section
          id="falt-individuals"
          tabIndex={-1}
          aria-labelledby="falt-individuals-heading"
          aria-describedby={described("individuals")}
          className={`${styles.stack} ${styles.panel}`}
        >
          <h2 id="falt-individuals-heading" className={styles.eyebrow}>
            {t("ads.form.fromStamboken")}
          </h2>
          {chosen.map((rabbit) => (
            <div key={rabbit.id}>
              <p>
                {rabbit.name && <b>{rabbit.name} </b>}
                <span className={styles.number}>{rabbit.number}</span>
              </p>
              <p>
                {[
                  rabbit.breed,
                  SEX[rabbit.sex ?? ""]?.[1],
                  rabbit.color?.toLowerCase(),
                  rabbit.born &&
                    t("ads.form.born", {
                      date: dayText(rabbit.born, locale),
                    }),
                ]
                  .filter(Boolean)
                  .join(", ")}
              </p>
              <p>
                {t("ads.form.parents", {
                  mother: rabbit.mother ?? t("ads.form.unknown"),
                  father: rabbit.father ?? t("ads.form.unknown"),
                })}
              </p>
              {!rabbit.certificate && (
                <Link href={rabbitPage(rabbit)} className={styles.link}>
                  {t("ads.form.noCertificate", { name: nameOf(rabbit) })}
                </Link>
              )}
              {chosen.length > 1 && (
                <button
                  type="button"
                  className={`sb-btn sb-btn-ghost ${styles.button} ${styles.clear}`}
                  onClick={() => {
                    toggle(rabbit.id);
                    // the button goes with the rabbit
                    document.getElementById("falt-individuals")?.focus();
                  }}
                >
                  {t("ads.form.takeOut", { name: nameOf(rabbit) })}
                </button>
              )}
            </div>
          ))}
          {alert(errorOf("individuals"), "falt-individuals-error")}
          {adding && (
            <fieldset className={styles.fieldset}>
              <legend className={styles.label}>{t("ads.form.choose")}</legend>
              <p>{t("ads.form.sameAd")}</p>
              {underlag.rabbits.map((rabbit) => {
                const checked = values.individuals.includes(rabbit.id);
                // one already in this ad can still be unticked
                const off = (rabbit.taken || !rabbit.certificate) && !checked;
                return (
                  <label
                    key={rabbit.id}
                    className={`${styles.pick} ${off ? styles.off : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={
                        off ||
                        (chosen.length === 1 && chosen[0].id === rabbit.id)
                      }
                      onChange={() => toggle(rabbit.id)}
                    />
                    <span>
                      <b>{nameOf(rabbit)}</b>
                      <span>
                        {[
                          SEX[rabbit.sex ?? ""]?.[1],
                          rabbit.color?.toLowerCase(),
                          // without a name the number is the heading already
                          rabbit.name && rabbit.number,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                      {rabbit.taken && <span>{t("ads.form.taken")}</span>}
                      {!rabbit.certificate && (
                        <span>{t("ads.form.lacksCertificate")}</span>
                      )}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {underlag.rabbits.length > 1 && (
            <button
              type="button"
              aria-expanded={adding}
              className={`sb-btn sb-btn-secondary ${styles.button} ${styles.clear}`}
              onClick={() => setAdding(!adding)}
            >
              {t(adding ? "ads.form.done" : "ads.form.more")}
            </button>
          )}
        </section>
      )}

      {!wanted && !litter && (
        <section className={styles.stack}>
          {chosen.map((rabbit) => (
            <div key={rabbit.id}>
              <RabbitPhotos
                number={rabbit.number}
                individualId={rabbit.id}
                mayEdit
                title={t("ads.form.photosOf", { name: nameOf(rabbit) })}
                choice={photoChoice(
                  !!ad &&
                    "individuals" in ad.fields &&
                    ad.fields.individuals.includes(rabbit.id),
                )}
              />
              {rabbit.certificate === "papper" && !rabbit.badge && (
                <Link href={rabbitPage(rabbit)} className={styles.link}>
                  {t("ads.form.uploadCertificate")}
                </Link>
              )}
            </div>
          ))}
          <p>{t("ads.form.photosDirect")}</p>
          <p>{t("ads.form.photosShown")}</p>
          <p>{t("ads.form.photosChoose")}</p>
        </section>
      )}

      <Field
        id="falt-body"
        label={
          wanted
            ? t("ads.form.more_text")
            : litter
              ? t("ads.litter.about")
              : chosen.length === 1
                ? t("ads.form.about", { name: nameOf(chosen[0]) })
                : t("ads.form.aboutMany")
        }
        multiline
        // a pasted text is kept whole: the count says it, the server refuses it
        over={values.body.length > MAX_BODY}
        tip={wanted || litter ? undefined : t("ads.form.aboutTip")}
        hint={t("ads.form.count", { count: count })}
        value={values.body}
        onText={(body) => change({ body })}
        error={errorOf("body")}
      />

      <Autocomplete
        freeSolo
        disableClearable
        // no town stays selected, so the same one can be picked again
        value=""
        options={towns}
        filterOptions={(options, state) =>
          filterTowns(options, {
            ...state,
            inputValue: joinCode(state.inputValue),
          })
        }
        getOptionLabel={(town) =>
          typeof town === "string" ? town : townLabel(town)
        }
        inputValue={townShown}
        onInputChange={(_, text, reason) => {
          if (reason === "input") change({ town: text, region: "" });
        }}
        onChange={(_, town) => {
          if (typeof town !== "string")
            change({ town: town[0], region: town[1] });
        }}
        slotProps={{ listbox: { sx: { "& li": { minHeight: 44 } } } }}
        renderInput={(params) => (
          <div ref={params.slotProps.input.ref}>
            <label className={styles.label} htmlFor="falt-town">
              {t("ads.form.town")}
            </label>
            <p id="falt-town-hint" className={styles.muted}>
              {t("ads.form.townHint")}
            </p>
            <input
              {...params.slotProps.htmlInput}
              id="falt-town"
              className={`sb-input ${styles.input}`}
              aria-invalid={errorOf("town") ? true : undefined}
              aria-describedby={["falt-town-hint", described("town")]
                .filter(Boolean)
                .join(" ")}
            />
            {alert(errorOf("town"), "falt-town-error")}
          </div>
        )}
      />

      {!wanted && (
        <>
          <Field
            id="falt-price"
            label={t(litter ? "ads.litter.price" : "ads.form.price")}
            inputMode="numeric"
            value={values.price}
            onText={(price) => change({ price })}
            error={errorOf("price")}
          />

          <fieldset
            id="falt-audience"
            tabIndex={-1}
            aria-describedby={described("audience")}
            className={styles.fieldset}
          >
            <legend className={styles.label}>{t("ads.form.audience")}</legend>
            <p>{t("ads.form.audienceHint")}</p>
            {valuable && (
              <p className={styles.panel}>
                {t("ads.form.valuable", { name: nameOf(valuable) })}
              </p>
            )}
            {AUDIENCES.map((option) => (
              <label key={option} className={styles.pick}>
                <input
                  type="radio"
                  name="audience"
                  checked={audience === option}
                  onChange={() => change({ audience: option })}
                />
                <span>
                  <b>{t(`ads.form.to.${option}`)}</b>
                  <span>{t(`ads.form.who.${option}`)}</span>
                </span>
              </label>
            ))}
            {alert(errorOf("audience"), "falt-audience-error")}
          </fieldset>
          {litter && <p>{t("ads.litter.certificate")}</p>}

          {!litter && (
            <fieldset className={styles.fieldset}>
              <legend className={styles.label}>{t("ads.form.number")}</legend>
              <p>{t("ads.form.numberHint")}</p>
              <label className={styles.pick}>
                <input
                  type="checkbox"
                  checked={values.show_number}
                  onChange={(event) =>
                    change({ show_number: event.target.checked })
                  }
                />
                <span>
                  <b>{t("ads.form.showNumber")}</b>
                  <span>{t("ads.form.showNumberWhat")}</span>
                </span>
              </label>
            </fieldset>
          )}
        </>
      )}

      <fieldset className={styles.fieldset}>
        <legend className={styles.label}>
          {t(wanted ? "ads.form.contactWanted" : "ads.form.contact")}
        </legend>
        <p>
          {t(
            underlag.email
              ? "ads.form.contactHint"
              : wanted
                ? "ads.form.contactNoEmailWanted"
                : "ads.form.contactNoEmail",
          )}
        </p>
        {TICKS.map((tick) => {
          const phone = tick === "show_phone";
          return (
            <label key={tick} className={styles.pick}>
              <input
                id={`falt-${tick}`}
                type="checkbox"
                aria-describedby={described(tick)}
                checked={values[tick]}
                onChange={(event) => change({ [tick]: event.target.checked })}
              />
              <span>
                <b>{t(phone ? "ads.form.myPhone" : "ads.form.myEmail")}</b>
                <span>
                  {(phone ? underlag.phone : underlag.email) ??
                    t("ads.form.notOnFile")}
                </span>
              </span>
            </label>
          );
        })}
        {alert(errorOf("show_phone"), "falt-show_phone-error")}
      </fieldset>

      <div>
        <label className={styles.pick}>
          <input
            id="falt-koharen"
            type="checkbox"
            aria-describedby={described("koharen")}
            checked={values.koharen}
            onChange={(event) => change({ koharen: event.target.checked })}
          />
          <span>
            <b>{t("ads.form.koharen")}</b>
            <span>
              {t(
                wanted
                  ? "ads.form.koharenWanted"
                  : litter
                    ? "ads.litter.koharen"
                    : "ads.form.koharenSale",
              )}
            </span>
          </span>
        </label>
        {alert(errorOf("koharen"), "falt-koharen-error")}
      </div>

      {byButton}
      <div className={styles.row}>
        <button
          type="submit"
          className={`sb-btn ${styles.button}`}
          disabled={pending}
        >
          {t("ads.form.preview")}
        </button>
        <Link
          href={
            saved
              ? "/stamboken/annonser"
              : litter
                ? `/stamboken/min-besattning?tab=breeding&breeding=${litter.id}${backHerd ? `&herd=${encodeURIComponent(backHerd)}` : ""}`
                : chosen[0]
                  ? rabbitPage(chosen[0])
                  : "/stamboken/annonser"
          }
          className={`sb-btn sb-btn-ghost ${styles.button}`}
        >
          {t("ads.form.cancel")}
        </Link>
      </div>
    </form>
  );
}
