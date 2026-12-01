import { SessionClientStripe } from "@/components/clients/session-client-stripe";
import { useColores } from "@/lib/colors";
import { isMarkedUnregistered, stripUnregistered } from "@/lib/unregistered-client";
import { useEffect, useState, type ReactElement } from "react";
import { StickyNote, Users } from "lucide-react";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { cn, formatNameTitle } from "@/lib/utils";

/** Cliente del resumen; `prueba` marca que tiene activada la Sesión de Prueba. */
export type HoverName = { nombre: string; prueba?: boolean; clientId?: string | null };

interface Props {
  children: ReactElement;
  servicio: string;
  servicioSlug: string;
  color?: string | null;
  horario: string;
  plazas: string;
  entrenador?: string | null;
  nombres: Array<string | HoverName>;
  cancelados?: Array<{ nombre: string; incidencia?: string | null }>;
  tipoClientes?: "reservados" | "cola";
  nota?: string | null;
  /** Vertical position of the tail; short rows (month view) need it higher. */
  tailTop?: string;
}

/** Session summary bubble shown on hover, styled like the Agenda session menu header. */
export function SessionSummaryHover({ children, servicio, servicioSlug, color, horario, plazas, entrenador, nombres, nota, cancelados = [], tipoClientes = "reservados", tailTop = "top-4" }: Props) {
  const { servicioColor } = useColores();
  // The service marker is independent of the session's trial/cancellation state.
  const summaryServiceColor = servicioColor(servicioSlug) ?? color;
  const [open, setOpen] = useState(false);
  const notaTxt = nota?.trim();
  const entries = nombres.map((n) => (typeof n === "string" ? { nombre: n, prueba: false } : { nombre: n.nombre, prueba: !!n.prueba, clientId: n.clientId }));
  // Narrow windows have no room beside the session, so the bubble goes under it.
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (!open) return;
    const dismiss = () => setOpen(false);
    // Scroll does not reliably emit pointerleave when the session moves away.
    // Capture also catches scrolling inside the Agenda's nested containers.
    window.addEventListener("scroll", dismiss, { capture: true, passive: true });
    window.addEventListener("wheel", dismiss, { capture: true, passive: true });
    return () => {
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("wheel", dismiss, true);
    };
  }, [open]);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const sync = () => setNarrow(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return (
    <HoverCard open={open} onOpenChange={setOpen} openDelay={900} closeDelay={60}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent side={narrow ? "bottom" : "right"} align="start" sideOffset={8} className="group w-60 rounded-xl border-0 p-0 shadow-xl">
        {/* Tail pointing at the session this summary comes from */}
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute h-3 w-3 rotate-45 rounded-[2px] bg-primary group-data-[side=top]:bg-popover",
            tailTop,
            "group-data-[side=right]:-left-1 group-data-[side=left]:-right-1 group-data-[side=top]:top-auto group-data-[side=top]:-bottom-1 group-data-[side=top]:left-5 group-data-[side=bottom]:top-auto group-data-[side=bottom]:-top-1 group-data-[side=bottom]:left-5",
          )}
        />
        <div className="rounded-t-xl bg-primary px-3.5 py-2.5 text-primary-foreground">
          <div className="flex min-w-0 items-center gap-2 text-sm font-semibold">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: summaryServiceColor ?? undefined }} />
            <span className="truncate">{servicio}</span>
            <span className="ml-auto shrink-0 text-xs font-normal text-primary-foreground/65">({plazas})</span>
          </div>
          <div className="mt-0.5 text-xs text-primary-foreground/80 tabular-nums">
            {horario}{entrenador ? ` · ${entrenador}` : ""}
          </div>
        </div>
        {(entries.length > 0 || cancelados.length === 0) && <div className="px-3.5 py-2.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            <Users className="h-3 w-3" /> {tipoClientes === "cola" ? "Clientes en cola" : "Clientes reservados"}
          </div>
          <ul className="space-y-1">
            {entries.map((e, i) => (
              <li key={i} className="relative flex items-center gap-1.5 truncate rounded-md bg-muted/50 px-2 py-1 text-xs font-medium">
                {/* Status stripe glued to the client box, with its own explanation. */}
                <SessionClientStripe clientId={e.clientId} servicioSlug={servicioSlug} prueba={e.prueba} fullHeight />
                <span className="truncate">{formatNameTitle(stripUnregistered(e.nombre))}</span>
                {isMarkedUnregistered(e.nombre) && <span className="shrink-0 rounded border border-dashed px-1 text-[10px] font-normal text-muted-foreground">No registrado</span>}
              </li>
            ))}
          </ul>
        </div>}
        {cancelados.length > 0 && <div className="border-t px-3.5 py-2.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-state-cancelada"><Users className="h-3 w-3" /> Cancelados</div>
          <ul className="space-y-1">{cancelados.map((cliente, i) => <li key={i} className="rounded-md bg-muted/50 px-2 py-1 text-xs font-medium">
            <span className="block truncate">{formatNameTitle(stripUnregistered(cliente.nombre))}</span>
            {cliente.incidencia?.trim() && <p className="mt-1 whitespace-pre-wrap break-words font-normal text-muted-foreground">{cliente.incidencia}</p>}
          </li>)}</ul>
        </div>}
        {notaTxt && (
          <div className="border-t px-3.5 py-2.5">
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              <StickyNote className="h-3 w-3" /> Nota
            </div>
            <p className="whitespace-pre-wrap break-words rounded-md bg-muted/50 px-2 py-1.5 text-xs">{notaTxt}</p>
          </div>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}
