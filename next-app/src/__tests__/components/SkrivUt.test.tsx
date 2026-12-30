import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SkrivUt } from "@/components/print/SkrivUt.client";

afterEach(() => vi.unstubAllGlobals());

it("a double click prints once, when the pictures have loaded", async () => {
  const print = vi.fn();
  vi.stubGlobal("print", print);
  let loaded = () => {};
  render(
    <>
      <img alt="" loading="lazy" src="/a.png" />
      <SkrivUt />
    </>,
  );
  const img = document.querySelector("img")!;
  img.decode = () => new Promise<void>((resolve) => (loaded = resolve));
  // jsdom does not reflect img.loading to the attribute
  Object.defineProperty(img, "loading", {
    set: (v: string) => img.setAttribute("loading", v),
  });

  const button = screen.getByRole("button", { name: "Skriv ut" });
  fireEvent.click(button);
  fireEvent.click(button);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(print).not.toHaveBeenCalled();

  loaded();
  await waitFor(() => expect(print).toHaveBeenCalledTimes(1));

  // … and the button works again afterwards.
  fireEvent.click(button);
  await waitFor(() => expect(print).toHaveBeenCalledTimes(2));
});
