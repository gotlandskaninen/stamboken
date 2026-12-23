"use client";

import React from "react";
import NextLink from "next/link";
import { Alert, useMediaQuery } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { Individual, PedigreeNode } from "@/redux/api/apiSlice";
import { PedigreeTree } from "@/components/individual/PedigreeTree";
import { Row } from "./RabbitFacts";
import styles from "./rabbit.module.css";

/** Is there anything beyond the parents to draw a tree of? */
const hasGrandparents = (pedigree: PedigreeNode | null) =>
  [pedigree?.mother, pedigree?.father].some(
    (parent) => parent?.mother?.number || parent?.father?.number,
  );

/**
 * The rabbit's family (#676). The tree is drawn when a grandparent is known, not fourteen boxes of "Okänd". A phone
 * shows the parents first and the whole tree on request.
 */
export function PedigreeSection({
  individual,
  pedigree,
  geneticsSlot,
}: {
  individual: Individual;
  pedigree: PedigreeNode | null;
  geneticsSlot?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [whole, setWhole] = React.useState(false);
  // Read when the tree is opened: before that a phone hides it (rabbit.module.css), so no width is guessed
  const phone = useMediaQuery("(max-width: 599px)");
  const tree = hasGrandparents(pedigree);
  const parents = (["mother", "father"] as const).map((role) => ({
    role,
    parent: pedigree?.[role] ?? individual[role],
  }));
  const known = parents.some(({ parent }) => parent?.number);
  const { litter_size: size, litter_size6w: alive } = individual;

  return (
    <section>
      <h2 className={styles.h2}>
        {t(tree ? "pedigree.title" : "individual.view.parents")}
      </h2>
      {!pedigree && (
        <Alert severity="warning" sx={{ mb: 1 }}>
          {t("pedigree.loadError")}
        </Alert>
      )}
      {(!tree || !whole) && (
        <div className={tree ? styles.phone : undefined}>
          {known ? (
            <dl className={styles.rows}>
              {parents.map(({ role, parent }) => (
                <Row key={role} label={t(`individual.view.${role}`)}>
                  {parent?.number ? (
                    <>
                      <NextLink
                        className="sb-link sb-link-tap"
                        href={`/stamboken/individ/${encodeURIComponent(parent.number)}`}
                      >
                        {parent.name || t("individual.unnamed")}
                      </NextLink>{" "}
                      <span className="sb-meta">{parent.number}</span>
                    </>
                  ) : (
                    <span className={styles.muted}>
                      {t("individual.view.unknownParent")}
                    </span>
                  )}
                </Row>
              ))}
            </dl>
          ) : (
            <p className={styles.muted}>{t("individual.view.noParents")}</p>
          )}
        </div>
      )}
      {tree && pedigree && (
        <>
          <div className={`${styles.tree} ${whole ? styles.treeOpen : ""}`}>
            <PedigreeTree tree={pedigree} layout={phone ? "stacked" : "grid"} />
          </div>
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.button} ${styles.phone}`}
            aria-expanded={whole}
            onClick={() => setWhole(!whole)}
          >
            {t(
              whole
                ? "individual.view.onlyParents"
                : "individual.view.wholeTree",
            )}
          </button>
        </>
      )}
      {size != null && (
        <p>
          {t(
            alive != null
              ? "individual.view.litter6w"
              : "individual.view.litter",
            { count: size, alive },
          )}
        </p>
      )}
      {size == null && alive != null && (
        <p>{t("individual.view.only6w", { count: alive })}</p>
      )}
      {/* Without parents the inbreeding is 0,0 %, which reads as good news */}
      {known && geneticsSlot && (
        // A streamed slot is an unresolved lazy node, which the static-children key check cannot mark validated
        <React.Fragment key="genetics">{geneticsSlot}</React.Fragment>
      )}
    </section>
  );
}
