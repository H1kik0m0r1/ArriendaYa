import { requireApiAuth } from "@/lib/auth/server-guard";
import {
  apiError,
  apiOk,
  parseJsonBody,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";
import { insertServerNotifications } from "@/lib/notifications/server-notify";
import { documentReviewSchema } from "@/lib/validators/schemas";

const REVIEWABLE_REQUEST_STATUSES = new Set(["docs_submitted", "returned"]);

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de documento inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(request, documentReviewSchema, "Estado de revisión inválido");
  if (!parsed.ok) return parsed.response;

  const { data: docRow } = await supabase
    .from("request_documents")
    .select(
      "id, request_id, doc_type, status, request:rental_requests(id, tenant_id, status, property:properties(id, owner_id, name))"
    )
    .eq("id", id)
    .maybeSingle();

  if (!docRow) {
    return apiError("Documento no encontrado", 404);
  }

  const reqInfo = (Array.isArray(docRow.request) ? docRow.request[0] : docRow.request) as {
    id?: string;
    tenant_id?: string;
    status?: string;
    property?: { id?: string; owner_id?: string; name?: string } | Array<{ id?: string; owner_id?: string; name?: string }> | null;
  } | null;

  const propInfo = Array.isArray(reqInfo?.property) ? reqInfo?.property[0] : reqInfo?.property;
  const ownerId = propInfo?.owner_id;

  if (ownerId !== user.id && profile.role !== "admin") {
    return apiError("No autorizado para revisar este documento", 403);
  }

  if (!reqInfo?.status || !REVIEWABLE_REQUEST_STATUSES.has(reqInfo.status)) {
    return apiError(
      "Solo se pueden revisar documentos cuando la solicitud está en revisión o devuelta",
      409
    );
  }

  if (docRow.status === parsed.data.status) {
    return apiOk({ ok: true, status: parsed.data.status, unchanged: true });
  }

  const { data: updated, error } = await supabase
    .from("request_documents")
    .update({ status: parsed.data.status })
    .eq("id", id)
    .select("id, status")
    .maybeSingle();

  if (error) {
    return supabaseErrorResponse(error, "No se pudo actualizar la revisión del documento");
  }
  if (!updated) {
    return apiError("No se pudo actualizar el estado del documento", 409);
  }

  if (reqInfo.tenant_id) {
    const propName = propInfo?.name || "el inmueble";
    const approved = parsed.data.status === "aprobado";
    await insertServerNotifications([
      {
        user_id: reqInfo.tenant_id,
        type: "document_reviewed",
        title: approved ? "Documento aprobado" : "Documento rechazado",
        message: approved
          ? `Tu documento "${docRow.doc_type}" para "${propName}" fue aprobado.`
          : `Tu documento "${docRow.doc_type}" para "${propName}" fue rechazado. Revisa las observaciones para corregir y reenviar.`,
        link: `/tenant/requests/${docRow.request_id}`,
      },
    ]).catch(() => {});
  }

  return apiOk({ ok: true, status: parsed.data.status });
}
