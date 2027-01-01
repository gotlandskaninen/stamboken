import { Box } from "@mui/material";
import type { ComponentProps } from "react";
import {
  anchorPages,
  type ManualLink,
  type QuestionGroup,
} from "@/lib/manualQuestions";
import type { ManualSection } from "@/lib/manualSections";
import { ManualLinks } from "./ManualLinks";
import { ManualSearch } from "./ManualSearch.client";
import { ManualStart } from "./ManualStart.client";
import styles from "./ManualStart.module.css";

/** The first page of the manual, the handbook or the matrikel guide: the search over the questions, and last the rest. */
export function StartLists({
  path,
  sections,
  start: { groups, rest },
  restTitle,
  ...search
}: {
  /** The first page's address. */
  path: string;
  sections: ManualSection[];
  start: { groups: QuestionGroup[]; rest: ManualLink[] };
  restTitle: string;
} & Omit<ComponentProps<typeof ManualSearch>, "source" | "children">) {
  return (
    <ManualSearch source={`${path}/sokindex`} {...search}>
      <ManualStart groups={groups} pages={anchorPages(sections, path)} />
      <Box
        component="section"
        sx={{
          mt: { xs: 9, md: 12 },
          "& h2": {
            m: 0,
            mb: 2,
            fontFamily: "var(--sb-display)",
            fontSize: "21px",
            fontWeight: 600,
          },
        }}
      >
        <h2>{restTitle}</h2>
        <ManualLinks links={rest} className={styles.columns} />
      </Box>
    </ManualSearch>
  );
}
