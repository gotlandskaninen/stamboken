"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { Alert, Box } from "@mui/material";
import {
  LitterRegistrationForm,
  type LitterPrefill,
} from "@/components/herd/LitterRegistrationForm";
import { MatingRegistrationForm } from "@/components/herd/MatingRegistrationForm";
import { BreedingList } from "@/components/herd/BreedingList";
import type { DeleteBreedingOptions } from "./actions";
import type { LitterListingState } from "@/lib/marknad";
import { useUser } from "@/lib/user-context";
import styles from "./min-besattning.module.css";

export interface KullarTabProps {
  breedings: any[] | null;
  userHerdId: string;
  genebankId: number | null;
  /** The litter or mating a to-do on Översikt links to: opened and scrolled to */
  openBreedingId?: number | null;
  showLitterForm: boolean;
  showMatingForm: boolean;
  isSubmittingLitter: boolean;
  isSubmittingMating: boolean;
  deletingBreedingId: number | null;
  /** A litter from a link (ny_kull): the form is prefilled with it; `nonce` makes a second link start afresh */
  litterPrefill?: (LitterPrefill & { nonce: number }) | null;
  /** numrera_om from a link: Numrera om for that year opens */
  renumberRequest?: { year: number; nonce: number } | null;
  /** tillbaka from a link: where "Tillbaka till …" leads after a renumber */
  back?: string | null;
  /** Said after a litter was saved under a number that does not follow the birth order (#518) */
  litterNote?: string | null;
  /** The public ads of the herd's litters (#60); null with the ads off */
  litterAds?: Record<string, LitterListingState> | null;
  onDismissLitterNote?: () => void;
  onShowLitterForm: (v: boolean) => void;
  onShowMatingForm: (v: boolean) => void;
  onLitterSubmit: (data: {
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
  }) => Promise<boolean>;
  onMatingSubmit: (data: {
    mother: string;
    father: string;
    matingDate: string;
    breedNotes: string;
    breedingHerd: string;
  }) => Promise<boolean>;
  onDeleteBreeding: (
    id: number,
    options?: DeleteBreedingOptions,
  ) => Promise<boolean>;
  onRegisterBirth: (data: {
    breedingId: number;
    date: string;
    litter_size: number;
    litter_size6w?: number | null;
    notes?: string;
    litter_number?: number;
  }) => Promise<boolean>;
  onUpdateBreeding: (data: {
    id: number;
    [key: string]: unknown;
  }) => Promise<boolean | { reasonError: string }>;
  onConfirmCount?: (breedingId: number, count: number) => Promise<boolean>;
}

export default function KullarTab({
  breedings,
  userHerdId,
  genebankId,
  openBreedingId,
  showLitterForm,
  showMatingForm,
  isSubmittingLitter,
  isSubmittingMating,
  deletingBreedingId,
  litterPrefill,
  renumberRequest,
  back,
  litterNote,
  litterAds,
  onDismissLitterNote,
  onShowLitterForm,
  onShowMatingForm,
  onLitterSubmit,
  onMatingSubmit,
  onDeleteBreeding,
  onRegisterBirth,
  onUpdateBreeding,
  onConfirmCount,
}: KullarTabProps) {
  const router = useRouter();
  const user = useUser();
  const breedingList = breedings;

  // Without the list the litter form cannot find the open mating and would register a second one
  if (breedingList === null)
    return (
      <div className={styles["mb-empty"]} role="alert">
        <p style={{ margin: "0 0 12px" }}>
          Kullar och parningar kunde inte hämtas, så inget kan registreras just
          nu.
        </p>
        <button
          type="button"
          className="sb-btn sb-btn-secondary"
          onClick={() => router.refresh()}
        >
          Försök igen
        </button>
      </div>
    );

  return (
    <div>
      <div
        className={styles["mb-toolbar"]}
        style={{ justifyContent: "space-between" }}
      >
        <h2 className="sb-h5" style={{ margin: 0 }}>
          Kullar och parningar
        </h2>
        {!showLitterForm && !showMatingForm && (
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              onClick={() => onShowMatingForm(true)}
            >
              Ny parning
            </button>
            <button
              type="button"
              className="sb-btn sb-btn-sm"
              onClick={() => onShowLitterForm(true)}
            >
              + Ny kull
            </button>
          </div>
        )}
      </div>

      {litterNote && !showLitterForm && (
        <Alert
          severity="warning"
          onClose={onDismissLitterNote}
          sx={{ mb: 3 }}
          data-testid="litter-note"
        >
          {litterNote}
        </Alert>
      )}

      {showLitterForm && (
        <Box sx={{ mb: 3 }}>
          <LitterRegistrationForm
            key={litterPrefill?.nonce}
            prefill={litterPrefill}
            herdId={userHerdId || ""}
            genebankId={genebankId}
            onSubmit={onLitterSubmit}
            onCancel={() => onShowLitterForm(false)}
            isSubmitting={isSubmittingLitter}
          />
        </Box>
      )}

      {showMatingForm && (
        <Box sx={{ mb: 3 }}>
          <MatingRegistrationForm
            herdId={userHerdId || ""}
            genebankId={genebankId}
            onSubmit={onMatingSubmit}
            onCancel={() => onShowMatingForm(false)}
            isSubmitting={isSubmittingMating}
          />
        </Box>
      )}

      <BreedingList
        breedings={breedingList || []}
        isLoading={false}
        canEdit={!!userHerdId}
        canRenumber={
          user.is_admin ||
          (genebankId != null && !!user.is_manager?.includes(genebankId)) ||
          !!user.is_owner?.includes(userHerdId)
        }
        herdId={userHerdId || undefined}
        openId={openBreedingId}
        renumberRequest={renumberRequest}
        back={back}
        litterAds={litterAds}
        onDelete={onDeleteBreeding}
        isDeletingId={deletingBreedingId}
        onRegisterFirst={() => onShowMatingForm(true)}
        onRegisterBirth={onRegisterBirth}
        onUpdate={onUpdateBreeding}
        onConfirmCount={onConfirmCount}
      />
    </div>
  );
}
