"use server";

import { revalidatePath } from "next/cache";
import { fetchApi, ApiError } from "@/lib/api";
import type { Mode } from "@/lib/mode";
import type { NoProofReason } from "@/lib/noProofReason";

/** A rabbit the herd holds that nobody has seen for years and the year's report does not show (#420). */
export interface OldRabbit {
  id: number;
  number: string;
  name: string | null;
  sex: string | null;
  birth_date: string | null;
  seen: string | null;
  certificate: boolean;
}

export interface OldRabbits {
  year: number;
  shown: boolean;
  rabbits: OldRabbit[];
}

export type OldChoice =
  | { val: "lever" }
  | { val: "dod"; dod: { ar: number | null; slaktad: boolean } }
  | {
      val: "sald";
      sald: {
        ar: number;
        manad: number;
        dag: number | null;
        orsak: NoProofReason | null;
      };
    };

/** Each rabbit's result: saved, or refused with the reason. */
// rapport: for Lever, whether the report's list now shows the rabbit (certified, held on 31 December)
export type SettleResult = {
  number: string;
  error?: string;
  rapport?: boolean;
}[];

const failed = (e: unknown) =>
  ({
    success: false,
    error:
      e instanceof ApiError ? e.detail : "Det gick inte just nu. Försök igen.",
  }) as const;

const path = (herd: string) =>
  `/v2/besattning/${encodeURIComponent(herd)}/gamla-kaniner`;

export async function getOldRabbits(
  herd: string,
): Promise<
  { success: true; data: OldRabbits } | { success: false; error: string }
> {
  try {
    return { success: true, data: await fetchApi<OldRabbits>(path(herd)) };
  } catch (e) {
    return failed(e);
  }
}

export async function settleOldRabbits(
  herd: string,
  individuals: Pick<OldRabbit, "id" | "number">[], // the id too: a renumbering may move a number
  choice: OldChoice,
  env: Mode,
): Promise<
  { success: true; results: SettleResult } | { success: false; error: string }
> {
  try {
    const data = await fetchApi<{ results: SettleResult }>(path(herd), {
      method: "POST",
      body: JSON.stringify({ individuals, ...choice }),
      expectedMode: env,
    });
    revalidatePath("/stamboken/min-besattning");
    return { success: true, results: data.results };
  } catch (e) {
    return failed(e);
  }
}
