import { cookies } from "next/headers";
import { hasProdAccess, requireUser } from "@/lib/auth";
import { getInboxCount } from "@/lib/inkorg-server";
import { NO_INBOX } from "@/lib/inkorg";
import { UserProvider } from "@/lib/user-context";
import { buildId } from "@/lib/buildId";
import { MODE_COOKIE, parseMode } from "@/lib/mode";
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
  const [inbox, access] = await Promise.all([
    getInboxCount().catch(() => NO_INBOX),
    hasProdAccess(user),
  ]);
  // DashboardShell's chrome calls useMode() — resolve the mode cookie
  // server-side exactly like stamboken/(dashboard)/layout.tsx does.
  const cookieStore = await cookies();
  const mode = parseMode(cookieStore.get(MODE_COOKIE)?.value);
  return (
    <ClientProviders>
      <UserProvider user={{ ...user, v2_prod_access: access }}>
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
