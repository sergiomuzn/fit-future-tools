/** An existing slot/group key needs no saved booking row; manual queues do. */
export function sessionQueueTarget(
  clave: string | null | undefined,
  sessionId: string | null | undefined,
  isNew = false,
): { clave: string } | { sessionId: string } | null {
  if (clave) return { clave };
  if (!isNew && sessionId) return { sessionId };
  return null;
}