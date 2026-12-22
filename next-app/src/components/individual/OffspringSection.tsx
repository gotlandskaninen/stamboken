"use client";

import React from "react";
import NextLink from "next/link";
import { Box, Button, Card, CardContent, Typography } from "@mui/material";
import {
  ExpandMore as ExpandMoreIcon,
  ExpandLess as ExpandLessIcon,
} from "@mui/icons-material";
import { useTranslation } from "react-i18next";

export interface Offspring {
  number: string;
  name: string | null;
  sex: string | null;
  birth_date: string | null;
  litter_id: number;
  other_parent: { number: string; name: string | null } | null;
  status: keyof typeof STATUS;
  herd: string;
}

export interface OffspringData {
  individual_id: number;
  litter_count: number;
  /** The sum for the born_litter_count litters with a size the user may read; null: none has */
  born_count: number | null;
  born_litter_count: number;
  offspring_count: number;
  active_count: number;
  inactive_count: number;
  dead_count: number;
  outside_count: number;
  offspring: Offspring[];
}

// status → symbol and badge tone; the text beside the symbol carries the meaning
const STATUS = {
  active: ["●", "sb-badge sb-badge-mossa"],
  inactive: ["○", "sb-badge"],
  död: ["†", "sb-badge"],
  slaktad: ["†", "sb-badge"],
  avlivad: ["†", "sb-badge"],
  försvunnen: ["?", "sb-badge sb-badge-lera"],
  outside_genebank: ["→", "sb-badge sb-badge-himmel"],
} as const;

/** Litters and offspring of the rabbit (#53): the numbers first, the list on request. null: not read. */
export function OffspringSection({ data }: { data: OffspringData | null }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = React.useState(false);
  const litters = new Map<number, Offspring[]>();
  for (const o of data?.offspring ?? []) {
    litters.set(o.litter_id, [...(litters.get(o.litter_id) ?? []), o]);
  }

  const born =
    data !== null &&
    data.born_count !== null &&
    t(
      data.born_litter_count < data.litter_count
        ? "individual.offspring.bornPartly"
        : "individual.offspring.born",
      {
        count: data.litter_count,
        born: data.born_count,
        known: data.born_litter_count,
        litters: data.litter_count,
      },
    );

  return (
    <Card>
      <CardContent sx={{ "&:last-child": { pb: 2 } }}>
        <Typography variant="h6" gutterBottom>
          {t("individual.offspring.title")}
        </Typography>
        {data === null ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {t("individual.offspring.loadError")}
          </Typography>
        ) : (
          <Typography variant="body2">
            {t("individual.offspring.counts", {
              litters: data.litter_count,
              offspring: data.offspring_count,
            })}
          </Typography>
        )}
        {/* No list to open yet: the born kits would otherwise not show at all */}
        {data?.offspring_count === 0 && data.litter_count > 0 && born && (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {born}
          </Typography>
        )}
        {data !== null && data.offspring_count > 0 && (
          <>
            <Button
              onClick={() => setExpanded(!expanded)}
              aria-expanded={expanded}
              endIcon={expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
              sx={{ mt: 1, minHeight: 44 }}
            >
              {t(
                expanded
                  ? "individual.offspring.hide"
                  : "individual.offspring.show",
              )}
            </Button>
            {expanded && (
              <Box sx={{ mt: 1 }}>
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  {born && `${born} · `}
                  {t("individual.offspring.summary", {
                    active: data.active_count,
                    inactive: data.inactive_count,
                    dead: data.dead_count,
                    outside: data.outside_count,
                  })}
                </Typography>
                {[...litters].map(([id, kits]) => {
                  const { birth_date: date, other_parent: parent } = kits[0];
                  return (
                    <Box key={id} sx={{ mt: 2 }}>
                      <Typography
                        variant="subtitle2"
                        component="h3"
                        sx={{ overflowWrap: "anywhere" }}
                      >
                        {date
                          ? t("individual.offspring.litter", { date })
                          : t("individual.offspring.litterUndated")}
                        {parent &&
                          ` · ${t("individual.offspring.with", {
                            parent: [parent.name, parent.number]
                              .filter(Boolean)
                              .join(" "),
                          })}`}
                      </Typography>
                      <Box
                        component="ul"
                        sx={{ listStyle: "none", p: 0, m: 0 }}
                      >
                        {kits.map((o) => (
                          <Box
                            component="li"
                            key={o.number}
                            sx={{ borderTop: 1, borderColor: "divider" }}
                          >
                            <Box
                              component={NextLink}
                              href={`/stamboken/individ/${encodeURIComponent(o.number)}`}
                              sx={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 1,
                                minHeight: 44,
                                py: 0.5,
                                color: "inherit",
                                textDecoration: "none",
                              }}
                            >
                              <Box
                                sx={{ minWidth: 0, overflowWrap: "anywhere" }}
                              >
                                <Typography variant="body2">
                                  {o.name?.trim() ||
                                    t("individual.offspring.unnamed")}
                                </Typography>
                                <span className="sb-meta">
                                  {[
                                    o.number,
                                    (o.sex === "female" || o.sex === "male") &&
                                      t(`individual.edit.${o.sex}`),
                                    t("individual.offspring.herd", {
                                      herd: o.herd,
                                    }),
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </span>
                              </Box>
                              <span
                                className={STATUS[o.status][1]}
                                style={{ flexShrink: 0 }}
                              >
                                <span aria-hidden="true">
                                  {STATUS[o.status][0]}
                                </span>{" "}
                                {t(`individual.offspring.status.${o.status}`)}
                              </span>
                            </Box>
                          </Box>
                        ))}
                      </Box>
                    </Box>
                  );
                })}
                {data.litter_count > litters.size && (
                  <Typography
                    variant="body2"
                    sx={{ mt: 2, color: "text.secondary" }}
                  >
                    {t("individual.offspring.littersNotListed", {
                      litters: data.litter_count - litters.size,
                    })}
                  </Typography>
                )}
              </Box>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
