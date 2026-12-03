import { headers } from "next/headers";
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
  const base = isTestHost(await headers()) ? "/api-test" : "/api";
  return (
    <ClientProviders>
      <LinkApiProvider base={base}>{children}</LinkApiProvider>
    </ClientProviders>
  );
}
