"use client";

import { dialogClasses } from "@mui/material/Dialog";
import { styled } from "@mui/material/styles";
import { BackDialog } from "@/components/BackDialog";

/**
 * The dialog a date picker opens on a touch screen, closed by Back as every other dialog (#689): the theme hands it
 * to every DatePicker. The styles are those of the MUI dialog it replaces.
 */
export const PickerDialog = styled(BackDialog)({
  [`& .${dialogClasses.container}`]: { outline: 0 },
  [`& .${dialogClasses.paper}`]: { outline: 0, minWidth: 320 },
});
