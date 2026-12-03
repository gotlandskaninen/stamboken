import { headers } from "next/headers";
import { DemoBanner } from "@/components/public/DemoBanner.client";
import { isTestHost } from "@/lib/mode";
import { ClientProviders } from "../client-providers";
import { LinkApiProvider } from "./LinkApiProvider";

// The address is a personal link: never indexed, and no Referer leaves the page.
export const metadata = {
  title: "Årsrapport",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

export default async function RapportLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const testHost = isTestHost(await headers());
  return (
    <ClientProviders>
      {testHost && <DemoBanner />}
      <LinkApiProvider base={testHost ? "/api-test" : "/api"}>
        {children}
      </LinkApiProvider>
    </ClientProviders>
  );
}
