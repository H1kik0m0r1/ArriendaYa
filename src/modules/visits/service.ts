import { isDemoMode } from "@/lib/config/env";
import { endOfBogotaDayIso, parseBogotaDate, toBogotaCalendarDate } from "@/lib/date/bogota";
import { createClient } from "@/lib/supabase/client";
import { getCurrentUserProfile } from "@/modules/auth/repository";
import { apiJsonFetch, errResult, okResult, type ServiceResult } from "@/modules/shared/service-result";
import {
  insertCalendarEventRecord,
  insertPropertyVisit,
  listOwnerCalendarRecords,
  listTenantCalendarRecords,
  updateVisitStatusRecord,
} from "./repository";
import {
  calendarEventSchema,
  scheduleVisitSchema,
  type CalendarEventValues,
  type ScheduleVisitValues,
} from "./schemas";
import type { CalendarDisplayEvent, VisitRecord } from "./types";

interface LocalCalendarFallback {
  title: string;
  start: string;
  end: string;
}

export interface VisitWithProperty extends VisitRecord {
  propertyName: string;
}

function safeBogotaCalendarDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  try {
    return toBogotaCalendarDate(value);
  } catch {
    return null;
  }
}

function readLocalCalendarFallback(key: string): LocalCalendarFallback[] {
  if (!isDemoMode() || typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as LocalCalendarFallback[]) : [];
  } catch {
    return [];
  }
}

export async function schedulePropertyVisit(
  propertyId: string,
  ownerId: string,
  values: ScheduleVisitValues
): Promise<ServiceResult<true>> {
  const parsed = scheduleVisitSchema.safeParse(values);
  if (!parsed.success) {
    return errResult(parsed.error.issues[0]?.message || "Datos de visita inválidos");
  }

  const { user, profile } = await getCurrentUserProfile();
  if (!user) return errResult("UNAUTHENTICATED");
  if (user.id === ownerId) {
    return errResult("No puedes agendar una visita en tu propia propiedad.");
  }
  if (profile?.role && profile.role !== "tenant") {
    return errResult("Solo las cuentas de inquilino pueden agendar visitas.");
  }

  if (!isDemoMode()) {
    const res = await apiJsonFetch<{ visit?: VisitRecord }>("/api/visits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        propertyId,
        name: parsed.data.name,
        phone: parsed.data.phone,
        date: parsed.data.date,
      }),
    });
    if (!res.ok) {
      if (res.status === 401 || res.error === "No autenticado") return errResult("UNAUTHENTICATED");
      return res;
    }
    return okResult(true);
  }

  const { error } = await insertPropertyVisit({
    property_id: propertyId,
    tenant_id: user.id,
    name: parsed.data.name,
    phone: parsed.data.phone,
    date: parsed.data.date,
  });

  if (error) return errResult(error.message);
  return okResult(true);
}

export async function loadOwnerCalendarData(): Promise<{
  events: CalendarDisplayEvent[];
  visits: VisitWithProperty[];
}> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const events: CalendarDisplayEvent[] = [];
  const visitsList: VisitWithProperty[] = [];

  if (user) {
    const { properties, contracts, visits, customEvents } = await listOwnerCalendarRecords(user.id);
    const propById = new Map(properties.map((p) => [p.id, p.name]));

    for (const c of contracts) {
      const propName = propById.get(c.property_id) || "Inmueble";
      const startDate = safeBogotaCalendarDate(c.start_date);
      if (startDate) {
        events.push({ title: `Inicio: ${propName}`, start: startDate, end: startDate, allDay: true });
      }
      const endDate = safeBogotaCalendarDate(c.end_date);
      if (endDate) {
        events.push({ title: `Fin: ${propName}`, start: endDate, end: endDate, allDay: true });
      }
    }

    for (const v of visits) {
      const propName = propById.get(v.property_id) || "Inmueble";
      visitsList.push({ ...v, propertyName: propName });
      const visitDate = safeBogotaCalendarDate(v.date);
      if (!visitDate) continue;
      events.push({
        title: `Visita (${v.status}): ${propName}`,
        start: visitDate,
        end: visitDate,
        allDay: true,
      });
    }

    for (const ce of customEvents) {
      if (!ce.title || !ce.start) continue;
      const startDate = safeBogotaCalendarDate(ce.start);
      if (!startDate) continue;
      const endDate = safeBogotaCalendarDate(ce.end || ce.start) ?? startDate;
      events.push({
        title: ce.title,
        start: startDate,
        end: endDate,
        allDay: true,
      });
    }
  }

  for (const m of readLocalCalendarFallback("arriendaya_maintenance")) {
    const startDate = safeBogotaCalendarDate(m.start);
    if (!startDate) continue;
    const endDate = safeBogotaCalendarDate(m.end || m.start) ?? startDate;
    events.push({ title: m.title, start: startDate, end: endDate, allDay: true });
  }

  return { events, visits: visitsList };
}

export async function loadOwnerCalendarEvents(): Promise<CalendarDisplayEvent[]> {
  const { events } = await loadOwnerCalendarData();
  return events;
}

export async function loadTenantCalendarData(): Promise<{
  events: CalendarDisplayEvent[];
  visits: VisitWithProperty[];
}> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const events: CalendarDisplayEvent[] = [];
  const visitsList: VisitWithProperty[] = [];

  if (user) {
    const { contracts, visits, customEvents } = await listTenantCalendarRecords(user.id);
    const propIds = Array.from(new Set(visits.map((v) => v.property_id).filter(Boolean)));
    const propNameMap = new Map<string, string>();
    if (propIds.length > 0) {
      const { data: props } = await supabase
        .from("properties")
        .select("id, name")
        .in("id", propIds);
      for (const p of (props as Array<{ id: string; name: string }> | null) ?? []) {
        propNameMap.set(p.id, p.name);
      }
    }

    for (const c of contracts) {
      const startDate = safeBogotaCalendarDate(c.start_date);
      if (startDate) {
        events.push({ title: "Inicio de contrato", start: startDate, end: startDate, allDay: true });
      }
      const endDate = safeBogotaCalendarDate(c.end_date);
      if (endDate) {
        events.push({ title: "Fin de contrato", start: endDate, end: endDate, allDay: true });
      }
    }

    for (const v of visits) {
      const propName = propNameMap.get(v.property_id) || "Inmueble";
      visitsList.push({ ...v, propertyName: propName });
      const visitDate = safeBogotaCalendarDate(v.date);
      if (!visitDate) continue;
      events.push({
        title: `Visita (${v.status}): ${propName}`,
        start: visitDate,
        end: visitDate,
        allDay: true,
      });
    }

    for (const ce of customEvents) {
      if (!ce.title || !ce.start) continue;
      const startDate = safeBogotaCalendarDate(ce.start);
      if (!startDate) continue;
      const endDate = safeBogotaCalendarDate(ce.end || ce.start) ?? startDate;
      events.push({
        title: ce.title,
        start: startDate,
        end: endDate,
        allDay: true,
      });
    }
  }

  for (const e of readLocalCalendarFallback("arriendaya_tenant_events")) {
    const startDate = safeBogotaCalendarDate(e.start);
    if (!startDate) continue;
    const endDate = safeBogotaCalendarDate(e.end || e.start) ?? startDate;
    events.push({ title: e.title, start: startDate, end: endDate, allDay: true });
  }

  return { events, visits: visitsList };
}

export async function loadTenantCalendarEvents(): Promise<CalendarDisplayEvent[]> {
  const { events } = await loadTenantCalendarData();
  return events;
}

export async function updateVisitStatus(
  visitId: string,
  status: "aprobada" | "rechazada" | "reprogramada" | "completada" | "cancelada",
  date?: string
): Promise<ServiceResult<VisitRecord>> {
  if (!isDemoMode()) {
    const res = await apiJsonFetch<{ visit?: VisitRecord }>(`/api/visits/${visitId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(date ? { status, date } : { status }),
    });
    if (!res.ok) return res;
    if (!res.data.visit) {
      return errResult("No se recibió la visita actualizada");
    }
    return okResult(res.data.visit);
  }

  const { data, error } = await updateVisitStatusRecord(visitId, status);
  if (error || !data) {
    return errResult(error?.message || "No se pudo actualizar el estado de la visita");
  }
  return okResult(data as VisitRecord);
}

export async function createCalendarEvent(
  values: CalendarEventValues,
  eventType: "maintenance" | "personal"
): Promise<ServiceResult<CalendarDisplayEvent>> {
  const parsed = calendarEventSchema.safeParse(values);
  if (!parsed.success) {
    return errResult(parsed.error.issues[0]?.message || "Datos del evento inválidos");
  }

  if (!isDemoMode()) {
    const res = await apiJsonFetch("/api/calendar-events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...parsed.data, type: eventType }),
    });
    if (!res.ok) return res;
    return okResult({
      title: parsed.data.title,
      start: toBogotaCalendarDate(parsed.data.start),
      end: toBogotaCalendarDate(parsed.data.end),
      allDay: true,
    });
  }

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return errResult("No autenticado");

  const { error } = await insertCalendarEventRecord({
    user_id: user.id,
    type: eventType,
    title: parsed.data.title,
    start: parseBogotaDate(parsed.data.start).toISOString(),
    end: endOfBogotaDayIso(parsed.data.end),
  });

  if (error) return errResult(error.message);

  return okResult({
    title: parsed.data.title,
    start: toBogotaCalendarDate(parsed.data.start),
    end: toBogotaCalendarDate(parsed.data.end),
    allDay: true,
  });
}
