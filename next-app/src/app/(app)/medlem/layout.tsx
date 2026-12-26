import { cookies, headers } from "next/headers";
import { hasProdAccess, requireUser } from "@/lib/auth";
import { getInboxCount } from "@/lib/inkorg-server";
import { NO_INBOX } from "@/lib/inkorg";
import { listingsEnabled } from "@/lib/marknad-server";
import { UserProvider } from "@/lib/user-context";
import { buildId } from "@/lib/buildId";
import { isTestHost, MODE_COOKIE, parseMode } from "@/lib/mode";
import { ModeProvider } from "@/lib/mode-context";
import { ClientProviders } from "../client-providers";
import { DashboardShell } from "../stamboken/(dashboard)/dashboard-shell";

export default async function MedlemLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireUser();
  // Administrera's Registrera kanin and the Inkorg link follow works_in_queue, as on /stamboken.
  const [inbox, access, listings] = await Promise.all([
    getInboxCount().catch(() => NO_INBOX),
    hasProdAccess(user),
    listingsEnabled(),
  ]);
  const host = isTestHost(await headers()) ? "demo" : "prod";
  // DashboardShell's chrome calls useMode() — resolve the mode cookie
  // server-side exactly like stamboken/(dashboard)/layout.tsx does.
  const cookieStore = await cookies();
  const mode = parseMode(cookieStore.get(MODE_COOKIE)?.value);
  return (
    <ClientProviders>
      <UserProvider
        user={{
          ...user,
          v2_prod_access: access,
          listings: listings ? host : undefined,
        }}
      >
        {/* A refresh after a switch in another tab remounts the page: no form typed in one environment saves in the other. */}
        <ModeProvider key={mode} mode={mode}>
          <DashboardShell inbox={inbox} version={buildId()}>
            {children}
          </DashboardShell>
        </ModeProvider>
      </UserProvider>
    </ClientProviders>
  );
}
