"use client";

import React from "react";
import {
  Alert,
  Box,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  FormControlLabel,
  Radio,
  FormHelperText,
  RadioGroup,
  TextField,
  useMediaQuery,
} from "@mui/material";
import NextLink from "next/link";
import { useTheme } from "@mui/material/styles";
import { useTranslation } from "react-i18next";
import { BuyerAddressFields } from "./BuyerAddressFields";
import { addressErrors, joinAddress } from "@/lib/buyerAddress";
import { useMode } from "@/lib/mode-context";
import { useUser } from "@/lib/user-context";
import {
  useFetchBevisContactQuery,
  useFetchHerdQuery,
} from "@/redux/api/apiSlice";

interface SalesCertificateDialogProps {
  open: boolean;
  onClose: () => void;
  /** The seller's herd: every rabbit on one certificate stands in it. */
  herd: string;
  /** The rabbit the dialog was opened from, chosen from the start. */
  individualNumber: string;
  /** As SellRabbitDialog's: false for who may sell without an address in this rabbit's genebank. */
  addressRequired?: boolean;
}

type HerdRabbit = {
  number: string | null;
  name?: string | null;
  alive?: boolean;
};

/** As many as the API takes in one download (MAX_RABBITS in app/blueprints/blanketter.py). */
export const MAX_RABBITS = 30;

/**
 * The pre-filled sales certificate (#340): the seller picks the rabbits one buyer takes, and downloads a PDF with
 * them and the seller filled in. Printed before the sale; the buyer fills in the rest by hand.
 */
export function SalesCertificateDialog({
  open,
  onClose,
  herd: herdProp,
  individualNumber,
  addressRequired = true,
}: SalesCertificateDialogProps) {
  // The herd at opening, for the list and the download alike: a refreshed page that moved the rabbit meanwhile
  // must not send an earlier choice with the new herd, which the server would then accept.
  const [herd] = React.useState(herdProp);
  const { t } = useTranslation();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  // The PDF is production's: the test environment writes no audit row that lasts (as the blank forms).
  const demo = useMode() === "demo";
  const { data, isLoading, isError, refetch } = useFetchHerdQuery(
    { herd, mode: "prod" },
    // a sale or a death since the last opening goes through a server action, which leaves this cache as it was
    { skip: !open || demo, refetchOnMountOrArgChange: true },
  );
  // Living rabbits with a number: a kit on the litter list has none yet, and the certificate names each by it.
  const rabbits = React.useMemo(
    () =>
      ((data?.individuals ?? []) as HerdRabbit[])
        .filter(
          (r): r is HerdRabbit & { number: string } => !!r.alive && !!r.number,
        )
        .sort((a, b) =>
          a.number.localeCompare(b.number, "sv", { numeric: true }),
        ),
    [data],
  );
  // The seller's contact: their choice in Min profil, or else asked here for this certificate (Jonas 2026-12-07)
  const contactQuery = useFetchBevisContactQuery(herd, {
    skip: !open || demo,
    refetchOnMountOrArgChange: true,
  });
  // The account the page was opened for: a fetch that answers for another (a login changed in another tab, then
  // a retry or refetch) blocks printing until the page is reloaded.
  // As the herd: the account at opening, kept if a refresh changes the page's user while the dialog stays open
  const user = useUser(); // the dialog lives in the dashboard, under its UserProvider
  const [pageAccount] = React.useState(user.id);
  const contact = contactQuery.data;
  const otherAccount = !!contact && contact.saljare !== pageAccount;
  const contactLines = contact
    ? [
        contact.kontakt.phone,
        contact.kontakt.email,
        contact.kontakt.address,
      ].filter(Boolean)
    : [];
  // Asked only for the seller's own contact, and only when there is some: an organisation's is printed always, a
  // household's by the main member's choice
  const ask =
    contact?.kalla === "egen" &&
    contact.show === null &&
    contactLines.length > 0;
  // An answer belongs to the account it was given for: a refetch that shows another account asks again
  const [given, setGiven] = React.useState<{
    value: "ja" | "nej";
    saljare: number;
  } | null>(null);
  const answer =
    given && given.saljare === contact?.saljare ? given.value : null;
  // The caller mounts the dialog per opening, so each starts from the rabbit it was opened from.
  const [chosen, setChosen] = React.useState<string[]>([individualNumber]);

  const toggle = (number: string) => {
    setFailed(null); // the refusal was about the earlier choice
    setChosen((now) =>
      now.includes(number) ? now.filter((n) => n !== number) : [...now, number],
    );
  };
  // In the list's order, so the sheet lists them as the dialog does. A chosen rabbit that a reloaded list no
  // longer shows is still sent: the server then names it, rather than the sheet leaving it out unsaid.
  const listed = rabbits.map((r) => r.number);
  const missing = chosen.filter((n) => !listed.includes(n));
  const ordered = [...listed.filter((n) => chosen.includes(n)), ...missing];
  // ...and shown last, still chosen, so that it can be unticked
  const shown = [
    ...rabbits,
    ...missing.map((number) => ({
      number,
      name: t("individual.bevis.notListed"),
    })),
  ];
  const full = ordered.length >= MAX_RABBITS;
  // Printed ahead: what the seller knows of the buyer and the day is printed, the rest is a box to write in
  const [buyerKnown, setBuyerKnown] = React.useState<"ja" | "nej" | null>(null);
  const [buyer, setBuyer] = React.useState({
    namn: "",
    nr: "",
    street: "",
    postal_code: "",
    town: "",
  });
  const address = joinAddress(buyer); // one line on the paper
  // all three, or the postort alone for who may sell without an address (buyers abroad)
  const addressLacks = addressErrors(buyer, { strict: addressRequired });
  const [dayKnown, setDayKnown] = React.useState<"ja" | "nej" | null>(null);
  const [day, setDay] = React.useState("");
  // A Ja promises the sheet carries them (Jonas 2026-12-08): left empty, nothing is printed and the fields say why
  const buyerMissing =
    buyerKnown === "ja" &&
    (!buyer.namn.trim() || Object.keys(addressLacks).length > 0);
  const dayMissing = dayKnown === "ja" && !day;
  const [tries, setTries] = React.useState(0);
  const tried = tries > 0;
  const unanswered = !buyerKnown || !dayKnown || (ask && !answer);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const contactId = React.useId();
  // each click that finds something missing moves focus to the first place it is said (modern-web-guidance: forms)
  React.useEffect(() => {
    if (!tries) return;
    const target = contentRef.current?.querySelector<HTMLInputElement>(
      "[data-missing] input, .Mui-error input",
    );
    if (!target) return;
    target.focus({ preventScroll: true });
    // the question or field whole, its message too: on a phone the buttons below would cover a field scrolled to the edge
    (
      target.closest("[data-missing]") ??
      target.closest(".MuiFormControl-root") ??
      target
    ).scrollIntoView?.({ block: "center" });
  }, [tries]);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);

  // Fetched rather than linked: a refusal (a rabbit sold in another tab, a lapsed login) shows here as the
  // server's words, not as a broken PDF file.
  const download = async () => {
    if (unanswered || buyerMissing || dayMissing) {
      setTries((n) => n + 1);
      return;
    }
    setBusy(true);
    setFailed(null);
    try {
      // Posted, not in the address: the buyer's details must never sit in a URL or a log
      const res = await fetch("/api/v2/forsaljningsbevis.pdf", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          besattning: herd, // the herd the list came from: a rabbit moved since is refused (409)
          saljare: pageAccount, // the account the dialog showed: another login is refused (409)
          nummer: ordered,
          pa_plats: false, // printed ahead: the buyer's ticks, e-mail and phone stay for the buyer's own hand
          ...(ask && answer ? { kontakt: answer } : {}),
          ...(buyerKnown === "ja"
            ? { kopare: { namn: buyer.namn, nr: buyer.nr, adress: address } }
            : {}),
          ...(dayKnown === "ja" && day ? { datum: day } : {}),
        }),
      });
      if (!res.ok) {
        const problem = await res.json().catch(() => null);
        setFailed(problem?.detail || t("individual.bevis.downloadError"));
        return;
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      // as the server names it (filename* keeps å, ä and ö)
      const named = /filename\*=UTF-8''([^;]+)/i.exec(
        res.headers.get("Content-Disposition") ?? "",
      );
      a.download = named
        ? decodeURIComponent(named[1])
        : "forsaljningsbevis.pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000); // some browsers read the file after click() returns
    } catch {
      setFailed(t("individual.bevis.downloadError"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      fullScreen={fullScreen}
      aria-labelledby="sales-certificate-title"
    >
      <DialogContent ref={contentRef} sx={{ pt: 3 }}>
        <Box
          component="h2"
          id="sales-certificate-title"
          sx={{
            fontFamily: "var(--sb-display)",
            fontWeight: 400,
            fontSize: 27,
            lineHeight: 1.12,
            m: "0 0 8px",
          }}
        >
          {t("individual.bevis.title")}
        </Box>
        <Box
          component="p"
          sx={{ fontSize: 14.5, lineHeight: 1.5, color: "var(--sb-ink-2)" }}
        >
          {t("individual.bevis.intro")}
        </Box>
        <Alert severity="info" sx={{ mb: 2 }}>
          {t("individual.bevis.buyerInStamboken")}
        </Alert>
        {demo ? (
          <Box component="p" sx={{ fontSize: 14.5 }}>
            {t("individual.bevis.notInDemo")}
          </Box>
        ) : isError ? (
          <Alert
            severity="error"
            action={
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                onClick={() => refetch()}
              >
                {t("common.retry")}
              </button>
            }
          >
            {t("individual.bevis.loadError")}
          </Alert>
        ) : isLoading ? (
          <Box component="p">{t("common.loading")}</Box>
        ) : (
          <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
            <Box
              component="legend"
              sx={{ fontSize: 14.5, fontWeight: 600, mb: 0.5 }}
            >
              {t("individual.bevis.choose")}
            </Box>
            <Box sx={{ fontSize: 13, color: "var(--sb-ink-3)", mb: 1 }}>
              {t("individual.bevis.perSheet", { max: MAX_RABBITS })}
            </Box>
            {shown.map((r) => (
              <FormControlLabel
                key={r.number}
                sx={{ display: "flex", ml: 0 }}
                control={
                  <Checkbox
                    checked={chosen.includes(r.number)}
                    disabled={full && !chosen.includes(r.number)}
                    onChange={() => toggle(r.number)}
                  />
                }
                label={r.name ? `${r.number} ${r.name}` : r.number}
              />
            ))}
          </fieldset>
        )}
        {!demo &&
          contact &&
          (contact.kalla !== "egen" || contactLines.length > 0) && (
            <Box sx={{ mt: 2.5 }} data-testid="bevis-contact">
              {ask ? (
                <fieldset
                  style={{ border: 0, margin: 0, padding: 0 }}
                  data-missing={tried && !answer ? "" : undefined}
                >
                  <Box
                    component="legend"
                    id={`${contactId}-q`}
                    sx={{ fontSize: 14.5, fontWeight: 600, mb: 0.5 }}
                  >
                    {t("individual.bevis.contactQuestion")}
                  </Box>
                  <Box
                    sx={{ fontSize: 13, color: "var(--sb-ink-3)" }}
                    data-tyck-till="dolj"
                  >
                    {contactLines.join(", ")}
                  </Box>
                  <RadioGroup
                    row
                    aria-labelledby={`${contactId}-q`}
                    aria-required
                    aria-describedby={
                      tried && !answer ? `${contactId}-missing` : undefined
                    }
                    value={answer ?? ""}
                    onChange={(e) =>
                      contact &&
                      setGiven({
                        value: e.target.value as "ja" | "nej",
                        saljare: contact.saljare,
                      })
                    }
                  >
                    <FormControlLabel
                      value="ja"
                      control={<Radio />}
                      label={t("individual.bevis.contactYes")}
                    />
                    <FormControlLabel
                      value="nej"
                      control={<Radio />}
                      label={t("individual.bevis.contactNo")}
                    />
                  </RadioGroup>
                  {tried && !answer && (
                    <FormHelperText error id={`${contactId}-missing`}>
                      {t("individual.bevis.answerMissing")}
                    </FormHelperText>
                  )}
                  <Box sx={{ fontSize: 13, color: "var(--sb-ink-3)" }}>
                    {t("individual.bevis.contactEveryTime")}{" "}
                    <NextLink href="/stamboken/profil">
                      {t("individual.bevis.profile")}
                    </NextLink>
                    .
                  </Box>
                </fieldset>
              ) : contact.kalla === "egen" ? (
                <Box sx={{ fontSize: 13.5, color: "var(--sb-ink-2)" }}>
                  {t(
                    contact.show
                      ? "individual.bevis.contactOn"
                      : "individual.bevis.contactOff",
                  )}{" "}
                  <NextLink href="/stamboken/profil">
                    {t("individual.bevis.changeInProfile")}
                  </NextLink>
                </Box>
              ) : (
                <Box sx={{ fontSize: 13.5, color: "var(--sb-ink-2)" }}>
                  {t(
                    contact.kalla === "organisation"
                      ? "individual.bevis.contactOrganisation"
                      : contact.show
                        ? "individual.bevis.contactHouseholdOn"
                        : "individual.bevis.contactHouseholdOff",
                  )}
                </Box>
              )}
            </Box>
          )}
        {!demo && otherAccount && (
          <Alert
            severity="error"
            sx={{ mt: 2 }}
            data-testid="bevis-other-account"
          >
            {t("individual.bevis.otherAccount")}
          </Alert>
        )}
        {!demo && contactQuery.isError && (
          <Alert
            severity="error"
            sx={{ mt: 2 }}
            action={
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                onClick={() => contactQuery.refetch()}
              >
                {t("common.retry")}
              </button>
            }
          >
            {t("individual.bevis.contactLoadError")}
          </Alert>
        )}
        {!demo && (
          <Box
            sx={{ mt: 2.5, display: "flex", flexDirection: "column", gap: 2 }}
          >
            <YesNo
              question={t("individual.bevis.buyerKnownQuestion")}
              value={buyerKnown}
              onChange={setBuyerKnown}
              missing={tried && !buyerKnown}
            />
            {buyerKnown === "ja" && (
              <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
                <TextField
                  label={t("individual.bevis.buyerName")}
                  value={buyer.namn}
                  onChange={(e) => setBuyer({ ...buyer, namn: e.target.value })}
                  error={tried && !buyer.namn.trim()}
                  helperText={
                    tried && !buyer.namn.trim()
                      ? t("individual.bevis.buyerMissing")
                      : undefined
                  }
                  slotProps={{ htmlInput: { maxLength: 200 } }}
                />
                <BuyerAddressFields
                  value={buyer}
                  onChange={(changes) =>
                    setBuyer((b) => ({ ...b, ...changes }))
                  }
                  strict={addressRequired}
                  errors={tried ? addressLacks : undefined}
                />
                <TextField
                  label={t("individual.bevis.buyerNr")}
                  value={buyer.nr}
                  onChange={(e) => setBuyer({ ...buyer, nr: e.target.value })}
                  slotProps={{ htmlInput: { maxLength: 20 } }}
                />
              </Box>
            )}
            <YesNo
              question={t("individual.bevis.dayKnownQuestion")}
              value={dayKnown}
              onChange={setDayKnown}
              missing={tried && !dayKnown}
            />
            {dayKnown === "ja" && (
              <TextField
                type="date"
                label={t("individual.bevis.day")}
                value={day}
                onChange={(e) => setDay(e.target.value)}
                error={tried && dayMissing}
                helperText={
                  tried && dayMissing
                    ? t("individual.bevis.dayMissing")
                    : undefined
                }
                slotProps={{ inputLabel: { shrink: true } }}
              />
            )}
            <Box sx={{ fontSize: 13, color: "var(--sb-ink-3)" }}>
              {t("individual.bevis.unknownHint")}
            </Box>
          </Box>
        )}
        {failed && (
          <Alert severity="error" sx={{ mt: 2 }} data-testid="bevis-error">
            {failed}
          </Alert>
        )}
      </DialogContent>
      <DialogActions
        sx={{
          px: 3,
          pb: 2.5,
          flexDirection: { xs: "column-reverse", sm: "row" },
          alignItems: "stretch",
          gap: 1.25,
          "& > :not(style) ~ :not(style)": { ml: 0 },
        }}
      >
        <button
          type="button"
          className="sb-btn sb-btn-secondary"
          style={{ justifyContent: "center" }}
          onClick={onClose}
        >
          {t("common.close")}
        </button>
        {!demo && (
          <button
            type="button"
            className="sb-btn"
            style={{ justifyContent: "center" }}
            onClick={download}
            disabled={
              !ordered.length ||
              busy ||
              !contact || // the account the dialog shows: the server prints for no other
              otherAccount ||
              contactQuery.isFetching // a choice changed in Min profil since the last opening
            }
          >
            {busy ? t("common.loading") : t("individual.bevis.download")}
          </button>
        )}
      </DialogActions>
    </Dialog>
  );
}

/** A question answered Ja or Nej, as the print dialog asks them. */
function YesNo({
  question,
  value,
  onChange,
  missing,
}: {
  question: string;
  value: "ja" | "nej" | null;
  onChange: (value: "ja" | "nej") => void;
  missing: boolean; // pressed print without an answer here
}) {
  const { t } = useTranslation();
  const id = React.useId();
  return (
    <fieldset
      style={{ border: 0, margin: 0, padding: 0 }}
      data-missing={missing ? "" : undefined}
    >
      <Box
        component="legend"
        id={`${id}-q`}
        sx={{ fontSize: 14.5, fontWeight: 600 }}
      >
        {question}
      </Box>
      <RadioGroup
        row
        aria-labelledby={`${id}-q`}
        aria-required
        aria-describedby={missing ? `${id}-missing` : undefined}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value as "ja" | "nej")}
      >
        <FormControlLabel
          value="ja"
          control={<Radio />}
          label={t("individual.bevis.contactYes")}
        />
        <FormControlLabel
          value="nej"
          control={<Radio />}
          label={t("individual.bevis.contactNo")}
        />
      </RadioGroup>
      {missing && (
        <FormHelperText error id={`${id}-missing`}>
          {t("individual.bevis.answerMissing")}
        </FormHelperText>
      )}
    </fieldset>
  );
}
