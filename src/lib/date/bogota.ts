export const BOGOTA_TIMEZONE = "America/Bogota";

/**
 * Devuelve la fecha actual en zona horaria America/Bogota en formato YYYY-MM-DD.
 */
export function getBogotaTodayIso(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BOGOTA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const year = parts.find((p) => p.type === "year")?.value || "1970";
  const month = parts.find((p) => p.type === "month")?.value || "01";
  const day = parts.find((p) => p.type === "day")?.value || "01";
  return `${year}-${month}-${day}`;
}

export function isPastBogotaDate(dateIso: string, now: Date = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return true;
  return dateIso < getBogotaTodayIso(now);
}

/**
 * Formatea una fecha/hora siempre en zona horaria America/Bogota.
 */
export function formatBogotaDateTime(
  input: string | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" }
): string {
  if (!input) return "No disponible";
  const d = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return "No disponible";
  return d.toLocaleString("es-CO", { ...options, timeZone: BOGOTA_TIMEZONE });
}
