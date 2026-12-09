import { onlineCancellationTime } from "@/lib/online-cancellation-time";

export function OnlineCancellationTime({ value }: { value?: string | null }) {
  const label = onlineCancellationTime(value);
  if (!label) return null;
  return <p className="pb-2 text-xs text-muted-foreground">Canceló online el <time dateTime={value ?? undefined}>{label}</time></p>;
}