export type QueueDraftClient = { id: string; nombre: string };

export function addQueueDraftClient(rows: readonly QueueDraftClient[], client: QueueDraftClient): QueueDraftClient[] {
  return rows.some((row) => row.id === client.id) ? [...rows] : [...rows, client];
}

/** Only the current occurrence receives the queue, never future repetitions. */
export function queueSavedSessionId(rows: readonly { id: string; fecha: string }[], fecha: string): string | null {
  return rows.find((row) => row.fecha === fecha)?.id ?? null;
}