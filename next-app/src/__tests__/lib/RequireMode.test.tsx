import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { ModeProvider, RequireMode } from "@/lib/mode-context";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("RequireMode (#373)", () => {
  it("shows the page when the layout shows its environment", () => {
    render(
      <ModeProvider mode="prod">
        <RequireMode mode="prod">
          <p>kaninen</p>
        </RequireMode>
      </ModeProvider>,
    );
    expect(screen.getByText("kaninen")).toBeDefined();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("shows nothing under a test banner left from before a switch, and brings the layout along", () => {
    render(
      <ModeProvider mode="demo">
        <RequireMode mode="prod">
          <p>kaninen</p>
        </RequireMode>
      </ModeProvider>,
    );
    expect(screen.queryByText("kaninen")).toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
  });
});
