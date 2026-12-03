export const BOGOTA_TIMEZONE = "America/Bogota";
export const BOGOTA_UTC_OFFSET = "-05:00";

const BOGOTA_OFFSET_HOURS = 5;
const MS_PER_DAY = 86_400_000;
const YMD_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

interface YmdParts {
  year: number;
  month: number;
  day: number;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function pad4(value: number): string {
  return String(value).padStart(4, "0");
}

function parseYmdParts(ymd: unknown): YmdParts {
  if (typeof ymd !== "string") {
    throw new RangeError("Fecha inválida: se esperaba una cadena en formato YYYY-MM-DD.");
  }
  const match = YMD_PATTERN.exec(ymd);
  if (!match) {
    throw new RangeError(`Fecha inválida "${ymd}": debe usar formato YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12) {
    throw new RangeError(`Mes fuera de rango en la fecha "${ymd}".`);
  }
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) {
    throw new RangeError(`Día inexistente en el calendario para la fecha "${ymd}".`);
  }

  return { year, month, day };
}

/**
 * Valida que una cadena sea una fecha calendario real en formato YYYY-MM-DD.
 */
export function isValidBogotaDate(ymd: unknown): ymd is string {
  try {
    parseYmdParts(ymd);
    return true;
  } catch {
    return false;
  }
}

/**
 * Devuelve la fecha actual (o de un instante dado) en zona horaria America/Bogota
 * en formato YYYY-MM-DD, sin depender de la zona horaria local de la máquina.
 */
export function getBogotaTodayIso(now: Date = new Date()): string {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new RangeError("Instante de referencia inválido.");
  }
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

/**
 * Convierte una fecha calendario YYYY-MM-DD al instante de inicio del día en America/Bogota
 * (00:00:00.000-05:00 = 05:00:00.000Z), sin desplazamientos por zona horaria local.
 */
export function parseBogotaDate(ymd: string): Date {
  const { year, month, day } = parseYmdParts(ymd);
  return new Date(Date.UTC(year, month - 1, day, BOGOTA_OFFSET_HOURS, 0, 0, 0));
}

/**
 * Convierte una fecha YYYY-MM-DD o un timestamp/Date a su representación calendario
 * YYYY-MM-DD en zona horaria America/Bogota. Conserva intactas las fechas puras YYYY-MM-DD.
 */
export function toBogotaDateIso(input: string | Date | null | undefined): string | null {
  if (!input) return null;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (YMD_PATTERN.test(trimmed)) {
      return isValidBogotaDate(trimmed) ? trimmed : null;
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    return getBogotaTodayIso(parsed);
  }
  if (input instanceof Date && !Number.isNaN(input.getTime())) {
    return getBogotaTodayIso(input);
  }
  return null;
}

/**
 * Formatea una fecha YYYY-MM-DD o un timestamp/Date en formato colombiano (es-CO)
 * respetando siempre America/Bogota sin desplazamiento de un día.
 */
export function formatBogotaDate(
  input: string | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }
): string {
  if (!input) return "No disponible";

  let date: Date;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return "No disponible";
    if (YMD_PATTERN.test(trimmed)) {
      if (!isValidBogotaDate(trimmed)) return "No disponible";
      date = parseBogotaDate(trimmed);
    } else {
      date = new Date(trimmed);
    }
  } else {
    date = input;
  }

  if (Number.isNaN(date.getTime())) return "No disponible";
  return new Intl.DateTimeFormat("es-CO", {
    ...options,
    timeZone: BOGOTA_TIMEZONE,
  }).format(date);
}

/**
 * Suma (o resta) meses calendario a una fecha YYYY-MM-DD ajustando al último día válido
 * del mes destino cuando el día original no existe (ej.: 2026-01-31 + 1 mes -> 2026-02-28,
 * 2024-02-29 + 12 meses -> 2025-02-28).
 */
export function addMonthsBogota(ymd: string, months: number): string {
  const { year, month, day } = parseYmdParts(ymd);
  if (typeof months !== "number" || !Number.isInteger(months)) {
    throw new RangeError("La cantidad de meses debe ser un número entero finito.");
  }

  const totalMonths = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  if (targetYear < 0 || targetYear > 9999) {
    throw new RangeError(`Año resultante fuera de rango (${targetYear}).`);
  }

  const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return `${pad4(targetYear)}-${pad2(targetMonth)}-${pad2(targetDay)}`;
}

/**
 * Devuelve el timestamp ISO del final del día colombiano (23:59:59.999-05:00)
 * correspondiente a la fecha YYYY-MM-DD indicada.
 */
export function endOfBogotaDayIso(ymd: string): string {
  const { year, month, day } = parseYmdParts(ymd);
  return `${pad4(year)}-${pad2(month)}-${pad2(day)}T23:59:59.999${BOGOTA_UTC_OFFSET}`;
}

/**
 * Calcula la diferencia exacta en días calendario entre dos fechas YYYY-MM-DD (end - start).
 * Positivo si `end` es posterior a `start`, 0 si son iguales, negativo si `end` es anterior.
 */
export function diffBogotaDays(start: string, end: string): number {
  const s = parseYmdParts(start);
  const e = parseYmdParts(end);
  const startUtc = Date.UTC(s.year, s.month - 1, s.day);
  const endUtc = Date.UTC(e.year, e.month - 1, e.day);
  return Math.round((endUtc - startUtc) / MS_PER_DAY);
}

/**
 * Indica si una fecha YYYY-MM-DD es inválida o estrictamente anterior a hoy en America/Bogota.
 */
export function isPastBogotaDate(dateIso: string, now: Date = new Date()): boolean {
  if (!isValidBogotaDate(dateIso)) return true;
  return dateIso < getBogotaTodayIso(now);
}

/**
 * Resuelve el instante de vencimiento de `discount_until`:
 * - Si llega como YYYY-MM-DD, vence al final del día colombiano (23:59:59.999-05:00).
 * - Si llega como timestamp ISO, conserva ese instante exacto.
 */
export function getBogotaDiscountExpiryDate(
  discountUntil: string | null | undefined
): Date | null {
  if (!discountUntil || typeof discountUntil !== "string") return null;
  const trimmed = discountUntil.trim();
  if (!trimmed) return null;

  if (YMD_PATTERN.test(trimmed)) {
    if (!isValidBogotaDate(trimmed)) return null;
    return new Date(endOfBogotaDayIso(trimmed));
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Determina si un descuento de inmueble está vigente en el instante `now`
 * respetando la zona horaria America/Bogota.
 */
export function isBogotaDiscountActive(
  discountPercent: number | null | undefined,
  discountUntil: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!discountPercent || discountPercent <= 0) return false;
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return false;
  if (discountUntil == null || discountUntil.trim() === "") return true;

  const expiry = getBogotaDiscountExpiryDate(discountUntil);
  if (!expiry) return false;
  return now.getTime() <= expiry.getTime();
}

/**
 * Construye una instancia Date anclada al día calendario colombiano (year, month, day)
 * en horario local del navegador para renderizado de eventos all-day en react-big-calendar
 * sin desplazamientos visuales aunque el equipo del usuario use otra zona horaria.
 */
export function toBogotaCalendarDate(input: string | Date): Date {
  const ymd = toBogotaDateIso(input);
  if (!ymd) {
    throw new RangeError("Fecha inválida para calendario.");
  }
  const { year, month, day } = parseYmdParts(ymd);
  return new Date(year, month - 1, day);
}

/**
 * Formatea una fecha/hora siempre en zona horaria America/Bogota.
 */
export function formatBogotaDateTime(
  input: string | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" }
): string {
  if (!input) return "No disponible";
  let d: Date;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return "No disponible";
    if (YMD_PATTERN.test(trimmed)) {
      if (!isValidBogotaDate(trimmed)) return "No disponible";
      d = parseBogotaDate(trimmed);
    } else {
      d = new Date(trimmed);
    }
  } else {
    d = input;
  }
  if (Number.isNaN(d.getTime())) return "No disponible";
  return d.toLocaleString("es-CO", { ...options, timeZone: BOGOTA_TIMEZONE });
}
