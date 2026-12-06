import type { ReactElement, ReactNode } from "react";
import { render, type RenderOptions } from "@testing-library/react";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";
import { sv } from "date-fns/locale";

function Pickers({ children }: { children: ReactNode }) {
  return (
    <LocalizationProvider dateAdapter={AdapterDateFns} adapterLocale={sv}>
      {children}
    </LocalizationProvider>
  );
}

/** render inside the date pickers' context, as ClientProviders gives the app. */
export const renderWithPickers = (ui: ReactElement, options?: RenderOptions) =>
  render(ui, { wrapper: Pickers, ...options });
