import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import "@/i18n";
import { CropDialog } from "@/components/individual/CropDialog";

const cropper = vi.hoisted(() => vi.fn((_: { aspect: number }) => null));
vi.mock("react-easy-crop", () => ({ default: cropper }));

it("crops to the 4:3 the page shows", () => {
  render(
    <CropDialog
      open
      imageUrl="blob:1"
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(cropper.mock.calls[0][0].aspect).toBe(4 / 3);
});
