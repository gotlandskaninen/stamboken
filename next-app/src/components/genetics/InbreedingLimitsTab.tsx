import React, { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  Skeleton,
  TextField,
  Typography,
} from "@mui/material";

import {
  useFetchInbreedingLimitsQuery,
  useSetInbreedingLimitsMutation,
} from "@/redux/api/apiSlice";
import { useMode } from "@/lib/mode-context";
import type { Mode } from "@/lib/mode";
import type { Thresholds } from "@/lib/provparning";
import { useQueryView } from "./queryView";
import GeneticsError from "./GeneticsError";

const NOT_A_NUMBER = "Skriv ett tal i procent, till exempel 4 eller 4,5.";

const asText = (limit: number | null) =>
  limit === null ? "" : String(limit).replace(".", ",");

/** "4", "4,5" or "4.5"; undefined for anything else. The server checks the range. */
const asNumber = (text: string) =>
  /^\d+([.,]\d+)?$/.test(text.trim())
    ? Number(text.trim().replace(",", "."))
    : undefined;

function LimitsForm({
  genebankId,
  mode,
  limits,
}: {
  genebankId: number;
  mode: Mode;
  limits: Thresholds;
}) {
  const [shown, setShown] = useState(limits); // what the server compares with (409)
  const [goodMax, setGoodMax] = useState(asText(limits.good_max));
  const [checkMax, setCheckMax] = useState(asText(limits.check_max));
  const [submitted, setSubmitted] = useState(false);
  const [save, { isLoading, isSuccess, error, reset }] =
    useSetInbreedingLimitsMutation();

  const good = asNumber(goodMax);
  const check = checkMax.trim() === "" ? null : asNumber(checkMax);
  const goodError = submitted && good === undefined;
  const checkError = submitted && check === undefined;

  const edit = (set: (text: string) => void) => (text: string) => {
    set(text);
    setSubmitted(false);
    reset(); // the last answer was about other values
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (good === undefined || check === undefined) return;
    const { data } = await save({
      genebankId,
      mode,
      limits: { good_max: good, check_max: check },
      shown,
    });
    if (data) setShown(data);
  };

  return (
    <Box component="form" noValidate onSubmit={handleSubmit}>
      <Box sx={{ display: "flex", gap: 3, flexWrap: "wrap", mb: 3 }}>
        <TextField
          label="Bra upp till (%)"
          size="small"
          value={goodMax}
          onChange={(e) => edit(setGoodMax)(e.target.value)}
          disabled={isLoading}
          error={goodError}
          helperText={goodError ? NOT_A_NUMBER : undefined}
          slotProps={{ htmlInput: { inputMode: "decimal" } }}
          sx={{ width: 280 }}
        />
        <TextField
          label="Utred närmare upp till (%)"
          size="small"
          value={checkMax}
          onChange={(e) => edit(setCheckMax)(e.target.value)}
          disabled={isLoading}
          error={checkError}
          helperText={
            checkError
              ? NOT_A_NUMBER
              : "Lämna tomt för ingen övre gräns. Allt över den första gränsen blir då Utred närmare."
          }
          slotProps={{ htmlInput: { inputMode: "decimal" } }}
          sx={{ width: 280 }}
        />
      </Box>
      {error && (
        <Alert severity="error" sx={{ mb: 3 }}>
          {("data" in error && (error.data as { detail?: string })?.detail) ||
            "Gränserna kunde inte sparas. Försök igen."}
        </Alert>
      )}
      {isSuccess && (
        <Alert severity="success" sx={{ mb: 3 }}>
          Gränserna är sparade och gäller nu i Provparning.
        </Alert>
      )}
      <Button type="submit" variant="contained" disabled={isLoading}>
        {isLoading ? "Sparar..." : "Spara"}
      </Button>
    </Box>
  );
}

/** The genebank's limits for the verdict in Provparning (#671). */
const InbreedingLimitsTab = ({ genebankId }: { genebankId: number }) => {
  const mode = useMode();
  const query = useFetchInbreedingLimitsQuery({ genebankId, mode });
  const { data, failed } = useQueryView(query);

  return (
    <Card sx={{ mb: 6, p: 4 }}>
      <Typography variant="h6" component="h2" gutterBottom>
        Gränser för inavel i Provparning
      </Typography>
      <Typography variant="body2" sx={{ mb: 4, maxWidth: 640 }}>
        Gränserna avgör vilket omdöme avkommans inavelsgrad får i Provparning:
        Bra, Utred närmare eller Hög inavel. En ändring gäller genast för alla
        som provparar i genbanken. Gränserna styr inget annat: Max inavel (F)
        under Parningsförslag påverkas inte.
      </Typography>
      {data ? (
        <LimitsForm
          key={mode}
          genebankId={genebankId}
          mode={mode}
          limits={data}
        />
      ) : failed ? (
        <GeneticsError
          error={query.error ?? { status: 403 }}
          onRetry={() => query.refetch()}
          message="Gränserna gick inte att hämta. Försök igen om en stund."
        />
      ) : (
        <Skeleton variant="rounded" height={120} />
      )}
    </Card>
  );
};

export default InbreedingLimitsTab;
