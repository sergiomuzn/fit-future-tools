import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { MoreHorizontal, UserMinus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ClientPicker } from "@/components/clients/client-picker";
import { centroApuntarCola, centroQuitarCola } from "@/lib/cola-espera.functions";
import { addQueueDraftClient, type QueueDraftClient } from "@/lib/session-queue-draft";

/** Saved session the centre queues clients on: its queue key, or its row for manual sessions. */
export type QueueTarget = { clave?: string | null; sessionId?: string | null };

/** Selection is local; creating the session and joining its queue happen on Save. */
export function QueueDraftPicker({ rows, onChange, servicioSlug }: { rows: QueueDraftClient[]; onChange: (rows: QueueDraftClient[]) => void; servicioSlug?: string }) {
  const [resetKey, setResetKey] = useState(0);
  return <div className="space-y-2">
    {rows.map((row) => <div key={row.id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5">
      <span className="min-w-0 text-sm">{row.nombre}<span className="ml-2 text-xs text-muted-foreground">Sin guardar</span></span>
      <Button type="button" variant="ghost" size="icon" aria-label={`Quitar a ${row.nombre} de la cola pendiente`} onClick={() => onChange(rows.filter((item) => item.id !== row.id))}><UserMinus className="h-4 w-4" /></Button>
    </div>)}
    <span className="text-[10px] font-bold uppercase text-muted-foreground">Añadir cliente a la cola</span>
    <p className="text-xs text-muted-foreground">Puedes añadir clientes ahora. Se incorporarán a la cola al pulsar Guardar.</p>
    <ClientPicker key={resetKey} value={null} hideClearButton {...(servicioSlug ? { servicioSlug } : {})} onChange={(id, client) => {
      if (!id || !client) return;
      onChange(addQueueDraftClient(rows, { id, nombre: client.nombre }));
      setResetKey((key) => key + 1);
    }} />
  </div>;
}

/** Saving the session may succeed even if an individual queue entry is rejected. */
export async function saveQueueDraft(clientIds: readonly string[], target: QueueTarget) {
  for (const clientId of clientIds) {
    try { await centroApuntarCola({ data: { clave: target.clave ?? null, sessionId: target.sessionId ?? null, clientId } }); }
    catch (error) { toast.error(error instanceof Error ? error.message : "No se pudo añadir un cliente a la cola"); }
  }
}

const QUEUE_QUERY_KEYS = ["hueco-panel", "session-editor-queue", "reserva-cola-dia", "reserva-cola-range", "agenda-booking-details", "sessions", "sessions-range", "notificaciones"];

function useRefreshQueue() {
  const qc = useQueryClient();
  return () => { for (const key of QUEUE_QUERY_KEYS) void qc.invalidateQueries({ queryKey: [key] }); };
}

export function QueueRemoveMenu({ colaId, nombre }: { colaId: string; nombre: string }) {
  const remove = useServerFn(centroQuitarCola);
  const refresh = useRefreshQueue();
  const [busy, setBusy] = useState(false);
  async function quitar() {
    if (busy) return;
    setBusy(true);
    try {
      await remove({ data: { colaId } });
      toast.success(`${nombre} ya no está en la cola`);
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo quitar de la cola");
    } finally {
      setBusy(false);
    }
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" disabled={busy} aria-label={`Opciones de ${nombre} en cola`} title="Opciones del cliente"><MoreHorizontal className="h-4 w-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void quitar()}><UserMinus />Quitar de la cola</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
