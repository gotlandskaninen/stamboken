import { describe, expect, it } from "vitest";
import {
  correctedRabbit,
  type InboxDetail,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

const waits = (id: number, individual_id: number, got: object | null = null) =>
  ({
    id,
    individual_id,
    individual: `G9001-${individual_id}`,
    paper_waits: { got },
  }) as never;
const answer = (documents: number[], detail: object = {}) =>
  ({ id: 50, kind: "svar", detail: { documents, ...detail } }) as never;
const item = (documents: never[], ...events: never[]) =>
  ({ documents, events }) as Pick<InboxDetail, "documents" | "events">;

describe("correctedRabbit (#878)", () => {
  it("is about a photo that came in an answer, and no other photo of the case", () => {
    const one = item([waits(1, 2511)], answer([9]));
    expect(correctedRabbit(one, { id: 9 })).toBe("G9001-2511");
    expect(correctedRabbit(one, { id: 2 })).toBeUndefined();
  });

  it("goes by the rabbit's page or the letter when two certificates wait", () => {
    const two = [waits(1, 2511), waits(2, 2512)];
    expect(correctedRabbit(item(two, answer([9])), { id: 9 })).toBeUndefined();
    expect(
      correctedRabbit(item(two, answer([9], { corrects: 2512 })), { id: 9 }),
    ).toBe("G9001-2512");
    const letter = {
      id: 40,
      kind: "fraga",
      detail: { new_paper_for: 1 },
    } as never;
    expect(
      correctedRabbit(item(two, letter, answer([9], { question: 40 })), {
        id: 9,
      }),
    ).toBe("G9001-2511");
  });

  it("is nobody once the rabbit has a certificate", () => {
    const got = { number: "1", digital: true };
    expect(
      correctedRabbit(item([waits(1, 2511, got)], answer([9])), { id: 9 }),
    ).toBeUndefined();
  });
});
