import { useEffect, useState } from "react";
import { Timer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { queueOfferCountdown, queueOfferHasDeadline, queueOfferSecondsRemaining } from "@/lib/queue-offer-countdown";

export function QueueOfferStatus({ estado, expiraAt }: { estado?: string; expiraAt?: string | null }) {
  const [now, setNow] = useState<number | null>(null);
  const hasDeadline = queueOfferHasDeadline(expiraAt);
  useEffect(() => {
    if (estado !== "ofrecida" || !hasDeadline) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [estado, expiraAt, hasDeadline]);

  if (estado !== "ofrecida") return null;
  const remaining = now === null ? null : queueOfferSecondsRemaining(expiraAt ?? null, now);
  return (
    <div className="ml-auto flex shrink-0 items-center gap-2">
      <Badge variant="outline" className="whitespace-nowrap border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">Pendiente de confirmar</Badge>
      {hasDeadline && <span role="timer" aria-label="Tiempo restante para confirmar" className="inline-flex items-center gap-1 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
        <Timer className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {now === null ? "—" : remaining === 0 ? "Plazo agotado" : remaining === null ? "—" : queueOfferCountdown(remaining)}
      </span>}
    </div>
  );
}