"use client";

// #374: the buyer asks for a rabbit bought from another herd; the herd that holds it approves or rejects.
import React, { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Alert,
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
} from "@mui/material";
import { numberForm } from "@/components/herd/NumberConflictDialog";
import { SaleDatePicker } from "@/components/individual/SaleDatePicker";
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
import { BackDialog } from "@/components/BackDialog";

const rabbitLabel = (r: { number: string; name: string | null }) =>
  r.name ? `${r.number} ${r.name}` : r.number;
// Where the rabbit stands, for a member: GX1/MX1 are the register's codes for "sold outside the genebank".
const standsIn = (herd: string) =>
  isOutsideGenebankHerd(herd)
    ? "står som såld utanför genbanken"
    : `står i besättning ${herd}`;

/** The buyer's herd and who holds it; the name stays out of the picture Tyck till takes (#537). */
export function BuyerHerd({
  herd,
  holder_name,
}: Pick<SaleRequest, "herd" | "holder_name">) {
  return holder_name ? (
    <>
      {herd} <span data-tyck-till="dolj">({holder_name})</span>
    </>
  ) : (
    herd
  );
}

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
      const result = await findSaleRabbit(herd, number.trim(), env).catch(
        () => ({
          success: false as const,
          error: "Det gick inte att nå servern. Försök igen.",
        }),
      );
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
      ).catch(() => ({
        success: false as const,
        error: "Det gick inte att nå servern. Försök igen.",
      }));
      if (!result.success) return setError(result.error);
      setSent(result.data);
      router.refresh();
    });

  return (
    <BackDialog
      open
      busy={pending}
      dirty={!sent && number.trim() !== ""}
      onClose={onClose}
      fullWidth
      maxWidth="xs"
    >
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
              placeholder={numberForm(herd)}
              fullWidth
              margin="dense"
            />
            {found && (
              <>
                <p>
                  {rabbitLabel(found)} {standsIn(found.herd)}.
                </p>
                <SaleDatePicker value={date} onChange={setDate} />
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
        <Button onClick={onClose} disabled={pending}>
          {sent ? "Stäng" : "Avbryt"}
        </Button>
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
    </BackDialog>
  );
}

export function AnswerSaleDialog({
  request,
  seller,
  onClose,
}: {
  /** `seller_date`: the date the seller gave when Finns kvar stopped it, for genbanksansvarig (#542, #761). */
  request: SaleRequest & { seller_date?: string | null };
  /** Genbanksansvarig answers in the place of `seller`, the herd holding the rabbit (#374). */
  seller?: string;
  onClose: () => void;
}) {
  const env = useMode();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [date, setDate] = useState(
    request.sale_date ?? request.seller_date ?? "",
  );
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const buyer = <BuyerHerd {...request} />;

  const answer = (call: () => ReturnType<typeof approveSaleRequest>) =>
    start(async () => {
      setError(null);
      const result = await call().catch(() => ({
        success: false as const,
        error: "Det gick inte att nå servern. Försök igen.",
      }));
      if (!result.success) return setError(result.error);
      router.refresh();
      onClose();
    });

  return (
    <BackDialog
      open
      busy={pending}
      dirty={
        reason.trim() !== "" ||
        date !== (request.sale_date ?? request.seller_date ?? "")
      }
      onClose={onClose}
      fullWidth
      maxWidth="xs"
    >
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
            label={
              seller
                ? "Skäl (köparen får läsa det)"
                : "Skäl (genbanksansvarig får läsa det)"
            }
            helperText={
              seller
                ? undefined
                : "Begäran går till genbanksansvarig, som avgör försäljningen."
            }
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            multiline
            minRows={3}
            fullWidth
            margin="dense"
          />
        ) : (
          <SaleDatePicker
            value={date}
            onChange={(value) => {
              setDate(value);
              setError(null);
            }}
            helperText={
              request.sale_date
                ? "Köparen har angett datumet. Rätta det om det är fel."
                : request.seller_date
                  ? "Säljaren har angett datumet. Rätta det om det är fel."
                  : seller
                    ? "Datumet är okänt. Skriv det datum som går att få fram."
                    : "Datumet är okänt. Skriv dagen då du sålde kaninen."
            }
          />
        )}
        {error && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={pending}>
          Avbryt
        </Button>
        {rejecting ? (
          <Button
            color="error"
            variant="contained"
            disabled={pending || !reason.trim()}
            onClick={() =>
              answer(() =>
                rejectSaleRequest(
                  request.id,
                  reason,
                  env,
                  seller !== undefined,
                ),
              )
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
                answer(() =>
                  approveSaleRequest(
                    request.id,
                    date,
                    env,
                    seller !== undefined,
                  ),
                )
              }
            >
              Godkänn försäljningen
            </Button>
          </>
        )}
      </DialogActions>
    </BackDialog>
  );
}
