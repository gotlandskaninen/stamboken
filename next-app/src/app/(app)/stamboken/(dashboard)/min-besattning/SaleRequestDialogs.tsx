"use client";

// #374: the buyer asks for a rabbit bought from another herd; the herd that holds it approves or rejects.
import React, { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
} from "@mui/material";
import { useMode } from "@/lib/mode-context";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import {
  approveSaleRequest,
  findSaleRabbit,
  rejectSaleRequest,
  sendSaleRequest,
  type SaleRabbit,
  type SaleRequest,
} from "./actions";

const today = () => new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD in the browser's day
const rabbitLabel = (r: { number: string; name: string | null }) =>
  r.name ? `${r.number} ${r.name}` : r.number;
// Where the rabbit stands, for a member: GX1/MX1 are the register's codes for "sold outside the genebank".
const standsIn = (herd: string) =>
  isOutsideGenebankHerd(herd)
    ? "står som såld utanför genbanken"
    : `står i besättning ${herd}`;

export function RequestRabbitDialog({
  herd,
  onClose,
}: {
  herd: string;
  onClose: () => void;
}) {
  const env = useMode();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [number, setNumber] = useState("");
  const [found, setFound] = useState<SaleRabbit | null>(null);
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ escalated: boolean } | null>(null);

  const find = () =>
    start(async () => {
      setError(null);
      const result = await findSaleRabbit(herd, number.trim(), env);
      if (result.success) setFound(result.data);
      else setError(result.error);
    });
  const send = () =>
    start(async () => {
      if (!found) return;
      setError(null);
      const result = await sendSaleRequest(
        herd,
        found.number,
        found.herd,
        date,
        env,
      );
      if (!result.success) return setError(result.error);
      setSent(result.data);
      router.refresh();
    });

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Begär en kanin du har köpt</DialogTitle>
      <DialogContent>
        {sent && found ? (
          <p>
            {!sent.escalated
              ? `Begäran är skickad till ${found.herd}.`
              : isOutsideGenebankHerd(found.herd)
                ? "Begäran går till genbanksansvarig, som avgör försäljningen."
                : `${found.herd} kan inte få frågan i Stamboken. Begäran går till genbanksansvarig, som avgör försäljningen.`}{" "}
            Du får en notis när försäljningen är avgjord.
          </p>
        ) : (
          <>
            <p>
              Har säljaren inte registrerat försäljningen i Stamboken? Ange
              kaninens individnummer. Säljaren får frågan och registrerar
              försäljningen till din besättning.
            </p>
            <TextField
              label="Individnummer"
              value={number}
              onChange={(e) => {
                setNumber(e.target.value);
                setFound(null);
              }}
              placeholder="G1274-2312"
              fullWidth
              margin="dense"
            />
            {found && (
              <>
                <p>
                  {rabbitLabel(found)} {standsIn(found.herd)}.
                </p>
                <TextField
                  label="Säljdatum"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  slotProps={{
                    inputLabel: { shrink: true },
                    htmlInput: { max: today() },
                  }}
                  fullWidth
                  margin="dense"
                />
              </>
            )}
            {error && (
              <Alert severity="error" sx={{ mt: 1 }}>
                {error}
              </Alert>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{sent ? "Stäng" : "Avbryt"}</Button>
        {!sent &&
          (found ? (
            <Button
              variant="contained"
              onClick={send}
              disabled={pending || !date}
            >
              Skicka begäran
            </Button>
          ) : (
            <Button
              variant="contained"
              onClick={find}
              disabled={pending || !number.trim()}
            >
              Sök
            </Button>
          ))}
      </DialogActions>
    </Dialog>
  );
}

export function AnswerSaleDialog({
  request,
  seller,
  onClose,
}: {
  request: SaleRequest;
  /** Genbanksansvarig answers in the place of `seller`, the herd holding the rabbit (#374). */
  seller?: string;
  onClose: () => void;
}) {
  const env = useMode();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [date, setDate] = useState(request.sale_date);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const buyer = request.holder_name
    ? `${request.herd} (${request.holder_name})`
    : request.herd;

  const answer = (call: () => ReturnType<typeof approveSaleRequest>) =>
    start(async () => {
      setError(null);
      const result = await call();
      if (!result.success) return setError(result.error);
      router.refresh();
      onClose();
    });

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Försäljning av {request.number}</DialogTitle>
      <DialogContent>
        {seller ? (
          <p>
            {buyer} har köpt {rabbitLabel(request)} av {seller}. Du svarar i
            säljarens ställe. Godkänner du blir det en vanlig försäljning från{" "}
            {seller} till {request.herd}.
          </p>
        ) : (
          <p>
            {buyer} har köpt {rabbitLabel(request)} och ber dig registrera
            försäljningen. Godkänner du blir det en vanlig försäljning till{" "}
            {request.herd}.
          </p>
        )}
        {rejecting ? (
          <TextField
            label="Skäl (köparen får läsa det)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            multiline
            minRows={3}
            fullWidth
            margin="dense"
          />
        ) : (
          <TextField
            label="Säljdatum"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            helperText="Köparen har angett datumet. Rätta det om det är fel."
            slotProps={{
              inputLabel: { shrink: true },
              htmlInput: { max: today() },
            }}
            fullWidth
            margin="dense"
          />
        )}
        {error && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Avbryt</Button>
        {rejecting ? (
          <Button
            color="error"
            variant="contained"
            disabled={pending || !reason.trim()}
            onClick={() =>
              answer(() => rejectSaleRequest(request.id, reason, env))
            }
          >
            Avvisa begäran
          </Button>
        ) : (
          <>
            <Button disabled={pending} onClick={() => setRejecting(true)}>
              Avvisa
            </Button>
            <Button
              variant="contained"
              disabled={pending || !date}
              onClick={() =>
                answer(() => approveSaleRequest(request.id, date, env))
              }
            >
              Godkänn försäljningen
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
