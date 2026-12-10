import { Box, Typography } from "@mui/material";
import Link from "next/link";

// The one place for the fee and the numbers: the steps, the footer and the
// confirmation after an application all read them from here.
const FEE = "200\u00a0kr";

export const PAYMENT = [
  { label: "Plusgiro", value: "35 03 44-8" },
  { label: "Swish", value: "123 095 70 50" },
];

const nbsp = (s: string) => s.replaceAll(" ", "\u00a0");

export const MEMBERSHIP_PAYMENT = `Medlemsavgiften är ${FEE} och betalas till ${PAYMENT.map((row) => nbsp(`${row.label} ${row.value}`)).join(" eller ")}. Ange namn och adress.`;

const STEPS = [
  {
    title: "Fyll i ansökan",
    text: "Vi behöver din adress för att Koharen ska hitta fram.",
  },
  {
    title: "Betala medlemsavgiften",
    text: `${FEE} om året. Medlemskapet gäller hela familjen.`,
    payment: true,
  },
  {
    title: "Vi hör av oss",
    text: "Föreningen kontaktar dig när ansökan har behandlats. Sedan kommer Koharen tre gånger om året.",
  },
];

export function MembershipSteps() {
  return (
    <Box
      component="aside"
      className="membership-steps"
      aria-labelledby="membership-steps-title"
      sx={{
        p: 7,
        bgcolor: "paper.2",
        border: 1,
        borderColor: "line.strong",
        borderRadius: "8px",
      }}
    >
      <Typography
        id="membership-steps-title"
        variant="h4"
        component="h2"
        sx={{ m: 0, fontWeight: 400 }}
      >
        Så blir du medlem
      </Typography>
      {/* role: Safari drops list semantics when list-style is none. */}
      <Box
        component="ol"
        role="list"
        sx={{ m: 0, mt: 6, p: 0, listStyle: "none" }}
      >
        {STEPS.map((step, i) => {
          const last = i === STEPS.length - 1;
          return (
            <Box
              component="li"
              key={step.title}
              sx={{ position: "relative", pl: 11, pb: last ? 0 : 6 }}
            >
              <Typography
                variant="mono"
                aria-hidden="true"
                sx={{
                  position: "absolute",
                  left: 0,
                  top: 0,
                  width: 28,
                  height: 28,
                  display: "grid",
                  placeItems: "center",
                  border: "1px solid var(--sb-skog)",
                  borderRadius: "50%",
                  bgcolor: "paper.main",
                  fontSize: "13px",
                  color: "var(--sb-skog-deep)",
                }}
              >
                {i + 1}
              </Typography>
              {!last && (
                <Box
                  aria-hidden="true"
                  sx={{
                    position: "absolute",
                    left: 14,
                    top: 32,
                    bottom: 4,
                    width: "1px",
                    bgcolor: "line.strong",
                  }}
                />
              )}
              <Typography sx={{ fontWeight: 600, lineHeight: "28px" }}>
                {step.title}
              </Typography>
              <Typography
                sx={{
                  mt: 1,
                  color: "ink.2",
                  fontSize: "15px",
                  lineHeight: 1.55,
                }}
              >
                {step.text}
              </Typography>
              {"payment" in step && (
                <>
                  <Box component="dl" sx={{ m: 0, mt: 2, fontSize: "15px" }}>
                    {PAYMENT.map((row) => (
                      // A row wraps the number below its label when the
                      // line is too narrow, but never splits the number:
                      // a number on two lines reads as two numbers.
                      <Box
                        key={row.label}
                        sx={{
                          display: "flex",
                          flexWrap: "wrap",
                          columnGap: 3.5,
                        }}
                      >
                        <Box
                          component="dt"
                          sx={{ minWidth: "4em", color: "ink.2" }}
                        >
                          {row.label}
                        </Box>
                        <Typography
                          component="dd"
                          variant="mono"
                          sx={{
                            m: 0,
                            fontSize: "15px",
                            color: "ink.main",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {row.value}
                        </Typography>
                      </Box>
                    ))}
                  </Box>
                  <Typography
                    sx={{
                      mt: 2,
                      color: "ink.2",
                      fontSize: "15px",
                      lineHeight: 1.55,
                    }}
                  >
                    Skriv ditt namn och din adress på betalningen.
                  </Typography>
                </>
              )}
            </Box>
          );
        })}
      </Box>
      <Typography
        sx={{ mt: 6, color: "ink.2", fontSize: "15px", lineHeight: 1.55 }}
      >
        (Det går också att bli medlem på papper. Kontakta{" "}
        <Link href="/kontakt" style={{ color: "inherit" }}>
          genbanksansvarig
        </Link>
        .)
      </Typography>
    </Box>
  );
}
