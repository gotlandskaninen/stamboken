// @vitest-environment node
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { VoidHerdTrackingDialog } from "@/components/individual/VoidHerdTrackingDialog";
import { HerdTrackingCorrectionDialog } from "@/components/individual/HerdTrackingCorrectionDialog";
import type { HerdTrackingHistory } from "@/lib/herdTracking";

// Both dialogs are mounted while closed, so the rabbit page renders them on the server.
const history: HerdTrackingHistory = {
  individual: { id: 7, number: "G100-2511" },
  viewer: { can_manage: true },
  death_report: null,
  rows: [],
  periods: [],
};

describe("herd dialogs on the server", () => {
  it("render closed without touching document", () => {
    expect(typeof document).toBe("undefined");
    expect(() =>
      renderToString(
        <VoidHerdTrackingDialog
          open={false}
          row={null}
          mode="void"
          busy={false}
          error={null}
          onClose={() => {}}
          onConfirm={() => {}}
        />,
      ),
    ).not.toThrow();
    expect(() =>
      renderToString(
        <HerdTrackingCorrectionDialog
          open={false}
          history={history}
          loadHerds={vi.fn()}
          busy={false}
          error={null}
          onClose={() => {}}
          onConfirm={() => {}}
        />,
      ),
    ).not.toThrow();
  });
});
