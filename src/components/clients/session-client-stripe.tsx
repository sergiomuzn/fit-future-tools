import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/db";
import { sessionClientIndicator } from "@/lib/session-client-indicator";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

/** Shared stripe for session editors and summaries; never changes booking or accounting. */
export function SessionClientStripe({ clientId = null, servicioSlug, prueba = false, fullHeight = false }: {
  clientId?: string | null | undefined;
  servicioSlug: string;
  prueba?: boolean | undefined;
  fullHeight?: boolean;
}) {
  const enabled = !!clientId && !!servicioSlug && !prueba;
  const bonos = useQuery({
    queryKey: ["client_bonos"], enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from("client_bonos").select("*");
      if (error) throw error;
      return data ?? [];
    },
  });
  const catalogo = useQuery({
    queryKey: ["bonos_catalogo"], enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from("bonos_catalogo").select("*").order("orden");
      if (error) throw error;
      return data ?? [];
    },
  });
  if (!prueba && (!enabled || !bonos.data || !catalogo.data || bonos.isError || catalogo.isError)) return null;
  const indicator = sessionClientIndicator(prueba, clientId, bonos.data ?? [], catalogo.data ?? [], servicioSlug);
  if (!indicator) return null;
  return <TooltipProvider delayDuration={350}><Tooltip><TooltipTrigger asChild>
    <span tabIndex={0} aria-label={indicator} className={cn(
      "absolute left-0 top-0 z-10 w-1 rounded-l-md cursor-help",
      fullHeight ? "h-full" : "h-9",
      indicator === "Prueba" ? "bg-state-prueba" : "bg-state-renovacion",
    )} />
  </TooltipTrigger><TooltipContent side="left">{indicator}</TooltipContent></Tooltip></TooltipProvider>;
}