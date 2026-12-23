"use client";

import React from "react";
import NextLink from "next/link";
import { ListItemText, Menu, MenuItem } from "@mui/material";
import { ExpandMore as ExpandMoreIcon } from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import styles from "./rabbit.module.css";

/** A choice under Mer: a link, or something the page does. */
export type RabbitAction = { label: string } & (
  | { href: string }
  | { onClick: () => void }
);

/** The choices that have no button of their own. `of`: whose they are, where a page has several. */
export function MoreActions({
  actions,
  of,
}: {
  actions: RabbitAction[];
  of?: string;
}) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const button = `sb-btn sb-btn-secondary ${styles.button}`;
  if (!actions.length) return null;
  // One choice needs no menu to look in
  if (actions.length === 1) {
    const [only] = actions;
    return "href" in only ? (
      <NextLink className={button} href={only.href}>
        {only.label}
      </NextLink>
    ) : (
      <button type="button" className={button} onClick={only.onClick}>
        {only.label}
      </button>
    );
  }
  const close = () => setAnchor(null);
  return (
    <>
      <button
        type="button"
        className={button}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        aria-label={of && `${t("individual.edit.moreActions")}, ${of}`}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        {t("individual.edit.moreActions")}
        <ExpandMoreIcon fontSize="small" aria-hidden />
      </button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={close}>
        {actions.map((action) => {
          const text = <ListItemText>{action.label}</ListItemText>;
          return "href" in action ? (
            <MenuItem
              key={action.label}
              component={NextLink}
              href={action.href}
              onClick={close}
              sx={{ minHeight: 48 }}
            >
              {text}
            </MenuItem>
          ) : (
            <MenuItem
              key={action.label}
              onClick={() => {
                close();
                action.onClick();
              }}
              sx={{ minHeight: 48 }}
            >
              {text}
            </MenuItem>
          );
        })}
      </Menu>
    </>
  );
}
