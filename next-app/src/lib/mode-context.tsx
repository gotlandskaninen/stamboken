"use client";
import { createContext, useContext, useEffect } from "react";
import { useRouter } from "next/navigation";
import type { Mode } from "@/lib/mode";

// Server-first (ADR-0008): the dashboard layout resolves the initial mode from
// the sb_mode cookie during SSR and passes it here, so client components (banner,
// toggle) render the correct mode with no flash-of-wrong-mode.
const ModeCtx = createContext<Mode | null>(null);

export function ModeProvider({
  mode,
  children,
}: {
  mode: Mode;
  children: React.ReactNode;
}) {
  return <ModeCtx.Provider value={mode}>{children}</ModeCtx.Provider>;
}

/** Null outside the stamboken and medlem layouts, on pages without an environment. */
export function useOptionalMode() {
  return useContext(ModeCtx);
}

export function useMode() {
  const ctx = useContext(ModeCtx);
  if (!ctx) throw new Error("useMode must be used within ModeProvider");
  return ctx;
}

/**
 * Renders `children`, read from `mode`, only while the layout shows that environment too. A switch in another tab
 * leaves this tab's layout (banner, menu) on the old one when it navigates; a refresh brings it along, and until
 * then the page is not shown under a banner of the other environment (#373). A switch after the page is shown is
 * caught only by writes that send the page's environment as `expectedMode`.
 */
export function RequireMode({
  mode,
  children,
}: {
  mode: Mode;
  children: React.ReactNode;
}) {
  const shown = useMode();
  const router = useRouter();
  useEffect(() => {
    if (shown !== mode) router.refresh();
  }, [shown, mode, router]);
  return shown === mode ? children : null;
}
