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
import { ownerVerificationReviewSchema } from "@/modules/admin/schemas";

export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ userId: string }> }
) {
  const guard = await requireAdminService();
  if (!guard.ok) return guard.response;
  const {
    ctx: { user },
    admin,
  } = guard;
  const { userId } = await ctx.params;

  const invalidId = validateUuidParam(userId, "Identificador de propietario inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(request, ownerVerificationReviewSchema, "Datos inválidos");
  if (!parsed.ok) return parsed.response;

  const { data: targetProfile } = await admin
    .from("profiles")
    .select("id, role, email")
    .eq("id", userId)
    .maybeSingle();

  if (!targetProfile || targetProfile.role !== "owner") {
    return apiError("Propietario no encontrado para verificación", 404);
  }

  const nowIso = new Date().toISOString();
  const fullPayload = {
    user_id: userId,
    status: parsed.data.status,
    email_verified: parsed.data.email_verified ?? parsed.data.status === "verificado",
    phone_verified: parsed.data.phone_verified ?? parsed.data.status === "verificado",
    notes: parsed.data.notes || null,
    reviewed_by: user.id,
    reviewed_at: nowIso,
  };

  let { error } = await admin
    .from("owner_verifications")
    .upsert(fullPayload, { onConflict: "user_id" });

  if (error && isMissingColumnError(error)) {
    const legacyRes = await admin.from("owner_verifications").upsert(
      {
        user_id: userId,
        status: parsed.data.status,
        email_verified: fullPayload.email_verified,
        phone_verified: fullPayload.phone_verified,
      },
      { onConflict: "user_id" }
    );
    error = legacyRes.error;
  }

  if (error) {
    return supabaseErrorResponse(error, "No se pudo actualizar la verificación del propietario");
  }

  await Promise.all([
    recordAuditEvent({
      actorId: user.id,
      action: "admin.owner_verification_updated",
      entity: "owner_verifications",
      targetType: "owner",
      targetId: userId,
      result: "success",
      details: {
        status: parsed.data.status,
        email_verified: fullPayload.email_verified,
        phone_verified: fullPayload.phone_verified,
      },
    }),
    insertServerNotifications([
      {
        user_id: userId,
        type: "owner_verification",
        title: `Verificación de propietario: ${parsed.data.status}`,
        message:
          parsed.data.notes ||
          `Tu estado de verificación fue actualizado a "${parsed.data.status}" por administración.`,
        link: "/profile",
      },
    ]),
  ]);

  return apiOk({ ok: true });
}
