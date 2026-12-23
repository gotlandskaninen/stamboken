"use client";

import React from "react";
import { Typography, Box, Button, Collapse } from "@mui/material";
import { ExpandMore as ExpandMoreIcon } from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import type { Individual } from "@/redux/api/apiSlice";
import { bodyfatLabels } from "@/lib/bodyfatLabels";

const newestFirst = <T extends { date: string }>(
  values: T[] | null | undefined,
): T[] =>
  [...(values ?? [])].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );

export const latest = <T extends { date: string }>(
  values: T[] | null | undefined,
): T | undefined => newestFirst(values)[0];

/** The earlier weights and body condition scores, on request; the latest of each is a row in RabbitFacts. */
export function HealthSection({ individual }: { individual: Individual }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = React.useState(false);
  const weights = newestFirst(individual.weights);
  const bodyfats = newestFirst(individual.bodyfat);
  if (weights.length < 2 && bodyfats.length < 2) return null;

  return (
    <>
      <Collapse in={expanded}>
        <Box
          sx={{
            mt: 2,
          }}
        >
          {weights.length > 1 && (
            <>
              <Typography variant="subtitle2" gutterBottom>
                Alla vikter
              </Typography>
              <Box component="ul" sx={{ listStyle: "none", p: 0, m: 0, mb: 2 }}>
                {weights.map((w, i) => (
                  <Box
                    component="li"
                    key={i}
                    sx={{
                      display: "flex",
                      justifyContent: "space-between",
                      py: 0.25,
                    }}
                  >
                    <Typography
                      variant="body2"
                      sx={{
                        color: "text.secondary",
                      }}
                    >
                      {w.date}
                    </Typography>
                    <Typography variant="body2">{`${w.weight} kg`}</Typography>
                  </Box>
                ))}
              </Box>
            </>
          )}
          {bodyfats.length > 1 && (
            <>
              <Typography variant="subtitle2" gutterBottom>
                Alla hullbedömningar
              </Typography>
              <Box component="ul" sx={{ listStyle: "none", p: 0, m: 0 }}>
                {bodyfats.map((bf, i) => (
                  <Box
                    component="li"
                    key={i}
                    sx={{
                      display: "flex",
                      justifyContent: "space-between",
                      py: 0.25,
                    }}
                  >
                    <Typography
                      variant="body2"
                      sx={{
                        color: "text.secondary",
                      }}
                    >
                      {bf.date}
                    </Typography>
                    <Typography variant="body2">
                      {bodyfatLabels[bf.bodyfat] || bf.bodyfat}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </>
          )}
        </Box>
      </Collapse>
      <Button
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        endIcon={
          <ExpandMoreIcon
            sx={{
              transform: expanded ? "rotate(180deg)" : "none",
              transition: "transform 0.2s",
            }}
          />
        }
        sx={{ mt: 1, minHeight: 44 }}
      >
        {t(
          expanded
            ? "individual.view.fewerMeasurements"
            : "individual.view.allMeasurements",
        )}
      </Button>
    </>
  );
}
