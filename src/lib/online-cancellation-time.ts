import { formatDateShort } from "./utils";

/** Use the centre's Madrid timezone for both parts, including midnight and DST. */
export function onlineCancellationTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${formatDateShort(`${part("year")}-${part("month")}-${part("day")}`)} a las ${part("hour")}:${part("minute")}`;
}