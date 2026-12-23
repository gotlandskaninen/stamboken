"use client";

import Link from "next/link";
import { useMode } from "@/lib/mode-context";

/** Inside the shell, so the band of testmiljön and the way back stay (#690): a new rabbit is not in last night's copy. */
export default function NotFound() {
  const demo = useMode() === "demo";
  return (
    <div style={{ maxWidth: 520, margin: "0 auto", padding: "96px 24px" }}>
      <p className="sb-eyebrow">Fel 404</p>
      <h1 className="sb-h3" style={{ margin: "12px 0" }}>
        Sidan kunde inte hittas
      </h1>
      <p className="sb-lede" style={{ marginBottom: 24 }}>
        {demo
          ? "Den finns inte i testmiljön. Testmiljön är en kopia från i natt, så det som är nytt i dag saknas här."
          : "Sidan du letar efter kan ha flyttats eller tagits bort."}
      </p>
      <Link href="/stamboken" className="sb-btn">
        Till Stambokens startsida
      </Link>
    </div>
  );
}
