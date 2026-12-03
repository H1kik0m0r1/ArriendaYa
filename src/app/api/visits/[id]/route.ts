import { requireApiAuth } from "@/lib/auth/server-guard";
import {
  apiError,
  apiOk,
  parseJsonBody,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";
import { insertServerNotifications } from "@/lib/notifications/server-notify";
import { visitStatusPatchSchema } from "@/modules/visits/schemas";

const FINAL_VISIT_STATUSES = new Set(["cancelada", "rechazada", "completada"]);
const TENANT_CANCELABLE_STATUSES = new Set(["solicitada", "aprobada", "reprogramada"]);

const VISIT_STATUS_LABELS: Record<string, string> = {
  aprobada: "aprobada",
  rechazada: "rechazada",
  reprogramada: "reprogramada",
  completada: "completada",
  cancelada: "cancelada",
};

export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner", "tenant"]);
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de visita inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(request, visitStatusPatchSchema, "Datos de visita inválidos");
  if (!parsed.ok) return parsed.response;

  const { data: visitRow } = await supabase
    .from("visits")
    .select("id, property_id, tenant_id, name, phone, date, status, property:properties(id, owner_id, name)")
    .eq("id", id)
    .maybeSingle();

  if (!visitRow) {
    return apiError("Visita no encontrada", 404);
  }

  const propInfo = (Array.isArray(visitRow.property) ? visitRow.property[0] : visitRow.property) as {
    id?: string;
    owner_id?: string;
    name?: string;
  } | null;

  const isOwner = profile.role === "owner" && propInfo?.owner_id === user.id;
  const isTenant = profile.role === "tenant" && visitRow.tenant_id === user.id;

  if (!isOwner && !isTenant) {
    return apiError("No autorizado para modificar esta visita", 403);
  }

  const currentStatus = String(visitRow.status || "solicitada");
  const nextStatus = parsed.data.status;
  const nextDate = parsed.data.date;

  if (FINAL_VISIT_STATUSES.has(currentStatus)) {
    return apiError(
      `Una visita en estado final (${currentStatus}) no puede modificarse`,
      409
    );
  }

  if (isTenant) {
    if (nextDate !== undefined) {
      return apiError("El inquilino no puede modificar la fecha de la visita", 403);
    }
    if (nextStatus !== "cancelada") {
      return apiError(
        "Un inquilino solo puede cancelar sus visitas; las demás acciones son exclusivas del propietario",
        403
      );
    }
    if (!TENANT_CANCELABLE_STATUSES.has(currentStatus)) {
      return apiError(`La visita en estado ${currentStatus} ya no puede cancelarse`, 409);
    }
  } else {
    if (nextDate !== undefined && nextStatus !== "reprogramada") {
      return apiError("Solo puedes indicar una nueva fecha al reprogramar la visita", 400);
    }
  }

  const dateChanged = nextDate !== undefined && nextDate !== visitRow.date;
  if (currentStatus === nextStatus && !dateChanged) {
    return apiOk({ visit: visitRow, unchanged: true });
  }

  const updatePayload: Record<string, string> = { status: nextStatus };
  if (isOwner && nextStatus === "reprogramada" && nextDate) {
    updatePayload.date = nextDate;
  }

  const { data: updated, error } = await supabase
    .from("visits")
    .update(updatePayload)
    .eq("id", id)
    .eq("status", currentStatus)
    .select("*")
    .maybeSingle();

  if (error) {
    return supabaseErrorResponse(error, "No se pudo actualizar el estado de la visita");
  }
  if (!updated) {
    return apiError("La visita cambió de estado antes de procesarse", 409);
  }

  const propName = propInfo?.name || "el inmueble";
  const statusLabel = VISIT_STATUS_LABELS[nextStatus] || nextStatus;

  if (isOwner && visitRow.tenant_id) {
    const dateSuffix =
      nextStatus === "reprogramada" && nextDate ? ` para el ${nextDate}` : "";
    await insertServerNotifications([
      {
        user_id: visitRow.tenant_id,
        type: "visit_status_changed",
        title: `Visita ${statusLabel}`,
        message: `Tu visita a "${propName}" fue marcada como ${statusLabel}${dateSuffix}.`,
        link: "/tenant/calendar",
      },
    ]).catch(() => {});
  } else if (isTenant && propInfo?.owner_id) {
    await insertServerNotifications([
      {
        user_id: propInfo.owner_id,
        type: "visit_cancelled",
        title: "Visita cancelada por el inquilino",
        message: `${visitRow.name || "El solicitante"} canceló la visita programada para "${propName}" (${visitRow.date}).`,
        link: "/owner/calendar",
      },
    ]).catch(() => {});
  }

  return apiOk({ visit: updated });
}
