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
import { userStatusActionSchema } from "@/modules/admin/schemas";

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

  const invalidId = validateUuidParam(id, "Identificador de usuario inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(request, userStatusActionSchema, "Datos inválidos");
  if (!parsed.ok) return parsed.response;

  const { data: targetRaw, error: targetErr } = await admin
    .from("profiles")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (targetErr) {
    return supabaseErrorResponse(targetErr, "No se pudo consultar el usuario");
  }
  if (!targetRaw) {
    return apiError("Usuario no encontrado", 404);
  }

  const target = targetRaw as Record<string, unknown>;
  const targetRole = String(target.role || "");
  const targetEmail = String(target.email || "");

  if (id === user.id) {
    await recordAuditEvent({
      actorId: user.id,
      action: `admin.user_${parsed.data.action}`,
      entity: "profiles",
      targetType: "user",
      targetId: id,
      result: "denied",
      details: { reason: "self_action_blocked" },
    });
    return apiError(
      "Un administrador no puede suspender ni reactivar su propia cuenta.",
      400
    );
  }

  if (parsed.data.action === "suspend" && targetRole === "admin") {
    const { data: otherAdmins } = await admin
      .from("profiles")
      .select("id, suspended_at")
      .eq("role", "admin")
      .neq("id", id);

    const hasAnotherActiveAdmin = ((otherAdmins as Array<Record<string, unknown>> | null) ?? []).some(
      (a) => !a.suspended_at
    );
    if (!hasAnotherActiveAdmin) {
      await recordAuditEvent({
        actorId: user.id,
        action: "admin.user_suspend",
        entity: "profiles",
        targetType: "user",
        targetId: id,
        result: "denied",
        details: { reason: "last_active_admin_protected" },
      });
      return apiError(
        "No se puede suspender al último administrador activo de la plataforma.",
        409
      );
    }
  }

  const isSuspending = parsed.data.action === "suspend";
  const nextSuspendedAt = isSuspending ? new Date().toISOString() : null;
  const nextSuspendedReason = isSuspending ? (parsed.data.reason || "").trim() : null;
  const nextSuspendedBy = isSuspending ? user.id : null;

  // Persistimos en profiles sin tocar `role`
  const { error: updateErr } = await admin
    .from("profiles")
    .update({
      suspended_at: nextSuspendedAt,
      suspended_reason: nextSuspendedReason,
      suspended_by: nextSuspendedBy,
    })
    .eq("id", id);

  if (updateErr) {
    if (isMissingColumnError(updateErr)) {
      return apiError(
        "Falta ejecutar la migración 0006_admin_panel.sql en Supabase para suspender cuentas en base de datos.",
        409
      );
    }
    return supabaseErrorResponse(updateErr, "No se pudo actualizar el estado del usuario");
  }

  // Sincronizar bloqueo/desbloqueo en Supabase Auth
  const { error: authBanErr } = await admin.auth.admin.updateUserById(id, {
    ban_duration: isSuspending ? "876000h" : "none",
  });
  if (authBanErr) {
    // Revertimos profiles si Auth falla para mantener consistencia
    await admin
      .from("profiles")
      .update({
        suspended_at: (target.suspended_at as string | null) ?? null,
        suspended_reason: (target.suspended_reason as string | null) ?? null,
        suspended_by: (target.suspended_by as string | null) ?? null,
      })
      .eq("id", id);

    await recordAuditEvent({
      actorId: user.id,
      action: isSuspending ? "admin.user_suspend" : "admin.user_reactivate",
      entity: "profiles",
      targetType: "user",
      targetId: id,
      result: "error",
      details: { auth_sync_failed: authBanErr.message },
    });
    return apiError("No se pudo sincronizar el estado en Supabase Auth.", 502);
  }

  await Promise.all([
    recordAuditEvent({
      actorId: user.id,
      action: isSuspending ? "admin.user_suspend" : "admin.user_reactivate",
      entity: "profiles",
      targetType: "user",
      targetId: id,
      result: "success",
      details: {
        target_email: targetEmail,
        target_role: targetRole,
        reason: nextSuspendedReason,
      },
    }),
    insertServerNotifications([
      {
        user_id: id,
        type: isSuspending ? "account_suspended" : "account_reactivated",
        title: isSuspending ? "Cuenta suspendida" : "Cuenta reactivada",
        message: isSuspending
          ? `Tu cuenta fue suspendida por administración. Motivo: ${nextSuspendedReason}`
          : "Tu cuenta ha sido reactivada por administración. Ya puedes iniciar sesión normalmente.",
        link: "/login",
      },
    ]),
  ]);

  return apiOk({ ok: true, suspended_at: nextSuspendedAt });
}
