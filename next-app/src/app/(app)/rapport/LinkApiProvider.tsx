"use client";

import React from "react";
import { LinkApiBase } from "./apiBase";

export function LinkApiProvider({
  base,
  children,
}: {
  base: string;
  children: React.ReactNode;
}) {
  return <LinkApiBase value={base}>{children}</LinkApiBase>;
}
