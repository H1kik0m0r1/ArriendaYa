import { isMissingColumnError } from "@/lib/admin/server-helpers";
import {
  apiError,
  apiOk,
  parseJsonBody,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";
import { recordAuditEvent } from "@/lib/audit/server-audit";
import { requireApiAuth } from "@/lib/auth/server-guard";
import { insertServerNotifications } from "@/lib/notifications/server-notify";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminReportUpdateSchema } from "@/modules/admin/schemas";
import { reportResponseSchema } from "@/modules/reports/schemas";

const ADMIN_ALLOWED_TRANSITIONS: Record<string, ReadonlySet<string>> = {
  pendiente: new Set(["pendiente", "en_revision", "respondido", "resuelto", "desestimado"]),
  en_revision: new Set(["en_revision", "respondido", "resuelto", "desestimado"]),
  respondido: new Set(["en_revision", "respondido", "resuelto", "desestimado"]),
  resuelto: new Set(["resuelto", "en_revision"]),
  desestimado: new Set(["desestimado", "en_revision"]),
};

const ADMIN_CLOSED_STATUSES = new Set(["resuelto", "desestimado"]);

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de reporte inválido");
  if (invalidId) return invalidId;

  if (profile.role === "admin") {
    const adminParsed = await parseJsonBody(request, adminReportUpdateSchema, "Datos inválidos");
    if (!adminParsed.ok) return adminParsed.response;

    const { data: existing } = await supabase
      .from("reports")
      .select("id, reporter_id, reason, status, response, reviewed_by")
      .eq("id", id)
      .maybeSingle();

    if (!existing) {
      return apiError("Reporte no encontrado", 404);
    }

    const currentStatus = String(existing.status || "pendiente");
    const nextStatus =
      adminParsed.data.status ||
      (adminParsed.data.response ? "respondido" : currentStatus || "en_revision");

    const allowedNext = ADMIN_ALLOWED_TRANSITIONS[currentStatus];
    if (allowedNext && !allowedNext.has(nextStatus)) {
      return apiError(
        `Transición de reporte no permitida de "${currentStatus}" a "${nextStatus}"`,
        409
      );
    }

    const nextResponse =
      adminParsed.data.response && adminParsed.data.response.length > 0
        ? adminParsed.data.response
        : undefined;

    if (
      nextStatus === currentStatus &&
      (nextResponse === undefined || nextResponse === (existing.response ?? ""))
    ) {
      return apiOk({ ok: true, status: currentStatus, unchanged: true });
    }

    // Solo se modifican campos de resolucion; los campos originales (reporter_id, target_id,
    // target_type, reason, description, evidence_url) son inmutables y reviewed_by se fuerza desde servidor.
    const updatePayload: Record<string, unknown> = {
      status: nextStatus,
      reviewed_by: user.id,
      updated_at: new Date().toISOString(),
    };
    if (nextResponse !== undefined) {
      updatePayload.response = nextResponse;
    }

    let { data: updatedRow, error } = await supabase
      .from("reports")
      .update(updatePayload)
      .eq("id", id)
      .select("id, status, reviewed_by")
      .maybeSingle();

    if (error && isMissingColumnError(error)) {
      const legacyPayload: Record<string, unknown> = { status: nextStatus };
      if (nextResponse !== undefined) legacyPayload.response = nextResponse;
      const retry = await supabase
        .from("reports")
        .update(legacyPayload)
        .eq("id", id)
        .select("id, status")
        .maybeSingle();
      updatedRow = retry.data ? { ...retry.data, reviewed_by: user.id } : null;
      error = retry.error;
    }
    if (error) return supabaseErrorResponse(error, "No se pudo actualizar el reporte");
    if (!updatedRow) {
      return apiError("No se pudo aplicar la actualización del reporte", 409);
    }

    await recordAuditEvent({
      actorId: user.id,
      action: "admin.report_updated",
      entity: "reports",
      targetType: "report",
      targetId: id,
      result: "success",
      details: {
        previous_status: currentStatus,
        new_status: nextStatus,
        has_response: Boolean(nextResponse),
      },
    });

    if (existing.reporter_id) {
      await insertServerNotifications([
        {
          user_id: existing.reporter_id,
          type: "report_updated",
          title: `Actualización de reporte (${nextStatus})`,
          message:
            nextResponse ||
            `Tu reporte "${existing.reason || "Soporte"}" cambió al estado "${nextStatus}".`,
          link: "/notifications",
        },
      ]).catch(() => {});
    }

    return apiOk({ ok: true, status: nextStatus, reviewedBy: user.id });
  }

  // Rama propietario: solo puede responder reportes de sus inmuebles que NO hayan sido
  // intervenidos ni cerrados/resueltos por un administrador.
  const parsed = await parseJsonBody(request, reportResponseSchema, "Respuesta inválida");
  if (!parsed.ok) return parsed.response;

  const admin = createAdminClient();
  if (!admin) {
    return apiError(
      "Falta SUPABASE_SERVICE_ROLE_KEY para gestionar respuestas de reportes de inmuebles.",
      503
    );
  }

  const { data: report } = await admin
    .from("reports")
    .select("id, reporter_id, target_type, target_id, status, reviewed_by, response, reason")
    .eq("id", id)
    .maybeSingle();

  if (!report) {
    return apiError("Reporte no encontrado", 404);
  }
  if (report.target_type !== "property" || !report.target_id) {
    return apiError("Solo un administrador puede responder reportes de plataforma", 403);
  }

  const { data: prop } = await admin
    .from("properties")
    .select("id, owner_id")
    .eq("id", report.target_id)
    .maybeSingle();

  if (!prop || prop.owner_id !== user.id) {
    return apiError("No autorizado para responder este reporte", 403);
  }

  if (report.reviewed_by || ADMIN_CLOSED_STATUSES.has(String(report.status || ""))) {
    return apiError(
      "Este reporte ya fue gestionado o resuelto por un administrador y no puede ser modificado por el propietario",
      409
    );
  }

  if (report.status === "respondido" && (report.response ?? "").trim() === parsed.data.response) {
    return apiOk({ ok: true, status: "respondido", unchanged: true });
  }

  const { data: updatedOwnerReply, error } = await admin
    .from("reports")
    .update({ response: parsed.data.response, status: "respondido" })
    .eq("id", id)
    .is("reviewed_by", null)
    .in("status", ["pendiente", "en_revision", "respondido"])
    .select("id")
    .maybeSingle();

  if (error) return supabaseErrorResponse(error, "No se pudo responder el reporte");
  if (!updatedOwnerReply) {
    return apiError("El reporte fue intervenido o cambió de estado antes de guardar tu respuesta", 409);
  }

  if (report.reporter_id && report.reporter_id !== user.id) {
    await insertServerNotifications([
      {
        user_id: report.reporter_id,
        type: "report_updated",
        title: "Respuesta del propietario a tu reporte",
        message: `El propietario respondió a tu reporte "${report.reason || "Inmueble"}": ${parsed.data.response}`,
        link: "/notifications",
      },
    ]).catch(() => {});
  }

  return apiOk({ ok: true, status: "respondido" });
}
