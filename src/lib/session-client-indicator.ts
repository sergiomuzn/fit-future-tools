import { sessionClientBalance } from "./session-client-balance";

export type SessionClientIndicator = "Prueba" | "Caducado" | "Renovar" | null;

/** Presentation only: the same service-specific balance rules as the session picker. */
export function sessionClientIndicator(
  prueba: boolean,
  clientId: string | null,
  bonos: Parameters<typeof sessionClientBalance>[2],
  catalogo: Parameters<typeof sessionClientBalance>[3],
  servicioSlug: string,
  hoyISO?: string,
): SessionClientIndicator {
  if (prueba) return "Prueba";
  const balance = sessionClientBalance(true, clientId, bonos, catalogo, servicioSlug, hoyISO);
  if (balance === "caducado") return "Caducado";
  if (balance === "Sin bono" || (typeof balance === "number" && balance <= 1)) return "Renovar";
  return null;
}