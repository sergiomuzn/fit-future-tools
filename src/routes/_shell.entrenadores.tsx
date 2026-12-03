import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { trainerSessionUnits } from "@/lib/trainer-session-count";
import { supabase, type Trainer, type Session } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { enterToSave } from "@/lib/enter-to-save";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { useConfirm } from "@/components/confirm-dialog";
import { useBehaviorConfig, sessionCountsAsTraining } from "@/lib/behavior-config";
import { trainerStatusInPeriod, type TrainerActivity } from "@/lib/trainer-availability";

export const Route = createFileRoute("/_shell/entrenadores")({
  head: () => ({ meta: [
    { title: "Entrenadores · TRACLI" },
    { name: "description", content: "Gestiona el equipo y la actividad de entrenamiento de tu centro." },
    { property: "og:title", content: "Entrenadores · TRACLI" },
    { property: "og:description", content: "Gestiona el equipo y la actividad de entrenamiento de tu centro." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: EntrenadoresPage,
});

const MONTHS = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];

function EntrenadoresPage() {
  const { confirm, dialog } = useConfirm();
  const qc = useQueryClient();
  const behavior = useBehaviorConfig();
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const [month, setMonth] = useState<number>(currentMonth); // -1 = año completo
  const [year, setYear] = useState(currentYear);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<Trainer> | null>(null);

  const { data: trainers = [] } = useQuery({
    queryKey: ["trainers", "all"],
    queryFn: async () => {
      const { data } = await supabase.from("trainers").select("*").order("nombre");
      return (data ?? []) as Trainer[];
    },
  });

  const isYear = month === -1;
  const start = isYear
    ? `${year}-01-01`
    : `${year}-${String(month + 1).padStart(2, "0")}-01`;
  const end = isYear
    ? `${year}-12-31`
    : (() => {
        const endDate = new Date(year, month + 1, 0);
        return `${year}-${String(month + 1).padStart(2, "0")}-${String(endDate.getDate()).padStart(2, "0")}`;
      })();

  const { data: sessions = [] } = useQuery({
    queryKey: ["sessions-month", start, end],
    queryFn: async () => {
      const { data } = await supabase.from("sessions").select("*").gte("fecha", start).lte("fecha", end).in("estado", ["realizada", "prueba", "cancelada"]);
      return (data ?? []) as Session[];
    },
  });

  // Sólo se suman al entrenador las sesiones que cuentan como realizadas
  // (las canceladas dependen del ajuste Configuración → Funcionamiento).
  const countByTrainer = trainerSessionUnits(sessions, (s) => s.estado === "prueba" || sessionCountsAsTraining(s.estado, (s as any).no_contabilizar, behavior.canceladasCuentanModo, s.cancelada_online_sin_cargo)).reduce<Record<string, number>>((acc, s) => {
    const counts =
      s.estado === "prueba" ||
      sessionCountsAsTraining(s.estado, (s as any).no_contabilizar, behavior.canceladasCuentanModo, s.cancelada_online_sin_cargo);
    if (counts && s.trainer_id) acc[s.trainer_id] = (acc[s.trainer_id] ?? 0) + 1;
    return acc;
  }, {});

  const { data: history = [] } = useQuery({
    queryKey: ["trainer_activity_history"],
    queryFn: async () => ((await supabase.from("trainer_activity_history").select("trainer_id,activo,effective_at")).data ?? []) as TrainerActivity[],
  });
  const trainersWithSessions = new Set(sessions.map((s) => s.trainer_id).filter(Boolean) as string[]);
  const periodTrainers = trainers
    .map((t) => ({ t, st: trainerStatusInPeriod(t as any, start, end, history, trainersWithSessions.has(t.id)) }))
    .filter((x) => x.st.exists)
    .map((x) => ({ ...x.t, activo: x.st.activo, _real: x.t }));

  async function save() {
    if (!editing?.nombre || !editing.iniciales) { toast.error("Nombre e iniciales requeridos"); return; }
    const payload = { nombre: editing.nombre, iniciales: editing.iniciales, activo: editing.activo ?? true };
    const { error } = editing.id
      ? await supabase.from("trainers").update(payload).eq("id", editing.id)
      : await supabase.from("trainers").insert(payload);
    if (error) toast.error(error.message);
    else { qc.invalidateQueries({ queryKey: ["trainers"] }); qc.invalidateQueries({ queryKey: ["trainer_activity_history"] }); setOpen(false); toast.success("Guardado"); }
  }
  async function remove(id: string) {
    if (!(await confirm({ title: "¿Eliminar entrenador?", description: "Se borrará su nombre de todas las sesiones que hizo y desaparecerá de las estadísticas. Las sesiones se conservan, pero sin entrenador asignado. Esta acción no se puede deshacer." }))) return;
    const { error: invErr } = await supabase.from("invoices").update({ cobrador_trainer_id: null }).eq("cobrador_trainer_id", id);
    if (invErr) { toast.error(invErr.message); return; }
    const { error } = await supabase.from("trainers").delete().eq("id", id);
    if (error) toast.error(error.message);
    else { qc.invalidateQueries(); toast.success("Entrenador eliminado"); }
  }

  return (
    <div className="p-6 space-y-4">
      {dialog}
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-display font-semibold">Entrenadores</h1>
        <Button onClick={() => { setEditing({ activo: true }); setOpen(true); }}>
          <Plus className="h-4 w-4 mr-1" /> Nuevo
        </Button>
      </div>
      <div className="flex gap-2">
        <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="-1">Año completo</SelectItem>
            {MONTHS.map((m, i) => {
              if (year === currentYear && i > currentMonth) return null;
              return <SelectItem key={i} value={String(i)}>{m}</SelectItem>;
            })}
          </SelectContent>
        </Select>
        <Select
          value={String(year)}
          onValueChange={(v) => {
            const newYear = Number(v);
            setYear(newYear);
            if (newYear === currentYear && month !== -1 && month > currentMonth) {
              setMonth(currentMonth);
            }
          }}
        >
          <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
          <SelectContent>
            {[currentYear - 2, currentYear - 1, currentYear]
              .filter((y) => y <= currentYear)
              .map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Iniciales</TableHead>
              <TableHead>Nombre</TableHead>
              <TableHead>Entrenamientos {isYear ? year : `${MONTHS[month]} ${year}`}</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead className="w-24"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...periodTrainers]
              .sort((a, b) => {
                if (a.activo === b.activo) return a.nombre.localeCompare(b.nombre);
                return a.activo ? -1 : 1;
              })
              .map((t) => (
                <TableRow key={t.id} className={t.activo ? "" : "opacity-60"}>
                  <TableCell><span className="rounded bg-muted px-2 py-0.5 font-semibold text-xs">{t.iniciales}</span></TableCell>
                  <TableCell className="font-medium">{t.nombre}</TableCell>
                  <TableCell>{countByTrainer[t.id] ?? 0}</TableCell>
                  <TableCell>
                    <span className={`text-xs px-2 py-0.5 rounded-full ${t.activo ? "bg-state-prueba/30 text-state-prueba-fg" : "bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/20"}`}>
                      {t.activo ? "Activo" : "Inactivo"}
                    </span>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="icon" onClick={() => { setEditing(t._real); setOpen(true); }}><Pencil className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" onClick={() => remove(t.id)}><Trash2 className="h-4 w-4" /></Button>
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent onKeyDown={enterToSave(save)}>
          <DialogHeader><DialogTitle>{editing?.id ? "Editar" : "Nuevo"} entrenador</DialogTitle></DialogHeader>
          <div className="grid gap-3">
            <div className="space-y-1.5"><Label>Nombre</Label><Input value={editing?.nombre ?? ""} onChange={(e) => {
              const nombre = e.target.value;
              const iniciales = nombre.split(/\s+/).filter(Boolean).map((w) => w[0]?.toUpperCase() ?? "").join("").slice(0, 3);
              setEditing({ ...editing, nombre, iniciales: iniciales || editing?.iniciales || "" });
            }} /></div>
            <div className="space-y-1.5"><Label>Iniciales</Label><Input maxLength={3} value={editing?.iniciales ?? ""} onChange={(e) => setEditing({ ...editing, iniciales: e.target.value.toUpperCase() })} /></div>
            <div className="flex items-center gap-2 pt-1">
              <Checkbox id="trainer-activo" checked={editing?.activo ?? true} onCheckedChange={(v) => setEditing({ ...editing, activo: Boolean(v) })} />
              <Label htmlFor="trainer-activo" className="cursor-pointer">Activo</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button onClick={save}>Guardar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}