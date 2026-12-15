/** Queue keys of manual Agenda sessions are anchored on one exact session row. */
export const MANUAL_QUEUE_PREFIX = "sesion|";

export function manualQueueKey(sessionId: string): string {
  return `${MANUAL_QUEUE_PREFIX}${sessionId}`;
}

/** The manual queue anchored on any exact member of a block, or null. */
export function manualQueueKeyFor(memberIds: readonly string[], claves: readonly string[]): string | null {
  const wanted = new Set(memberIds.map(manualQueueKey));
  return claves.find((clave) => wanted.has(clave)) ?? null;
}

/**
 * Session id → manual queue key for every exact member of each anchored block.
 * `membersOf` must return the exact block (never a time-based match).
 */
export function manualQueueKeys<T extends { id: string }>(
  sessions: readonly T[],
  entries: readonly { clave: string }[],
  membersOf: (anchor: T, rows: readonly T[]) => readonly T[],
): Map<string, string> {
  const keys = new Map<string, string>();
  const byId = new Map(sessions.map((row) => [row.id, row]));
  for (const clave of new Set(entries.map((entry) => entry.clave))) {
    if (!clave.startsWith(MANUAL_QUEUE_PREFIX)) continue;
    const anchor = byId.get(clave.slice(MANUAL_QUEUE_PREFIX.length));
    if (!anchor) continue;
    for (const member of membersOf(anchor, sessions)) if (!keys.has(member.id)) keys.set(member.id, clave);
  }
  return keys;
}
