import type { ReactElement } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

export const ONLINE_NO_CHARGE_HINT =
  "No se puede contabilizar esta sesión: el cliente canceló con más antelación de la mínima.";

/** Presentation only: explains why «No contabilizar» is locked for a timely online cancellation. */
export function OnlineNoChargeHint({ locked, children }: { locked: boolean; children: ReactElement }) {
  if (!locked) return children;
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side="top">{ONLINE_NO_CHARGE_HINT}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
