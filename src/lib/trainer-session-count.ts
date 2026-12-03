import { sessionBlockKey } from "./session-state";

type TrainerRow = {
  id: string; trainer_id?: string | null; fecha: string; hora_inicio: string; hora_fin: string;
  slot_instance_id?: string | null; recurrencia_id?: string | null; ocupacion?: number | null; group_id?: string | null;
};

/** One shared class = one trainer session, whatever its client count. */
export function trainerSessionKey(row: TrainerRow): string {
  if (row.group_id) return `group|${row.group_id}|${row.fecha}|${row.hora_inicio}|${row.trainer_id ?? ""}`;
  return `${sessionBlockKey({ ...row, ocupacion: row.ocupacion ?? 1 } as any)}|${row.trainer_id ?? ""}`;
}

/** Keeps one representative per class, preferring a row that counts; presentation of trainer workload only. */
export function trainerSessionUnits<T extends TrainerRow>(rows: readonly T[], counts: (row: T) => boolean = () => true): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const key = trainerSessionKey(row);
    const prev = byKey.get(key);
    if (!prev || (!counts(prev) && counts(row))) byKey.set(key, row);
  }
  return [...byKey.values()];
}
