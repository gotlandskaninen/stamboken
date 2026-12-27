"use client";

import { useLayoutEffect } from "react";
import { useDispatch } from "react-redux";
import { apiSlice } from "@/redux/api/apiSlice";
import type { Mode } from "@/lib/mode";
import { useMode } from "@/lib/mode-context";
import { TellNeedsYou, useMenuCount } from "@/components/shell/NeedsYou";
import { Topbar } from "@/components/shell/Topbar";
import { ShellFooter } from "@/components/shell/ShellFooter";
import { TyckTillTab } from "@/components/tyck-till/TyckTillDialog.client";
import { ProdAccessGate } from "@/components/shell/ProdAccessGate";
import {
  ModeBand,
  ModeSwitchProvider,
} from "@/components/shell/ModeSwitch.client";
import { NewVersion } from "@/components/shell/NewVersion.client";
import { ModeHtmlAttribute } from "@/components/public/ModeHtmlAttribute.client";
import SessionExpiredModal from "@/components/auth/SessionExpiredModal";
import { TourOffer, TourProvider } from "@/components/tour/Tour.client";
import type { MenuCount } from "@/lib/inkorg";
import styles from "@/components/shell/shell.module.css";

// The environment the tab's RTK cache was filled in. The cache outlives the remount on a switch, and its keys
// carry no environment: rows from the other one would be offered for a write in this one.
let cachedMode: Mode | undefined;

export function DashboardShell({
  children,
  inbox,
  version,
}: {
  children: React.ReactNode;
  inbox?: MenuCount;
  version: string;
}) {
  const mode = useMode();
  const dispatch = useDispatch();
  const [menu, tellNeedsYou] = useMenuCount(inbox);
  // A layout effect runs before the pages' queries subscribe, so none is served from the other environment.
  useLayoutEffect(() => {
    if (cachedMode !== undefined && cachedMode !== mode)
      dispatch(apiSlice.util.resetApiState());
    cachedMode = mode;
  }, [mode, dispatch]);
  return (
    <ModeSwitchProvider>
      <TourProvider>
        <div className={styles.appShell} data-mode={mode}>
          <ModeHtmlAttribute />
          <ModeBand />
          <Topbar inbox={menu} />
          <main className={styles.appMain}>
            <NewVersion version={version} />
            <TourOffer />
            <TellNeedsYou value={tellNeedsYou}>
              <ProdAccessGate>{children}</ProdAccessGate>
            </TellNeedsYou>
          </main>
          <ShellFooter />
          <TyckTillTab hideOnPhone />
          <SessionExpiredModal />
        </div>
      </TourProvider>
    </ModeSwitchProvider>
  );
}
