import { requireApiAuth } from "@/lib/auth/server-guard";
import {
  apiError,
  apiOk,
  parseJsonBody,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";
import {
  hasServerNotificationCapability,
  insertServerNotifications,
} from "@/lib/notifications/server-notify";
import { BLOCKING_CONTRACT_STATUSES } from "@/modules/contracts/types";
import {
  buildPropertyUpdateRecord,
  findChangedContractLockedFields,
  MIN_PHOTOS_TO_PUBLISH,
  patchPropertyStatusSchema,
  updatePropertyPayloadSchema,
} from "@/modules/properties/payload";

export async function PUT(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de propiedad inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(
    request,
    updatePropertyPayloadSchema,
    "Datos inválidos del inmueble"
  );
  if (!parsed.ok) return parsed.response;

  const { data: prop } = await supabase
    .from("properties")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!prop) return apiError("Propiedad no encontrada", 404);
  if (prop.owner_id !== user.id && profile.role !== "admin") {
    return apiError("No autorizado para editar esta propiedad", 403);
  }

  const updateRecord = buildPropertyUpdateRecord(parsed.data);

  const { data: blockingContracts } = await supabase
    .from("contracts")
    .select("id, status")
    .eq("property_id", id)
    .in("status", [...BLOCKING_CONTRACT_STATUSES])
    .limit(1);

  if (blockingContracts && blockingContracts.length > 0) {
    const changedLocked = findChangedContractLockedFields(
      prop as Record<string, unknown>,
      updateRecord as Record<string, unknown>
    );
    if (changedLocked.length > 0) {
      return apiError(
        "No puedes modificar datos contractuales del inmueble (precio, ubicación, capacidad, modalidad o condiciones) mientras exista un contrato vigente o en proceso de firma.",
        409,
        { lockedFields: changedLocked }
      );
    }
  }

  const { error } = await supabase
    .from("properties")
    .update(updateRecord)
    .eq("id", id);

  if (error) {
    return supabaseErrorResponse(error, "No se pudo actualizar el inmueble");
  }

  return apiOk({ ok: true });
}

export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de propiedad inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(
    request,
    patchPropertyStatusSchema,
    "Estado de inmueble inválido"
  );
  if (!parsed.ok) return parsed.response;

  const { data: prop } = await supabase
    .from("properties")
    .select("id, owner_id, status, moderation_status")
    .eq("id", id)
    .maybeSingle();

  if (!prop) return apiError("Propiedad no encontrada", 404);

  const propRecord = prop as Record<string, unknown>;
  if (propRecord.owner_id !== user.id && profile.role !== "admin") {
    return apiError("No autorizado para modificar esta propiedad", 403);
  }

  const { data: blockingContracts } = await supabase
    .from("contracts")
    .select("id, status")
    .eq("property_id", id)
    .in("status", [...BLOCKING_CONTRACT_STATUSES])
    .limit(1);

  if (
    blockingContracts &&
    blockingContracts.length > 0 &&
    parsed.data.status !== propRecord.status
  ) {
    return apiError(
      "No puedes cambiar el estado del inmueble mientras tenga un contrato vigente o en proceso de firma.",
      409
    );
  }

  const moderationStatus =
    typeof propRecord.moderation_status === "string" ? propRecord.moderation_status : "active";
  if (parsed.data.status === "published" && moderationStatus !== "active") {
    return apiError(
      "Este inmueble tiene una medida administrativa vigente y no puede publicarse hasta ser restaurado.",
      409
    );
  }

  if (parsed.data.status === "published" && propRecord.status !== "published") {
    const { count } = await supabase
      .from("property_images")
      .select("id", { count: "exact", head: true })
      .eq("property_id", id);

    if ((count ?? 0) < MIN_PHOTOS_TO_PUBLISH) {
      return apiError(
        `Se requieren al menos ${MIN_PHOTOS_TO_PUBLISH} fotografías para publicar este inmueble (actualmente tiene ${count ?? 0}).`,
        400
      );
    }
  }

  const { error } = await supabase
    .from("properties")
    .update({ status: parsed.data.status })
    .eq("id", id);

  if (error) {
    return supabaseErrorResponse(error, "No se pudo cambiar el estado del inmueble");
  }

  return apiOk({ ok: true, status: parsed.data.status });
}

export async function DELETE(
  _request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de propiedad inválido");
  if (invalidId) return invalidId;

  const { data: prop } = await supabase
    .from("properties")
    .select("id, owner_id, name")
    .eq("id", id)
    .maybeSingle();

  if (!prop) return apiError("Propiedad no encontrada", 404);
  if (prop.owner_id !== user.id && profile.role !== "admin") {
    return apiError("No autorizado para eliminar esta propiedad", 403);
  }

  const { data: blockingContracts } = await supabase
    .from("contracts")
    .select("id")
    .eq("property_id", id)
    .in("status", [...BLOCKING_CONTRACT_STATUSES])
    .limit(1);

  if (blockingContracts && blockingContracts.length > 0) {
    return apiError(
      "No se puede eliminar una propiedad con contratos vigentes o en firma.",
      409
    );
  }

  const { data: reqs } = await supabase
    .from("rental_requests")
    .select("tenant_id")
    .eq("property_id", id);

  const uniqueTenants = Array.from(
    new Set(((reqs as Array<{ tenant_id: string }> | null) ?? []).map((r) => r.tenant_id))
  );

  if (uniqueTenants.length > 0 && !hasServerNotificationCapability()) {
    return apiError(
      "Falta SUPABASE_SERVICE_ROLE_KEY para notificar a los solicitantes al retirar la propiedad.",
      503
    );
  }

  const { error: delErr } = await supabase.from("properties").delete().eq("id", id);
  if (delErr) {
    return supabaseErrorResponse(delErr, "No se pudo eliminar la propiedad");
  }

  if (uniqueTenants.length > 0) {
    const notifRes = await insertServerNotifications(
      uniqueTenants.map((tenantId) => ({
        user_id: tenantId,
        type: "property_removed",
        title: "Propiedad retirada",
        message: `La propiedad "${prop.name || "Inmueble"}" ya no se puede solicitar porque ha sido retirada.`,
        link: "/",
      }))
    );
    if (!notifRes.ok) {
      return apiError(
        `Propiedad eliminada, pero falló el envío de notificaciones: ${notifRes.error}`,
        502
      );
    }
  }

  return apiOk({ ok: true });
}
