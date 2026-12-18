"use client";

import React from "react";
import {
  Autocomplete,
  Box,
  FormControlLabel,
  Radio,
  RadioGroup,
  TextField,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { findBuyerMember, type MemberHit } from "./buyerMemberActions";

/** The member chosen as buyer; `herd` is their active herd in the rabbit's genebank, which a sale to them must not skip. */
export interface BuyerMember {
  member_id: number;
  name: string;
  herd: string | null;
}

/** How the picker knows who may search: a reader of the matrikel (admin, matrikeladmin, genbanksansvarig) searches freely. */
export interface MemberLookupAccess {
  genebankId: number;
  reader: boolean;
}

/** Search delay, so that the lookup waits for a pause in the typing. */
export const MEMBER_SEARCH_DELAY_MS = 300;

const toMember = (hit: MemberHit, genebankId: number): BuyerMember => ({
  member_id: hit.member_id,
  name: hit.name,
  herd: hit.herds.find((h) => h.genebank_id === genebankId)?.herd ?? null,
});

/**
 * The buyer who is a member without a herd in the genebank (#507). A reader of the matrikel searches by name or
 * member number; anyone else gives member number and surname and picks among the hits, which show first name and initial.
 */
export function BuyerMemberPicker({
  value,
  onChange,
  access,
  size,
  onChooseHerd,
}: {
  value: BuyerMember | null;
  onChange: (member: BuyerMember | null) => void;
  access: MemberLookupAccess;
  size?: "small" | "medium";
  /** The member has a herd in the genebank: a button picks it as the buyer's herd instead. */
  onChooseHerd?: (herd: string) => void;
}) {
  const { t } = useTranslation();
  const { genebankId, reader } = access;
  const [hits, setHits] = React.useState<MemberHit[]>([]);
  const [text, setText] = React.useState("");
  const [number, setNumber] = React.useState("");
  const [surname, setSurname] = React.useState("");
  const [message, setMessage] = React.useState<string | null>(null);

  const run = React.useCallback(
    async (query: Parameters<typeof findBuyerMember>[0]) => {
      const res = await findBuyerMember(query);
      if (res.ok) {
        setHits(res.items);
        setMessage(null);
      } else {
        setHits([]);
        setMessage(
          res.status === 404
            ? t("individual.sell.memberNone")
            : res.detail || t("individual.sell.memberError"),
        );
      }
      return res;
    },
    [t],
  );

  // A reader's search runs when the typing pauses.
  React.useEffect(() => {
    if (!reader || text.trim().length < 2) return;
    let current = true;
    const timer = setTimeout(() => {
      if (current) void run({ genebank: genebankId, search: text.trim() });
    }, MEMBER_SEARCH_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [reader, text, genebankId, run]);

  const find = async () => {
    const res = await run({
      genebank: genebankId,
      nummer: number.trim(),
      efternamn: surname.trim(),
    });
    // a single hit is the member; several (a household with one surname) are for the user to choose
    if (res.ok && res.items.length === 1)
      onChange(toMember(res.items[0], genebankId));
    else onChange(null);
  };

  return (
    <Box
      sx={{ display: "flex", flexDirection: "column", gap: 2 }}
      data-testid="sell-buyer-member"
    >
      {reader ? (
        <Autocomplete
          options={hits}
          filterOptions={(x) => x}
          value={null}
          inputValue={text}
          onInputChange={(_, v, reason) => {
            if (reason === "input") setText(v);
          }}
          onChange={(_, hit) => {
            if (hit) {
              onChange(toMember(hit, genebankId));
              setText("");
              setHits([]);
            }
          }}
          getOptionLabel={(h) =>
            h.member_number != null ? `${h.name} (${h.member_number})` : h.name
          }
          isOptionEqualToValue={(a, b) => a.member_id === b.member_id}
          noOptionsText={message ?? t("individual.sell.memberNone")}
          renderInput={(params) => (
            <TextField
              {...params}
              label={t("individual.sell.memberSearch")}
              size={size}
            />
          )}
        />
      ) : (
        <>
          <TextField
            label={t("individual.sell.memberNumber")}
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            size={size}
            fullWidth
            slotProps={{ htmlInput: { inputMode: "numeric" } }}
          />
          <TextField
            label={t("individual.sell.memberSurname")}
            value={surname}
            onChange={(e) => setSurname(e.target.value)}
            size={size}
            fullWidth
          />
          <div>
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              disabled={!number.trim() || !surname.trim()}
              onClick={() => void find()}
            >
              {t("individual.sell.memberFind")}
            </button>
          </div>
          {message && <Box role="alert">{message}</Box>}
          {hits.length > 1 && (
            <RadioGroup
              aria-label={t("individual.sell.memberPick")}
              value={value?.member_id ?? ""}
              onChange={(e) => {
                const hit = hits.find(
                  (h) => String(h.member_id) === e.target.value,
                );
                onChange(hit ? toMember(hit, genebankId) : null);
              }}
            >
              {hits.map((h) => (
                <FormControlLabel
                  key={h.member_id}
                  value={String(h.member_id)}
                  control={<Radio />}
                  label={h.name}
                />
              ))}
            </RadioGroup>
          )}
        </>
      )}
      {value && (
        <Box role="status" sx={{ fontSize: 14 }}>
          <div>
            {t("individual.sell.memberChosen")}:{" "}
            <strong data-tyck-till="dolj">{value.name}</strong>
          </div>
          {value.herd ? (
            <div>
              {t("individual.sell.memberHasHerd", { herd: value.herd })}{" "}
              {onChooseHerd && (
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary sb-btn-sm"
                  onClick={() => onChooseHerd(value.herd!)}
                >
                  {t("individual.sell.memberChooseHerd", { herd: value.herd })}
                </button>
              )}
            </div>
          ) : (
            <div>{t("individual.sell.memberNoHerd")}</div>
          )}
        </Box>
      )}
    </Box>
  );
}
