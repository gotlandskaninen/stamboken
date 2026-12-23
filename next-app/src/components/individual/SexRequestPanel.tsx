"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import type { Individual } from "@/redux/api/apiSlice";
import { useMode } from "@/lib/mode-context";
import { decideSexChange } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions";

type Request = NonNullable<Individual["sex_request"]>;

/** The genebank manager's decision on an open request to change a certified rabbit's sex (#368). */
export function SexRequestPanel({
  number,
  request,
}: {
  number: string;
  request: Request;
}) {
  const { t } = useTranslation();
  const [pending, startTransition] = useTransition();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mode = useMode();

  const sexText = (s: string | null) =>
    s === "male" || s === "female" ? t(`individual.sexRequest.${s}`) : "?";

  const decide = (approve: boolean) =>
    startTransition(async () => {
      setError(null);
      const r = await decideSexChange(
        number,
        request.item_id,
        approve,
        approve ? undefined : reason.trim(),
        mode,
      );
      if (!r.success)
        setError(
          r.error === "unexpected_error"
            ? t("individual.sexRequest.error")
            : r.error,
        );
    });

  return (
    <section
      className="sb-card"
      style={{ padding: "var(--sb-s-4)", marginBottom: "var(--sb-s-4)" }}
    >
      <p style={{ margin: "0 0 var(--sb-s-3)" }}>
        {t(
          request.sender
            ? "individual.sexRequest.asks"
            : "individual.sexRequest.asksOwner",
          {
            sender: request.sender,
            before: sexText(request.before),
            after: sexText(request.after),
            item: request.item_id,
            date: new Date(request.received_at).toLocaleDateString("sv-SE", {
              timeZone: "Europe/Stockholm",
            }),
          },
        )}
      </p>
      <p style={{ margin: "0 0 var(--sb-s-3)" }}>
        <Link
          href={`/stamboken/inkorg/${request.item_id}`}
          className="sb-link"
          prefetch={false}
        >
          {t("individual.sexRequest.openCase")}
        </Link>
      </p>
      {rejecting && (
        <div style={{ marginBottom: "var(--sb-s-3)" }}>
          <label htmlFor="sex-reject-reason">
            {t("individual.sexRequest.reason")}
          </label>
          <textarea
            id="sex-reject-reason"
            className="sb-input"
            style={{ width: "100%", minHeight: 80 }}
            maxLength={1000}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      )}
      {error && (
        <p role="alert" style={{ color: "var(--sb-danger)" }}>
          {error}
        </p>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
        {rejecting ? (
          <>
            <button
              type="button"
              className="sb-btn"
              style={{ minHeight: 44 }}
              disabled={pending || !reason.trim()}
              onClick={() => decide(false)}
            >
              {t("individual.sexRequest.sendReject")}
            </button>
            <button
              type="button"
              className="sb-btn sb-btn-secondary"
              style={{ minHeight: 44 }}
              disabled={pending}
              onClick={() => setRejecting(false)}
            >
              {t("common.cancel")}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="sb-btn"
              style={{ minHeight: 44 }}
              disabled={pending}
              onClick={() => decide(true)}
            >
              {t("individual.sexRequest.approve")}
            </button>
            <button
              type="button"
              className="sb-btn sb-btn-secondary"
              style={{ minHeight: 44 }}
              disabled={pending}
              onClick={() => setRejecting(true)}
            >
              {t("individual.sexRequest.reject")}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
