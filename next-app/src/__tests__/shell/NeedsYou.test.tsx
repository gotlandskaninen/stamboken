import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  NeedsYou,
  TellNeedsYou,
  useMenuCount,
} from "@/components/shell/NeedsYou";
import type { MenuCount } from "@/lib/inkorg";

afterEach(cleanup);

function Shell({ inbox, page }: { inbox: MenuCount; page?: number | null }) {
  const [menu, tell] = useMenuCount(inbox);
  return (
    <TellNeedsYou value={tell}>
      <output>{`${menu.needs_you} ${menu.unread}`}</output>
      {page !== undefined && <NeedsYou count={page} />}
    </TellNeedsYou>
  );
}

const count = (needs_you: number): MenuCount => ({
  needs_you,
  unread: 4,
  works_in_queue: true,
});

describe("the number at Inkorg in the menu (#743)", () => {
  it("is the layout's until a page has read a newer one, and the page's after it", () => {
    const layout = count(2);
    const { rerender } = render(<Shell inbox={layout} />);
    const says = (text: string) =>
      expect(screen.getByRole("status").textContent).toBe(text);
    says("2 4");
    rerender(<Shell inbox={layout} page={3} />);
    says("3 4");
    rerender(<Shell inbox={layout} page={0} />);
    says("0 4");
    rerender(<Shell inbox={layout} />); // to a page that has not read it
    says("0 4");
    rerender(<Shell inbox={layout} page={null} />); // it could not be read
    says("0 4");
    rerender(<Shell inbox={count(5)} />); // the layout is read again
    says("5 4");
  });
});
