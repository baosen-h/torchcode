"use client";

import type { ReactNode } from "react";
import { Allotment } from "allotment";
import "allotment/dist/style.css";

export function WorkspaceSplit({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <Allotment defaultSizes={[100, 100]} minSize={280}>
      <Allotment.Pane>{left}</Allotment.Pane>
      <Allotment.Pane>{right}</Allotment.Pane>
    </Allotment>
  );
}
