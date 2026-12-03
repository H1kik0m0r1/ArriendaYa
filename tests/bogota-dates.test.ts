import test from "node:test";
import assert from "node:assert/strict";
import {
  BOGOTA_TIMEZONE,
  addMonthsBogota,
  diffBogotaDays,
  endOfBogotaDayIso,
  formatBogotaDate,
  formatBogotaDateTime,
  getBogotaDiscountExpiryDate,
  getBogotaTodayIso,
  isBogotaDiscountActive,
  isPastBogotaDate,
  isValidBogotaDate,
  parseBogotaDate,
  toBogotaCalendarDate,
  toBogotaDateIso,
} from "@/lib/date/bogota";
import { contractTermsSchema } from "@/modules/contracts/schemas";
import { scheduleVisitSchema, calendarEventSchema } from "@/modules/visits/schemas";
import {
  buildPropertyUpdateRecord,
  updatePropertyPayloadSchema,
} from "@/modules/properties/payload";

// ---------------------------------------------------------------------------
// A. Fechas cercanas a medianoche en Colombia (19:00, 21:00, 23:59 COT vs UTC)
// ---------------------------------------------------------------------------
test("A. Medianoche Colombia: 19:00, 21:00 y 23:59 COT conservan el día colombiano sin desplazamiento UTC", () => {
  // En UTC, 19:00 COT del 2026-04-15 ya es 2026-04-16T00:00:00Z
  const at1900Cot = new Date("2026-04-15T19:00:00.000-05:00");
  const at2100Cot = new Date("2026-04-15T21:00:00.000-05:00");
  const at2359Cot = new Date("2026-04-15T23:59:59.999-05:00");
  const atNextMidnightCot = new Date("2026-04-16T00:00:00.000-05:00");

  assert.equal(at1900Cot.toISOString(), "2026-04-16T00:00:00.000Z");
  assert.equal(at2100Cot.toISOString(), "2026-04-16T02:00:00.000Z");
  assert.equal(at2359Cot.toISOString(), "2026-04-16T04:59:59.999Z");
  assert.equal(atNextMidnightCot.toISOString(), "2026-04-16T05:00:00.000Z");

  // getBogotaTodayIso debe devolver 2026-04-15 en los tres horarios nocturnos COT
  assert.equal(getBogotaTodayIso(at1900Cot), "2026-04-15");
  assert.equal(getBogotaTodayIso(at2100Cot), "2026-04-15");
  assert.equal(getBogotaTodayIso(at2359Cot), "2026-04-15");
  assert.equal(getBogotaTodayIso(atNextMidnightCot), "2026-04-16");

  // Formateo visual sin desplazamiento de día
  assert.equal(formatBogotaDate(at1900Cot), "15/04/2026");
  assert.equal(formatBogotaDate(at2100Cot), "15/04/2026");
  assert.equal(formatBogotaDate(at2359Cot), "15/04/2026");
  assert.equal(formatBogotaDate(atNextMidnightCot), "16/04/2026");

  // Fecha calendario pura YYYY-MM-DD nunca retrocede al día anterior
  const parsed = parseBogotaDate("2026-04-15");
  assert.equal(parsed.toISOString(), "2026-04-15T05:00:00.000Z");
  assert.equal(getBogotaTodayIso(parsed), "2026-04-15");
  assert.equal(formatBogotaDate("2026-04-15"), "15/04/2026");
  assert.equal(toBogotaDateIso("2026-04-15"), "2026-04-15");

  // Evento de calendario anclado al día exacto colombiano
  const cal19 = toBogotaCalendarDate(at1900Cot);
  const cal2359 = toBogotaCalendarDate(at2359Cot);
  const calYmd = toBogotaCalendarDate("2026-04-15");
  for (const d of [cal19, cal2359, calYmd]) {
    assert.equal(d.getFullYear(), 2026);
    assert.equal(d.getMonth(), 3); // abril (0-indexado)
    assert.equal(d.getDate(), 15);
  }

  // isPastBogotaDate a las 23:59 COT del 2026-04-15 todavía considera 2026-04-15 como hoy (no pasado)
  assert.equal(isPastBogotaDate("2026-04-15", at2359Cot), false);
  assert.equal(isPastBogotaDate("2026-04-14", at2359Cot), true);
  assert.equal(isPastBogotaDate("2026-04-15", atNextMidnightCot), true);
});

// ---------------------------------------------------------------------------
// B. Años bisiestos
// ---------------------------------------------------------------------------
test("B. Años bisiestos: 2024-02-29 + 12 meses = 2025-02-28 y formateo preservado", () => {
  assert.equal(BOGOTA_TIMEZONE, "America/Bogota");
  assert.equal(isValidBogotaDate("2024-02-29"), true);
  assert.equal(isValidBogotaDate("2025-02-29"), false);
  assert.equal(isValidBogotaDate("2026-02-29"), false);
  assert.equal(isValidBogotaDate("2000-02-29"), true);
  assert.equal(isValidBogotaDate("1900-02-29"), false);

  assert.equal(addMonthsBogota("2024-02-29", 12), "2025-02-28");
  assert.equal(addMonthsBogota("2024-02-29", 24), "2026-02-28");
  assert.equal(addMonthsBogota("2024-02-29", 48), "2028-02-29");

  assert.equal(parseBogotaDate("2024-02-29").toISOString(), "2024-02-29T05:00:00.000Z");
  assert.equal(formatBogotaDate("2024-02-29"), "29/02/2024");
  assert.match(formatBogotaDateTime("2024-02-29"), /29/);
});

// ---------------------------------------------------------------------------
// C. Fin de mes (ajuste al último día válido del mes destino)
// ---------------------------------------------------------------------------
test("C. Fin de mes: ajuste determinista cuando el mes destino no tiene el día original", () => {
  assert.equal(addMonthsBogota("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonthsBogota("2026-03-31", 1), "2026-04-30");
  assert.equal(addMonthsBogota("2024-01-31", 1), "2024-02-29");
  assert.equal(addMonthsBogota("2026-05-31", 1), "2026-06-30");
  assert.equal(addMonthsBogota("2026-08-31", 1), "2026-09-30");
  assert.equal(addMonthsBogota("2025-12-31", 2), "2026-02-28");
  assert.equal(addMonthsBogota("2026-03-31", -1), "2026-02-28");
  assert.equal(addMonthsBogota("2026-01-31", 0), "2026-01-31");
});

// ---------------------------------------------------------------------------
// D. Descuentos (vigencia durante todo el día colombiano y expiración exacta)
// ---------------------------------------------------------------------------
test("D. Descuentos: vigente todo el día colombiano y vencido a las 00:00 COT del día siguiente", () => {
  const endIso = endOfBogotaDayIso("2026-04-15");
  assert.equal(endIso, "2026-04-15T23:59:59.999-05:00");
  assert.equal(new Date(endIso).toISOString(), "2026-04-16T04:59:59.999Z");

  const startOfDayCot = new Date("2026-04-15T00:00:00.000-05:00");
  const evening1900Cot = new Date("2026-04-15T19:00:00.000-05:00"); // 2026-04-16T00:00:00Z
  const lastMsCot = new Date("2026-04-15T23:59:59.999-05:00"); // 2026-04-16T04:59:59.999Z
  const nextDayStartCot = new Date("2026-04-16T00:00:00.000-05:00"); // 2026-04-16T05:00:00.000Z

  // Evaluado con timestamp normalizado (como se guarda en PostgreSQL timestamptz)
  const storedFromPostgresUtc = "2026-04-16T04:59:59.999+00:00";
  assert.equal(isBogotaDiscountActive(15, endIso, startOfDayCot), true);
  assert.equal(isBogotaDiscountActive(15, endIso, evening1900Cot), true);
  assert.equal(isBogotaDiscountActive(15, endIso, lastMsCot), true);
  assert.equal(isBogotaDiscountActive(15, endIso, nextDayStartCot), false);

  assert.equal(isBogotaDiscountActive(15, storedFromPostgresUtc, evening1900Cot), true);
  assert.equal(isBogotaDiscountActive(15, storedFromPostgresUtc, lastMsCot), true);
  assert.equal(isBogotaDiscountActive(15, storedFromPostgresUtc, nextDayStartCot), false);

  // Evaluado directamente con YYYY-MM-DD (sin desplazamiento UTC)
  assert.equal(isBogotaDiscountActive(15, "2026-04-15", evening1900Cot), true);
  assert.equal(isBogotaDiscountActive(15, "2026-04-15", lastMsCot), true);
  assert.equal(isBogotaDiscountActive(15, "2026-04-15", nextDayStartCot), false);

  // Sin porcentaje de descuento nunca está activo; sin fecha límite sí está activo
  assert.equal(isBogotaDiscountActive(0, endIso, startOfDayCot), false);
  assert.equal(isBogotaDiscountActive(10, null, nextDayStartCot), true);

  // Round-trip para formulario de edición (<input type="date">): no salta al día siguiente
  assert.equal(toBogotaDateIso(storedFromPostgresUtc), "2026-04-15");
  assert.equal(formatBogotaDate(storedFromPostgresUtc), "15/04/2026");

  const expiryDate = getBogotaDiscountExpiryDate("2026-04-15");
  assert.ok(expiryDate);
  assert.equal(expiryDate.toISOString(), "2026-04-16T04:59:59.999Z");

  // Payload de actualización de inmuebles normaliza discount_until y preserva available_from como date
  const parsedPayload = updatePropertyPayloadSchema.parse({
    name: "Apartamento Chapinero",
    type: "apartamento",
    max_people: 3,
    area_sqm: 65,
    location: "Bogotá",
    rental_type: "vivienda",
    price: 2000000,
    price_period: "mes",
    discount_percent: 10,
    discount_until: "2026-04-15",
    available_from: "2026-05-01",
  });
  const record = buildPropertyUpdateRecord(parsedPayload);
  assert.equal(record.discount_until, "2026-04-15T23:59:59.999-05:00");
  assert.equal(record.available_from, "2026-05-01");
});

// ---------------------------------------------------------------------------
// E. Diferencia de días (consecutivas, mes, año, igualdad y febrero bisiesto)
// ---------------------------------------------------------------------------
test("E. Diferencia de días: consecutivas, cambio de mes, cambio de año, igualdad y bisiesto", () => {
  // Fechas consecutivas
  assert.equal(diffBogotaDays("2026-04-15", "2026-04-16"), 1);
  assert.equal(diffBogotaDays("2026-04-16", "2026-04-15"), -1);

  // Cambio de mes
  assert.equal(diffBogotaDays("2026-01-31", "2026-02-01"), 1);
  assert.equal(diffBogotaDays("2026-04-30", "2026-05-01"), 1);
  assert.equal(diffBogotaDays("2026-01-31", "2026-03-01"), 29);

  // Cambio de año
  assert.equal(diffBogotaDays("2025-12-31", "2026-01-01"), 1);
  assert.equal(diffBogotaDays("2025-01-01", "2026-01-01"), 365);

  // Fecha igual a fecha
  assert.equal(diffBogotaDays("2026-04-15", "2026-04-15"), 0);
  assert.equal(diffBogotaDays("2024-02-29", "2024-02-29"), 0);

  // Febrero de año bisiesto vs año común
  assert.equal(diffBogotaDays("2024-02-28", "2024-03-01"), 2);
  assert.equal(diffBogotaDays("2025-02-28", "2025-03-01"), 1);
  assert.equal(diffBogotaDays("2024-01-01", "2025-01-01"), 366);

  // Umbrales exactos de recordatorios (30 días y 7 días)
  assert.equal(diffBogotaDays("2026-04-01", "2026-05-01"), 30);
  assert.equal(diffBogotaDays("2026-04-24", "2026-05-01"), 7);
});

// ---------------------------------------------------------------------------
// F. Entradas inválidas
// ---------------------------------------------------------------------------
test("F. Entradas inválidas: mal formadas, inexistentes, meses fuera de rango y nulos/indefinidos", () => {
  const invalidDates: unknown[] = [
    "",
    "   ",
    "2026/04/15",
    "15-04-2026",
    "2026-4-5",
    "2026-04-15T00:00:00Z",
    "no-es-fecha",
    "2026-00-10",
    "2026-13-01",
    "2026-99-01",
    "2026-02-00",
    "2026-02-29",
    "2026-02-30",
    "2026-04-31",
    "2026-06-31",
    "2026-11-31",
    null,
    undefined,
    12345,
  ];

  for (const bad of invalidDates) {
    assert.equal(isValidBogotaDate(bad), false, `Esperaba inválida: ${String(bad)}`);
    assert.throws(() => parseBogotaDate(bad as string), RangeError);
    assert.throws(() => addMonthsBogota(bad as string, 1), RangeError);
    assert.throws(() => endOfBogotaDayIso(bad as string), RangeError);
    assert.throws(() => diffBogotaDays(bad as string, "2026-04-15"), RangeError);
    assert.throws(() => diffBogotaDays("2026-04-15", bad as string), RangeError);
  }

  // Meses inválidos en addMonthsBogota
  assert.throws(() => addMonthsBogota("2026-01-15", Number.NaN), RangeError);
  assert.throws(() => addMonthsBogota("2026-01-15", Number.POSITIVE_INFINITY), RangeError);
  assert.throws(() => addMonthsBogota("2026-01-15", 1.5), RangeError);
  assert.throws(() => addMonthsBogota("2026-01-15", null as unknown as number), RangeError);

  // formatBogotaDate degrada con seguridad a "No disponible" en entradas nulas o inválidas
  assert.equal(formatBogotaDate(null), "No disponible");
  assert.equal(formatBogotaDate(undefined), "No disponible");
  assert.equal(formatBogotaDate(""), "No disponible");
  assert.equal(formatBogotaDate("2026-02-30"), "No disponible");
  assert.equal(formatBogotaDate("2026-13-01"), "No disponible");
  assert.equal(formatBogotaDate("invalida"), "No disponible");
  assert.equal(isBogotaDiscountActive(20, "fecha-invalida"), false);
  assert.equal(toBogotaDateIso("2026-02-30"), null);

  // Validadores Zod rechazan fechas calendario inexistentes (ej.: 2026-02-31)
  assert.equal(
    contractTermsSchema.safeParse({
      terms: "Cláusulas válidas de contrato de arrendamiento urbano.",
      startDate: "2026-02-30",
      endDate: "2027-02-28",
    }).success,
    false
  );
  assert.equal(
    scheduleVisitSchema.safeParse({
      name: "Laura Gómez",
      phone: "3001234567",
      date: "2099-02-30",
    }).success,
    false
  );
  assert.equal(
    calendarEventSchema.safeParse({
      title: "Mantenimiento",
      start: "2099-04-31",
      end: "2099-05-01",
    }).success,
    false
  );
});
