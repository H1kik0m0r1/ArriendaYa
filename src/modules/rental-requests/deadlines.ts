import { formatBogotaDateTime } from "@/lib/date/bogota";
import type { RentalRequest, RequestStatus } from "./types";

export const FINAL_REQUEST_STATUSES: readonly RequestStatus[] = [
  "accepted",
  "rejected",
  "expired",
  "property_rented",
];

export const FILTER1_STATUSES: readonly RequestStatus[] = ["pending"];

/** Orden prioritario dentro de Filtro 2: primero returned, luego first_accepted y docs_submitted. */
export const FILTER2_ORDERED_STATUSES: readonly RequestStatus[] = [
  "returned",
  "first_accepted",
  "docs_submitted",
];

export function isFinalRequestStatus(status: RequestStatus | string): boolean {
  return (FINAL_REQUEST_STATUSES as readonly string[]).includes(status);
}

export function getActiveRequestDeadline(req: RentalRequest): {
  label: string;
  deadlineIso: string | null;
} | null {
  if (req.status === "pending") {
    return {
      label: "Plazo Filtro 1 (respuesta del propietario)",
      deadlineIso: req.first_deadline || null,
    };
  }
  if (req.status === "first_accepted" || req.status === "returned") {
    return {
      label:
        req.status === "returned"
          ? "Plazo Filtro 2 (reenvío de correcciones)"
          : "Plazo Filtro 2 (entrega de documentos)",
      deadlineIso: req.second_deadline || req.first_deadline || null,
    };
  }
  if (req.status === "docs_submitted") {
    return {
      label: "Plazo Filtro 2 (decisión final del propietario)",
      deadlineIso: req.second_deadline || req.first_deadline || null,
    };
  }
  return null;
}

export function getRemainingTimeInfo(deadlineIso: string | null | undefined): {
  text: string;
  formattedDate: string;
  isUrgent: boolean;
  isExpired: boolean;
} {
  if (!deadlineIso) {
    return {
      text: "Sin fecha límite",
      formattedDate: "No disponible",
      isUrgent: false,
      isExpired: false,
    };
  }

  const parsed = new Date(deadlineIso);
  if (Number.isNaN(parsed.getTime())) {
    return {
      text: "Fecha inválida",
      formattedDate: "No disponible",
      isUrgent: false,
      isExpired: false,
    };
  }

  const formattedDate = formatBogotaDateTime(parsed);

  const diffMs = parsed.getTime() - Date.now();
  if (diffMs <= 0) {
    return {
      text: "Plazo vencido",
      formattedDate,
      isUrgent: true,
      isExpired: true,
    };
  }

  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  let text = "";
  if (days >= 1) {
    text = `${days} d ${hours} h restantes`;
  } else if (hours >= 1) {
    text = `${hours} h ${minutes} min restantes`;
  } else {
    text = `${Math.max(minutes, 1)} min restantes`;
  }

  return {
    text,
    formattedDate,
    isUrgent: diffMs <= 24 * 60 * 60 * 1000,
    isExpired: false,
  };
}

function compareDeadlineAsc(aIso: string | null | undefined, bIso: string | null | undefined): number {
  const aMs = aIso ? new Date(aIso).getTime() : Number.MAX_SAFE_INTEGER;
  const bMs = bIso ? new Date(bIso).getTime() : Number.MAX_SAFE_INTEGER;
  return (Number.isNaN(aMs) ? Number.MAX_SAFE_INTEGER : aMs) - (Number.isNaN(bMs) ? Number.MAX_SAFE_INTEGER : bMs);
}

export function partitionRequestsByStage(requests: RentalRequest[]): {
  filter1: RentalRequest[];
  filter2: RentalRequest[];
  filter2Returned: RentalRequest[];
  filter2ActiveRest: RentalRequest[];
  finalized: RentalRequest[];
} {
  const filter1 = requests
    .filter((r) => r.status === "pending")
    .sort((a, b) => compareDeadlineAsc(a.first_deadline, b.first_deadline));

  const filter2Returned = requests
    .filter((r) => r.status === "returned")
    .sort((a, b) => compareDeadlineAsc(a.second_deadline ?? a.first_deadline, b.second_deadline ?? b.first_deadline));

  const filter2FirstAccepted = requests
    .filter((r) => r.status === "first_accepted")
    .sort((a, b) => compareDeadlineAsc(a.second_deadline ?? a.first_deadline, b.second_deadline ?? b.first_deadline));

  const filter2DocsSubmitted = requests
    .filter((r) => r.status === "docs_submitted")
    .sort((a, b) => compareDeadlineAsc(a.second_deadline ?? a.first_deadline, b.second_deadline ?? b.first_deadline));

  const filter2ActiveRest = [...filter2FirstAccepted, ...filter2DocsSubmitted];
  const filter2 = [...filter2Returned, ...filter2ActiveRest];

  const finalized = requests
    .filter((r) => isFinalRequestStatus(r.status))
    .sort((a, b) => String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at)));

  return {
    filter1,
    filter2,
    filter2Returned,
    filter2ActiveRest,
    finalized,
  };
}
