import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MembershipSteps } from "@/components/public/MembershipSteps";

afterEach(cleanup);

describe("MembershipSteps", () => {
  it("lists each payment number on its own row with its label", () => {
    const { container } = render(<MembershipSteps />);
    const rows = [...container.querySelectorAll("dl dt, dl dd")].map(
      (e) => e.textContent,
    );
    expect(rows).toEqual(["Plusgiro", "35 03 44-8", "Swish", "123 095 70 50"]);
    expect(screen.getByText(/gäller hela familjen/)).toBeTruthy();
  });
});
