export const DEFAULT_SHOW_SESSION_CLIENT_BALANCE = false;

/** null preserves unrestricted display for existing centre settings; [] selects none. */
export function parseSessionBalanceServices(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return [...new Set(value.filter((slug): slug is string => typeof slug === "string" && slug.length > 0))];
}

export function showSessionBalanceForService(enabled: boolean, services: readonly string[] | null, servicioSlug: string): boolean {
  return enabled && !!servicioSlug && (services === null || services.includes(servicioSlug));
}

type BonoBalance = {
  client_id: string;
  activo: boolean;
  fecha_inicio: string | null;
  bono_catalogo_id: string | null;
  sesiones_disponibles: number;
  servicio_slug: string;
  fecha_caducidad?: string | null;
  tipo?: string | null;
  ultimo_bono_nombre?: string | null;
};

type BalanceCatalogo = { id: string; tipo: string; nombre?: string | null; modalidad?: string | null };

/** Custom catalogue types can still represent Gympass (e.g. reduced groups). */
export function isGympassBono(bono: Pick<BonoBalance, "bono_catalogo_id" | "tipo" | "ultimo_bono_nombre">, catalogo: readonly BalanceCatalogo[]): boolean {
  const item = catalogo.find((c) => c.id === bono.bono_catalogo_id);
  const values = item ? [item.tipo, item.nombre, item.modalidad] : [bono.tipo, bono.ultimo_bono_nombre];
  return values.some((value) => /\b(?:gympass|gimpas|yimpas|wellhub)\b/i.test(value ?? ""));
}

/** Read the current bono balance without changing reservation/accounting rules. */
export function sessionClientBalance(
  enabled = DEFAULT_SHOW_SESSION_CLIENT_BALANCE,
  clientId: string | null,
  bonos: readonly BonoBalance[],
  catalogo: readonly BalanceCatalogo[],
  servicioSlug: string | null,
  hoyISO: string = new Date().toISOString().slice(0, 10),
): number | "Sin bono" | "caducado" | null {
  if (!enabled || !clientId || !servicioSlug) return null;
  const serviceBonos = bonos.filter((b) => b.client_id === clientId && b.activo && b.servicio_slug === servicioSlug);
  if (serviceBonos.some((b) => isGympassBono(b, catalogo))) return null;
  const bono = serviceBonos
    .sort((a, b) => (b.fecha_inicio ?? "").localeCompare(a.fecha_inicio ?? ""))[0];
  if (!bono) return "Sin bono";
  if (bono.fecha_caducidad && bono.fecha_caducidad < hoyISO) return "caducado";
  return bono.sesiones_disponibles;
}