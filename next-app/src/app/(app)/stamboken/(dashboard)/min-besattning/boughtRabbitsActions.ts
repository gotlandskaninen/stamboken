"use server";

import { revalidatePath } from "next/cache";
import { fetchApi, ApiError } from "@/lib/api";
import type { Mode } from "@/lib/mode";

/** A rabbit the member bought that waits in GX1/MX1 until it is moved to their herd (#507). */
export interface BoughtRabbit {
  number: string;
  name: string | null;
  genebank: string;
  bought_on: string;
  herd: string;
  move_date: string;
}

export type BoughtRabbitsResult =
  | { success: true; rabbits: BoughtRabbit[] }
  | { success: false; error: string };

const failed = (e: unknown) =>
  ({
    success: false,
    error:
      e instanceof ApiError ? e.detail : "Det gick inte just nu. Försök igen.",
  }) as const;

export async function getBoughtRabbits(): Promise<BoughtRabbitsResult> {
  try {
    const data = await fetchApi<{ rabbits: BoughtRabbit[] }>(
      "/v2/kopta-kaniner",
    );
    return { success: true, rabbits: data.rabbits };
  } catch (e) {
    return failed(e);
  }
}

export async function moveBoughtRabbits(
  individuals: string[],
  env: Mode,
): Promise<BoughtRabbitsResult> {
  try {
    const data = await fetchApi<{ moved: BoughtRabbit[] }>(
      "/v2/kopta-kaniner",
      {
        method: "POST",
        body: JSON.stringify({ individuals }),
        expectedMode: env,
      },
    );
    revalidatePath("/stamboken/min-besattning");
    return { success: true, rabbits: data.moved };
  } catch (e) {
    return failed(e);
  }
}
