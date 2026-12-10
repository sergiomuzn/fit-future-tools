type HistoryBono = {
  bono_catalogo_id: string | null;
  client_id: string;
  fecha_inicio: string;
  servicio_slug: string;
  tipo: string;
};
type TrialSession = {
  client_id: string | null;
  fecha: string;
  servicio_slug: string | null;
  tipo: string | null;
  estado: string;
};

/** Historical presentation only; an uncontracted row is not automatically a trial. */
export function bonoHistoryIsTrial(
  bono: HistoryBono,
  catalogoTipo: string | null | undefined,
  sessions: readonly TrialSession[],
): boolean {
  if ((catalogoTipo ?? bono.tipo) === "prueba") return true;
  if (bono.bono_catalogo_id) return false;
  return sessions.some((session) =>
    session.client_id === bono.client_id &&
    session.fecha === bono.fecha_inicio &&
    session.servicio_slug === bono.servicio_slug &&
    (session.tipo === "prueba" || session.estado === "prueba")
  );
}