import { expect, it } from "vitest";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { netFailed } from "@/lib/net-failed";

it("says that the server was not reached", () => {
  expect(netFailed(new TypeError("Failed to fetch")).error).toBe(
    "Det gick inte att nå servern. Försök igen.",
  );
});

it("asks for a reload on a page from before an update", () => {
  expect(netFailed(new UnrecognizedActionError("x")).error).toMatch(
    /har uppdaterats.*Ladda om sidan/,
  );
});
