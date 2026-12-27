"use client";

import React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import NextLink from "next/link";

import { useUser } from "@/lib/user-context";
import { useMode } from "@/lib/mode-context";
import {
  registerBreeding as registerBreedingAction,
  suggestIndividualNumber,
  registerBirth as registerBirthAction,
  updateBreeding as updateBreedingAction,
  confirmLitterCount,
  deleteBreeding as deleteBreedingAction,
  getIndividualNumber,
  type DeleteBreedingOptions,
} from "./actions";
import type { LitterPrefill } from "@/components/herd/LitterRegistrationForm";
import { useNotifications } from "@/contexts/NotificationContext";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useTranslation } from "react-i18next";

import { Masthead } from "@/components/shell/Masthead";
import { ModeSwitchButton } from "@/components/shell/ModeSwitch.client";
import { HerdSwitcher } from "@/components/shell/HerdSwitcher";
import { TabBar } from "@/components/shell/TabBar";
import { MB_TABS, TabPanel, type TabValue } from "./min-besattning-ui";
import type { MyReport } from "../arsrapport/lib";
import type { SaleRequests } from "./actions";
import OversiktTab from "./OversiktTab";
import VisitorOverview from "./VisitorOverview";
import KaninerTab from "./KaninerTab";
import KullarTab from "./KullarTab";
import type { LitterListingState } from "@/lib/marknad";
import SlakttradTab from "./SlakttradTab";
import styles from "./min-besattning.module.css";

interface MinBesattningContentProps {
  herd: any | null;
  breedings: any[] | null;
  herdNumber: string | null;
  initialTab: string | null;
  reportTodo?: MyReport | null;
  saleRequests?: SaleRequests | null;
  litterAds?: Record<string, LitterListingState> | null;
  herdFetchFailed?: boolean;
}

export default function MinBesattningContent({
  herd,
  breedings,
  herdNumber,
  initialTab,
  reportTodo,
  saleRequests,
  litterAds,
  herdFetchFailed = false,
}: MinBesattningContentProps) {
  const router = useRouter();
  const env = useMode();
  const user = useUser();
  const { t } = useTranslation();

  // Suppress interactive content until hydration completes — SSR HTML includes
  // buttons that aren't wired to React event handlers yet. Without this guard,
  // Playwright clicks the SSR button before hydration and the click is lost.
  const [isHydrated, setIsHydrated] = React.useState(false);
  React.useEffect(() => setIsHydrated(true), []);

  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  // Use server-provided initialTab for first render (available before Suspense resolves)
  const effectiveInitialTab = initialTab || tabParam;
  const [activeTab, setActiveTab] = React.useState<TabValue>(
    effectiveInitialTab === "individuals" ||
      effectiveInitialTab === "breeding" ||
      effectiveInitialTab === "pedigree"
      ? effectiveInitialTab
      : "overview",
  );

  // A missing tab is Översikt, also when Back returns to the plain address
  React.useEffect(() => {
    setActiveTab(
      tabParam === "individuals" ||
        tabParam === "breeding" ||
        tabParam === "pedigree"
        ? tabParam
        : "overview",
    );
  }, [tabParam]);

  const { addNotification } = useNotifications();
  const { showSnackbar } = useSnackbar();
  React.useEffect(() => {
    const url = new URL(window.location.href);
    const number = url.searchParams.get("angrad");
    if (!number) return;
    url.searchParams.delete("angrad");
    window.history.replaceState(null, "", url);
    showSnackbar(t("individual.registration.undone", { number }), "success");
  }, [searchParams, showSnackbar, t]);

  // Translate common backend error messages to current language
  const translateBackendError = (msg: string): string => {
    const map: Record<string, string> = {
      "Breeding already registered": t("breeding.alreadyRegistered"),
      Forbidden: t("breeding.forbidden"),
      "Not logged in": t("breeding.notLoggedIn"),
      "Birth already registered.": t("breeding.birthAlreadyRegistered"),
    };
    return map[msg] || msg;
  };

  // Helper: show error snackbar + persistent notification with admin info
  const showBreedingError = (message: string, context: string) => {
    const translated = translateBackendError(message);
    showSnackbar(translated, "error");
    addNotification({
      title: context,
      message: translated,
      type: "error",
      action: {
        label: "Kopiera felinfo",
        onClick: () => {
          navigator.clipboard.writeText(
            `${context}: ${message} (${new Date().toISOString()})`,
          );
          showSnackbar("Felinfo kopierad till clipboard", "info");
        },
      },
    });
  };

  // Herd ID comes from server (page.tsx reads searchParams.herd)
  const userHerdId = herdNumber || user?.is_owner?.[0];

  // Data always comes from server props (SSR via page.tsx)
  const herdData = herd;
  // Another member's herd (#594): only its rabbits and contact details
  const visitor = !(
    user?.is_admin ||
    user?.is_owner?.includes(userHerdId ?? "") ||
    user?.is_manager?.includes(herdData?.genebank)
  );
  const breedingList = breedings;

  const [showLitterForm, setShowLitterForm] = React.useState(false);
  const [isSubmittingLitter, setIsSubmittingLitter] = React.useState(false);
  const [showMatingForm, setShowMatingForm] = React.useState(false);
  const [isSubmittingMating, setIsSubmittingMating] = React.useState(false);
  const [deletingBreedingId, setDeletingBreedingId] = React.useState<
    number | null
  >(null);

  const genebankId: number | null = herdData?.genebank ?? null;

  // A link from a registration that waits for a renumber (#484): ny_kull opens + Ny kull prefilled, numrera_om opens
  // Numrera om for the year, tillbaka says where to go after. Read once and removed from the address, so a reload or
  // a draft typed later is never overwritten by them.
  const [litterPrefill, setLitterPrefill] = React.useState<
    (LitterPrefill & { nonce: number }) | null
  >(null);
  const [renumberRequest, setRenumberRequest] = React.useState<{
    year: number;
    nonce: number;
    include?: number;
  } | null>(null);
  const [back, setBack] = React.useState<string | null>(null);
  const arrivals = React.useRef(0);
  React.useEffect(() => {
    const url = new URL(window.location.href);
    const q = url.searchParams;
    const newLitter = q.get("ny_kull") === "1";
    const asked = newLitter || q.has("numrera_om");
    if (!asked) return;
    const read = (k: string) => q.get(k);
    const id = (k: string) =>
      /^\d+$/.test(read(k) ?? "") ? Number(read(k)) : null;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(read("fodd") ?? "")
      ? read("fodd")
      : null;
    const count = id("antal");
    const year = id("numrera_om");
    const include = id("med"); // a litter without a number that Numrera om takes along (#484 step 5)
    const mother = id("mor");
    const father = id("far");
    const mating = id("parning");
    setBack(read("tillbaka"));
    [
      "ny_kull",
      "mor",
      "far",
      "fodd",
      "antal",
      "parning",
      "numrera_om",
      "med",
      "tillbaka",
    ].forEach((k) => q.delete(k));
    window.history.replaceState(null, "", url);
    const nonce = ++arrivals.current;
    if (year)
      setRenumberRequest({ year, nonce, include: include ?? undefined });
    if (newLitter && date) {
      // a parent the link leaves out, or that cannot be read now, is asked for in the form
      Promise.all([
        mother ? getIndividualNumber(mother) : null,
        father ? getIndividualNumber(father) : null,
      ]).then(([m, f]) => {
        if (mother && !m?.success)
          showSnackbar(
            "Modern kunde inte hämtas. Fyll i kullen själv.",
            "warning",
          );
        setLitterPrefill({
          nonce,
          mother: m?.success
            ? { number: m.data.number, name: m.data.name }
            : null,
          father: f?.success
            ? { number: f.data.number, name: f.data.name }
            : null,
          birthDate: date,
          totalBorn: count,
          matingId: m?.success ? mating : null,
        });
        setShowLitterForm(true);
        setShowMatingForm(false);
      });
    }
  }, [searchParams, showSnackbar]);

  const [litterNote, setLitterNote] = React.useState<string | null>(null);

  const handleLitterSubmit = async (data: {
    mother: string;
    father: string;
    birthDate: string;
    breedingDate: string;
    totalBorn: number;
    aliveAt6w: number | null;
    birthNotes: string;
    breedingHerd: string;
    litterNumber?: number;
    matingId?: number;
  }): Promise<boolean> => {
    setIsSubmittingLitter(true);
    try {
      // Check if a matching breeding already exists (same parents, no birth yet)
      // This handles: (a) mating registered earlier via "Ny parning"
      //               (b) retry after a failed birth call left an orphan breeding
      // Pick the most recent open mating within gestation window (26-38 days before birth)
      const birthDate = new Date(data.birthDate);
      const openMatings = (breedingList || [])
        .filter(
          (b: any) =>
            b.mother === data.mother &&
            b.father === data.father &&
            !b.birth_date &&
            b.breed_date,
        )
        .map((b: any) => ({
          ...b,
          _daysBeforeBirth: Math.round(
            (birthDate.getTime() - new Date(b.breed_date).getTime()) / 86400000,
          ),
        }))
        .filter(
          (b: any) => b._daysBeforeBirth >= 20 && b._daysBeforeBirth <= 45,
        )
        .sort(
          (a: any, b: any) =>
            Math.abs(a._daysBeforeBirth - 31) -
            Math.abs(b._daysBeforeBirth - 31),
        );
      // A litter from a link names its open mating (#484): the birth goes there, whatever its date
      let existingBreeding: { id: number } | null = data.matingId
        ? { id: data.matingId }
        : openMatings[0] || null;
      // A doe bought pregnant: her mating is still the seller's, and the server names it (#355), also with its
      // refusal of a number. Any other refusal here is told by the registration below.
      if (!existingBreeding && data.father) {
        const suggestion = await suggestIndividualNumber({
          mother: data.mother,
          father: data.father,
          birth_date: data.birthDate,
        });
        // sold twice: the birth and a new mating are both refused, and only the genebank's manager can move this one
        if (
          !suggestion.success &&
          suggestion.errorTitle === "mating_in_other_herd"
        ) {
          showBreedingError(
            suggestion.error,
            t("breeding.couldNotRegisterLitter"),
          );
          return false;
        }
        existingBreeding =
          (suggestion.success
            ? suggestion.data.open_mating
            : suggestion.openMating) ?? null;
      }

      let breedingId: number;

      if (existingBreeding) {
        // Reuse existing breeding record
        breedingId = existingBreeding.id;
      } else {
        // The estimated mating, never before her latest litter in between: a doe can be mated the day she kindles
        // (the server's estimated_mating). shortcut: sees only this herd's litters, so a doe that kindled in another
        // herd less than 31 days before gets the server's refusal naming that litter; estimate on the server if it
        // happens.
        const kindled = (breedingList || [])
          .filter((b: any) => b.mother === data.mother && b.birth_date)
          .map((b: any) => String(b.birth_date).slice(0, 10))
          .filter((d: string) => d >= data.breedingDate && d < data.birthDate)
          .sort()
          .pop();
        // Create new breeding event (date = estimated breeding date)
        const breedingResult = await registerBreedingAction(
          {
            father: data.father,
            mother: data.mother,
            date: kindled ?? data.breedingDate,
            notes: "",
            breeding_herd: data.breedingHerd,
          },
          env,
        );

        if (!breedingResult.success) {
          showBreedingError(
            breedingResult.error || t("breeding.couldNotRegisterMating"),
            t("breeding.couldNotRegisterMating"),
          );
          return false;
        }
        breedingId = breedingResult.data.id;
      }

      // Register birth info on the breeding record
      const birthResult = await registerBirthAction(
        breedingId,
        {
          date: data.birthDate,
          litter_size: data.totalBorn,
          litter_size6w: data.aliveAt6w,
          notes: data.birthNotes || undefined,
          litter_number: data.litterNumber,
          // the parents the form shows: a mating from a link or a stale list whose parents changed is a 409
          parents: { mother: data.mother, father: data.father || null },
        },
        env,
      );

      if (!birthResult.success) {
        // The mating created just now for this litter goes again: left behind, it would block the real one (#352).
        // Only while it has no birth: a lost answer may have saved the birth after all.
        if (!existingBreeding)
          await deleteBreedingAction(breedingId, env, true);
        showBreedingError(
          birthResult.error || t("breeding.couldNotRegisterLitter"),
          t("breeding.couldNotRegisterLitter"),
        );
        return false;
      }

      showSnackbar(t("breeding.litterRegistered"), "success");
      // No free litter number fits the birth order (#518): the answer says so, and the owner is told
      const number = Number(birthResult.data.litter_number);
      const conflicts = (
        birthResult.data as { litter_number_conflicts?: unknown[] }
      ).litter_number_conflicts;
      setLitterNote(
        conflicts?.length
          ? Number.isFinite(number)
            ? t("breeding.litterOutOfOrder", { number })
            : t("breeding.litterOutOfOrderNoNumber")
          : null,
      );

      setShowLitterForm(false);
      return true;
    } catch {
      showBreedingError(
        t("breeding.errorRegistering"),
        t("breeding.errorRegistering"),
      );
      return false;
    } finally {
      setIsSubmittingLitter(false);
    }
  };

  const handleMatingSubmit = async (data: {
    mother: string;
    father: string;
    matingDate: string;
    breedNotes: string;
    breedingHerd: string;
  }): Promise<boolean> => {
    setIsSubmittingMating(true);
    try {
      const result = await registerBreedingAction(
        {
          father: data.father,
          mother: data.mother,
          date: data.matingDate,
          notes: data.breedNotes || "",
          breeding_herd: data.breedingHerd,
        },
        env,
      );

      if (!result.success) {
        showBreedingError(
          result.error || t("breeding.couldNotRegisterMating"),
          t("breeding.couldNotRegisterMating"),
        );
        return false;
      }

      showSnackbar(t("breeding.matingRegisteredMsg"), "success");

      setShowMatingForm(false);
      return true;
    } catch {
      showBreedingError(
        t("breeding.errorRegistering"),
        t("breeding.errorRegistering"),
      );
      return false;
    } finally {
      setIsSubmittingMating(false);
    }
  };

  const handleDeleteBreeding = async (
    breedingId: number,
    options?: DeleteBreedingOptions,
  ): Promise<boolean> => {
    setDeletingBreedingId(breedingId);
    try {
      const result = await deleteBreedingAction(
        breedingId,
        env,
        options?.onlyOpen ?? false,
        options,
      );
      if (result.success) {
        showSnackbar(
          t(
            options?.mating === "keep"
              ? "breeding.matingKept"
              : "breeding.breedingDeleted",
          ),
          "success",
        );
        return true;
      } else {
        showBreedingError(
          result.error || t("breeding.couldNotDelete"),
          t("breeding.couldNotDelete"),
        );
        if (result.title === "roster_changed" || result.title === "has_birth")
          router.refresh();
      }
    } catch {
      showBreedingError(t("breeding.errorGeneric"), t("breeding.errorGeneric"));
    } finally {
      setDeletingBreedingId(null);
    }
    return false;
  };

  // The former inline onRegisterBirth/onUpdate lambdas on <BreedingList> become
  // named handlers so KullarTab can receive them:
  const handleRegisterBirth = async (data: {
    breedingId: number;
    date: string;
    litter_size: number;
    litter_size6w?: number | null;
    notes?: string;
    litter_number?: number;
  }): Promise<boolean> => {
    const result = await registerBirthAction(
      data.breedingId,
      {
        date: data.date,
        litter_size: data.litter_size,
        litter_size6w: data.litter_size6w,
        notes: data.notes,
        litter_number: data.litter_number,
      },
      env,
    );
    if (result.success) {
      showSnackbar(t("breeding.litterRegistered"), "success");
      return true;
    }
    showBreedingError(
      result.error || t("breeding.couldNotRegisterLitter"),
      t("breeding.couldNotRegisterLitter"),
    );
    return false;
  };

  const handleUpdateBreeding = async (data: {
    id: number;
    [key: string]: unknown;
  }): Promise<boolean | { reasonError: string }> => {
    const { id, ...rest } = data;
    const result = await updateBreedingAction(id, rest, env);
    if (result.success) {
      showSnackbar(t("breeding.updated"), "success");
      return true;
    }
    if ("field" in result && result.field === "reason") {
      return { reasonError: result.error }; // shown at the reason field
    }
    showBreedingError(
      result.error || t("breeding.errorGeneric"),
      t("breeding.editTitle"),
    );
    return false;
  };

  const handleConfirmCount = async (
    id: number,
    count: number,
  ): Promise<boolean> => {
    const result = await confirmLitterCount(id, count, env);
    if (result.success) {
      showSnackbar(t("breeding.updated"), "success");
      return true;
    }
    showBreedingError(
      result.error || t("breeding.errorGeneric"),
      t("breeding.confirmCount"),
    );
    return false;
  };

  // Programmatic tab change (quick actions, "Se alla kaniner →" links) — same
  // URL contract as the old MUI Tabs onChange
  const goTab = (tab: TabValue) => {
    setActiveTab(tab);
    const params = new URLSearchParams();
    params.set("tab", tab);
    if (userHerdId) params.set("herd", userHerdId);
    router.replace(`/stamboken/min-besattning?${params.toString()}`, {
      scroll: false,
    });
  };

  const makeTabHref = (key: string) => {
    const params = new URLSearchParams();
    params.set("tab", key);
    if (userHerdId) params.set("herd", userHerdId);
    return `/stamboken/min-besattning?${params.toString()}`;
  };

  const shownTab = visitor && activeTab === "breeding" ? "overview" : activeTab;

  const tabBar = (
    <TabBar
      tabs={visitor ? MB_TABS.filter((t) => t.key !== "breeding") : MB_TABS}
      active={shownTab}
      makeHref={makeTabHref}
      idBase="herd"
    />
  );

  // Show loading until hydration completes
  if (!isHydrated) {
    return (
      <React.Fragment>
        {tabBar}
        <div className={`${styles["mb-container"]} ${styles["mb-main"]}`}>
          <p className="sb-meta">Laddar…</p>
        </div>
      </React.Fragment>
    );
  }

  if (!userHerdId) {
    return (
      <div className={`${styles["mb-container"]} ${styles["mb-main"]}`}>
        <div className={styles["mb-empty"]}>
          <h2 className="sb-h6">Ingen besättning hittad</h2>
          <p>Du verkar inte vara ägare till någon besättning.</p>
        </div>
      </div>
    );
  }

  // The fetch itself failed (timeout, 5xx): a retry can help
  if (!herdData && herdFetchFailed) {
    return (
      <div className={`${styles["mb-container"]} ${styles["mb-main"]}`}>
        <div className={styles["mb-empty"]}>
          <h2 className="sb-h6">Kunde inte ladda besättningsdata</h2>
          <p>Ett fel uppstod när besättningsdata skulle hämtas.</p>
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            onClick={() => router.refresh()}
          >
            Försök igen
          </button>
        </div>
      </div>
    );
  }

  // The API returns null for an unknown herd or one the user cannot see; a retry cannot help
  if (!herdData) {
    return (
      <div className={`${styles["mb-container"]} ${styles["mb-main"]}`}>
        <div className={styles["mb-empty"]}>
          <h2 className="sb-h6">{t("herdPage.notFoundTitle")}</h2>
          <p>{t("herdPage.notFoundText", { herd: userHerdId })}</p>
          <NextLink
            className="sb-btn sb-btn-secondary"
            href="/stamboken/min-besattning"
          >
            {t("herdPage.backToMyHerd")}
          </NextLink>
        </div>
      </div>
    );
  }

  const breed = userHerdId.startsWith("G") ? "Gotlandskanin" : "Mellerudskanin";
  const sinceYear = herdData.start_date
    ? String(herdData.start_date).slice(0, 4)
    : null;

  return (
    <React.Fragment>
      <Masthead
        eyebrow={`Besättning ${userHerdId}`}
        title={herdData.herd_name || `Besättning ${userHerdId}`}
        meta={
          <React.Fragment>
            {breed}
            {sinceYear ? ` · Genbanksbesättning sedan ${sinceYear}` : null}
            {" · "}
            <span className="sb-tag-dot">
              {herdData.is_active ? "Aktiv" : "Inaktiv"}
            </span>
          </React.Fragment>
        }
        actions={
          <React.Fragment>
            {user?.is_owner && user.is_owner.length > 1 && (
              <HerdSwitcher
                herds={user.is_owner.map((id) => ({
                  id,
                  label: user.inactive_herds?.includes(id)
                    ? `${id} (${t("herdPage.inactive")})`
                    : id,
                }))}
                active={userHerdId}
              />
            )}
            {user?.is_owner?.includes(userHerdId) && (
              <ModeSwitchButton to="demo" />
            )}
          </React.Fragment>
        }
      />
      {tabBar}
      <div className={`${styles["mb-container"]} ${styles["mb-main"]}`}>
        <TabPanel value={shownTab} index="overview">
          {visitor ? (
            <VisitorOverview herd={herdData} onGoTab={goTab} />
          ) : (
            <OversiktTab
              herd={herdData}
              breedings={breedingList}
              herdNumber={userHerdId}
              isOwnHerd={!!user?.is_owner?.includes(userHerdId)}
              genebankId={genebankId}
              reportTodo={reportTodo}
              saleRequests={saleRequests}
              onGoTab={goTab}
              onNewLitter={() => {
                setShowLitterForm(true);
                setShowMatingForm(false);
                goTab("breeding");
              }}
              onNewMating={() => {
                setShowMatingForm(true);
                setShowLitterForm(false);
                goTab("breeding");
              }}
            />
          )}
        </TabPanel>
        <TabPanel value={shownTab} index="individuals">
          <KaninerTab
            individuals={herdData?.individuals || []}
            herdNumber={userHerdId}
            genebankId={genebankId}
            visitor={visitor}
          />
        </TabPanel>
        <TabPanel value={shownTab} index="breeding">
          <KullarTab
            breedings={breedingList}
            litterAds={litterAds}
            userHerdId={userHerdId}
            genebankId={genebankId}
            openBreedingId={Number(searchParams.get("breeding")) || null}
            showLitterForm={showLitterForm}
            showMatingForm={showMatingForm}
            isSubmittingLitter={isSubmittingLitter}
            isSubmittingMating={isSubmittingMating}
            deletingBreedingId={deletingBreedingId}
            litterPrefill={litterPrefill}
            renumberRequest={renumberRequest}
            back={back}
            onShowLitterForm={(v) => {
              setShowLitterForm(v);
              if (v) setShowMatingForm(false);
            }}
            onShowMatingForm={(v) => {
              setShowMatingForm(v);
              if (v) setShowLitterForm(false);
            }}
            litterNote={litterNote}
            onDismissLitterNote={() => setLitterNote(null)}
            onLitterSubmit={handleLitterSubmit}
            onMatingSubmit={handleMatingSubmit}
            onDeleteBreeding={handleDeleteBreeding}
            onRegisterBirth={handleRegisterBirth}
            onUpdateBreeding={handleUpdateBreeding}
            onConfirmCount={handleConfirmCount}
          />
        </TabPanel>
        <TabPanel value={shownTab} index="pedigree">
          <SlakttradTab individuals={herdData?.individuals || []} />
        </TabPanel>
      </div>
    </React.Fragment>
  );
}
