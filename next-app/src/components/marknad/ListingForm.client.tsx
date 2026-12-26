"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import { Autocomplete, createFilterOptions } from "@mui/material";
import {
  createListing,
  previewListing,
  publishListing,
  updateListing,
} from "@/app/(app)/stamboken/(dashboard)/annonser/actions";
import { RabbitPhotos } from "@/components/individual/RabbitPhotos";
import {
  type Answer,
  dayText,
  type EditView,
  type FormRabbit,
  type ListingFields,
  type ListingState,
  NOT_SENT,
  type Preview,
  SEX,
  type Town,
  type Underlag,
} from "@/lib/marknad";
import type { Mode } from "@/lib/mode";
import { draftKey, forgetDraft, keepDraft, recallDraft } from "./draft";
import { Field } from "./Field";
import { ListingPreview } from "./ListingPreview.client";
import styles from "./marknad.module.css";

type Refusal = Extract<Answer, { ok: false }>;
type Audience = NonNullable<ListingFields["audience"]>;

const MAX_BODY = 2000;
const AUDIENCES: Audience[] = ["besattning", "medlem", "alla"];
const TICKS = ["show_phone", "show_email"] as const;
/** The fields with a place of their own for the server's error; any other is said by the button. */
const PLACES = [
  "individuals",
  "body",
  "town",
  "price",
  "audience",
  "show_phone",
];

interface Values {
  individuals: number[];
  body: string;
  town: string;
  region: string;
  price: string;
  /** undefined: not chosen, so the preselection holds. */
  audience?: Audience | null;
  show_phone: boolean;
  show_email: boolean;
  show_number: boolean;
}

/** Kept text, with the `updated_at` of the ad it was written on. */
type Kept = Values & { base?: string };

/** An ad that is saved on the server. */
interface Saved {
  id: number;
  state: ListingState;
  updatedAt: string;
}

const valuesOf = (fields: ListingFields): Values => ({
  individuals: fields.individuals,
  body: fields.body,
  town: fields.town ?? "",
  region: fields.region ?? "",
  price: fields.price === null ? "" : String(fields.price),
  audience: fields.audience ?? undefined,
  show_phone: fields.show_phone,
  show_email: fields.show_email,
  show_number: fields.show_number,
});

const townLabel = ([name, region]: Town) => `${name}, ${region}`;

/** The county of a town that was written and not picked, when only one town has the name. */
function regionOf(towns: Town[], name: string) {
  const value = name.trim().toLowerCase();
  const found = towns.filter((town) => town[0].toLowerCase() === value);
  return found.length === 1 ? found[0] : null;
}

const filterTowns = createFilterOptions<Town>({
  limit: 30,
  stringify: (town) => `${townLabel(town)} ${town[4].join(" ")}`,
});

/** The seller's form, its preview, and publishing (#60). What is refused and what each reader sees is the server's. */
export function ListingForm({
  account,
  host,
  underlag,
  rabbitId,
  ad,
}: {
  account: number;
  /** The database of the host, where the ads are. */
  host: Mode;
  underlag: Underlag;
  /** For a new ad: the rabbit it was started from. */
  rabbitId?: number;
  ad?: { id: number } & Pick<EditView, "state" | "updated_at" | "fields">;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === "sv" ? "sv-SE" : i18n.language;
  const router = useRouter();
  const known = new Set(underlag.rabbits.map((rabbit) => rabbit.id));
  const [initial] = useState<Values>(() =>
    ad
      ? valuesOf(ad.fields)
      : {
          individuals: rabbitId === undefined ? [] : [rabbitId],
          body: "",
          town: underlag.town ?? "",
          region: underlag.region ?? "",
          price: "",
          show_phone: false,
          show_email: false,
          show_number: false,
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
    saved ? { ad: saved.id } : { kanin: rabbitId! },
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
    const recalled = recallDraft<Kept>(key);
    if (!recalled) return;
    const { base, ...kept } = recalled;
    const individuals = kept.individuals?.filter((id) => known.has(id));
    const next = {
      ...initial,
      ...kept,
      individuals: individuals?.length ? individuals : initial.individuals,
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
    const next = { ...values, ...patch };
    latest.current = next;
    setValues(next);
    keepDraft(key, { ...next, base: writtenOn.current ?? saved?.updatedAt });
    if (refused?.field && refused.field in patch) setRefused(null);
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
    top.current?.focus();
  };

  const chosen = values.individuals
    .map((id) => underlag.rabbits.find((rabbit) => rabbit.id === id))
    .filter((rabbit): rabbit is FormRabbit => !!rabbit);
  const nameOf = (rabbit: FormRabbit) => rabbit.name || rabbit.number;
  const uncertified = chosen.find((rabbit) => !rabbit.certificate);
  const valuable = chosen.find((rabbit) => rabbit.valuable);
  const audience =
    values.audience === undefined
      ? valuable && !uncertified
        ? "besattning"
        : "alla"
      : values.audience === "besattning" && uncertified
        ? null
        : values.audience;

  const toFields = (): ListingFields => {
    const picked = values.region ? null : regionOf(towns, values.town);
    const price = values.price.replace(/\s/g, "");
    return {
      individuals: chosen.map((rabbit) => rabbit.id),
      body: values.body,
      town: picked?.[0] ?? values.town.trim(),
      region: picked?.[1] ?? values.region,
      price: !price ? null : /^\d+$/.test(price) ? Number(price) : values.price,
      audience,
      show_phone: values.show_phone,
      show_email: values.show_email,
      show_number: values.show_number,
    };
  };

  function act(action: () => Promise<void>) {
    setRefused(null);
    startTransition(async () => {
      try {
        await action();
      } catch {
        setRefused({ ok: false, status: 0, error: NOT_SENT });
      }
    });
  }

  const see = () =>
    act(async () => {
      const fields = toFields();
      // a preselection is not stored as the seller's choice; publishing stores it
      const draft = {
        ...fields,
        audience: values.audience === undefined ? null : fields.audience,
      };
      let current = saved;
      if (!current) {
        const answer = await createListing(`konto-${account}`, draft);
        if (!answer.ok) return setRefused(answer);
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
        if (!answer.ok) return setRefused(answer);
        current = { ...current, updatedAt: answer.updated_at };
        setSaved(current);
        settle(values, current.id, current.updatedAt);
      }
      const answer = await previewListing(current.id, fields);
      if (!answer.ok) return setRefused(answer);
      setPreview({ answers: answer, fields, values });
    });

  const finish = () =>
    act(async () => {
      const { id } = saved!;
      const { fields, values: sent } = preview!;
      let { updatedAt } = saved!;
      if (published || sent.audience === undefined) {
        const answer = await updateListing(id, fields, updatedAt);
        if (!answer.ok) return setRefused(answer);
        updatedAt = answer.updated_at;
        setSaved({ ...saved!, updatedAt });
      }
      if (!published) {
        const answer = await publishListing(id, updatedAt);
        if (!answer.ok) return setRefused(answer);
        updatedAt = answer.updated_at;
      }
      settle(sent, id, updatedAt);
      // no form is left behind for Back to show
      router.replace(`/annonser/${id}`);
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
    refused?.field === field ? refused.error : undefined;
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
    alert(refused.error);

  if (stale && !ad) return null;
  if (preview)
    return (
      <ListingPreview
        answers={preview.answers}
        headingRef={top}
        host={host}
        published={published}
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
            {underlag.rabbits.map((rabbit) => (
              <label key={rabbit.id} className={styles.pick}>
                <input
                  type="checkbox"
                  checked={values.individuals.includes(rabbit.id)}
                  disabled={chosen.length === 1 && chosen[0].id === rabbit.id}
                  onChange={() => toggle(rabbit.id)}
                />
                <span>
                  <b>{nameOf(rabbit)}</b>
                  <span>
                    {[
                      SEX[rabbit.sex ?? ""]?.[1],
                      rabbit.color?.toLowerCase(),
                      rabbit.number,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </span>
              </label>
            ))}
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

      <section className={styles.stack}>
        {chosen.map((rabbit) => (
          <div key={rabbit.id}>
            <RabbitPhotos
              number={rabbit.number}
              individualId={rabbit.id}
              mayEdit
              title={t("ads.form.photosOf", { name: nameOf(rabbit) })}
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
      </section>

      <Field
        id="falt-body"
        label={
          chosen.length === 1
            ? t("ads.form.about", { name: nameOf(chosen[0]) })
            : t("ads.form.aboutMany")
        }
        multiline
        maxLength={MAX_BODY}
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
        filterOptions={filterTowns}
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

      <Field
        id="falt-price"
        label={t("ads.form.price")}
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
        {AUDIENCES.map((option) => {
          const off = option === "besattning" && !!uncertified;
          return (
            <label
              key={option}
              className={`${styles.pick} ${off ? styles.off : ""}`}
            >
              <input
                type="radio"
                name="audience"
                disabled={off}
                checked={audience === option}
                onChange={() => change({ audience: option })}
              />
              <span>
                <b>{t(`ads.form.to.${option}`)}</b>
                <span>
                  {off
                    ? t("ads.form.noCertificate", {
                        name: nameOf(uncertified),
                      })
                    : t(`ads.form.who.${option}`)}
                </span>
              </span>
            </label>
          );
        })}
        {alert(errorOf("audience"), "falt-audience-error")}
      </fieldset>

      <fieldset className={styles.fieldset}>
        <legend className={styles.label}>{t("ads.form.number")}</legend>
        <p>{t("ads.form.numberHint")}</p>
        <label className={styles.pick}>
          <input
            type="checkbox"
            checked={values.show_number}
            onChange={(event) => change({ show_number: event.target.checked })}
          />
          <span>
            <b>{t("ads.form.showNumber")}</b>
            <span>{t("ads.form.showNumberWhat")}</span>
          </span>
        </label>
      </fieldset>

      <fieldset className={styles.fieldset}>
        <legend className={styles.label}>{t("ads.form.contact")}</legend>
        <p>{t("ads.form.contactHint")}</p>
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
            !saved && chosen[0] ? rabbitPage(chosen[0]) : "/stamboken/annonser"
          }
          className={`sb-btn sb-btn-ghost ${styles.button}`}
        >
          {t("ads.form.cancel")}
        </Link>
      </div>
    </form>
  );
}
