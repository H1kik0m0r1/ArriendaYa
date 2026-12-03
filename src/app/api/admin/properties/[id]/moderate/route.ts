import { isMissingColumnError, requireAdminService } from "@/lib/admin/server-helpers";
import {
  apiError,
  apiOk,
  parseJsonBody,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";
import { recordAuditEvent } from "@/lib/audit/server-audit";
import { insertServerNotifications } from "@/lib/notifications/server-notify";
import { propertyModerationSchema } from "@/modules/admin/schemas";

export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const guard = await requireAdminService();
  if (!guard.ok) return guard.response;
  const {
    ctx: { user },
    admin,
  } = guard;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de inmueble inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(request, propertyModerationSchema, "Datos inválidos");
  if (!parsed.ok) return parsed.response;

  const { data: propRaw, error: propErr } = await admin
    .from("properties")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (propErr) {
    return supabaseErrorResponse(propErr, "No se pudo consultar el inmueble");
  }
  if (!propRaw) {
    return apiError("Inmueble no encontrado", 404);
  }

  const prop = propRaw as Record<string, unknown>;
  const propName = String(prop.name || "Inmueble");
  const ownerId = String(prop.owner_id);
  const realStatus = String(prop.status || "");

  const nextModerationStatus =
    parsed.data.action === "pause"
      ? "paused_by_admin"
      : parsed.data.action === "suspend"
      ? "suspended"
      : "active";

  const isRestoring = parsed.data.action === "restore";
  const reason = isRestoring ? null : (parsed.data.reason || "").trim();

  // Nunca modificamos `status` ni contratos: solo campos de moderacion administrativa
  const { error: updateErr } = await admin
    .from("properties")
    .update({
      moderation_status: nextModerationStatus,
      moderation_reason: reason,
      moderated_at: isRestoring ? null : new Date().toISOString(),
      moderated_by: isRestoring ? null : user.id,
    })
    .eq("id", id);

  if (updateErr) {
    if (isMissingColumnError(updateErr)) {
      return apiError(
        "Falta ejecutar la migración 0006_admin_panel.sql en Supabase para moderar inmuebles.",
        409
      );
    }
    return supabaseErrorResponse(updateErr, "No se pudo actualizar la moderación del inmueble");
  }

  await Promise.all([
    recordAuditEvent({
      actorId: user.id,
      action: `admin.property_${parsed.data.action}`,
      entity: "properties",
      targetType: "property",
      targetId: id,
      result: "success",
      details: {
        property_name: propName,
        owner_id: ownerId,
        preserved_status: realStatus,
        moderation_status: nextModerationStatus,
        reason,
      },
    }),
    insertServerNotifications([
      {
        user_id: ownerId,
        type: "property_moderation",
        title: isRestoring
          ? `Inmueble restaurado: ${propName}`
          : `Inmueble ${parsed.data.action === "pause" ? "pausado" : "suspendido"} por administración`,
        message: isRestoring
          ? `El inmueble "${propName}" vuelve a estar habilitado para el catálogo público.`
          : `El inmueble "${propName}" fue ocultado del catálogo público sin afectar contratos ni historial. Motivo: ${reason}`,
        link: "/owner/properties",
      },
    ]),
  ]);

  return apiOk({ ok: true, moderation_status: nextModerationStatus });
}
