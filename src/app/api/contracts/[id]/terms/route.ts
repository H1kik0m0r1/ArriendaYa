import { requireApiAuth } from "@/lib/auth/server-guard";
import {
  apiError,
  apiOk,
  parseJsonBody,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";
import { formatBogotaDate } from "@/lib/date/bogota";
import {
  hasServerNotificationCapability,
  insertServerNotifications,
} from "@/lib/notifications/server-notify";
import { contractTermsSchema } from "@/lib/validators/schemas";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de contrato inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(request, contractTermsSchema, "Datos inválidos");
  if (!parsed.ok) return parsed.response;

  if (parsed.data.endDate < parsed.data.startDate) {
    return apiError("La fecha de fin debe ser posterior a la de inicio", 400);
  }

  const { data: contract } = await supabase
    .from("contracts")
    .select("id, owner_id, tenant_id, status, owner_signature_url, tenant_signature_url, signed_at")
    .eq("id", id)
    .maybeSingle();

  if (!contract) {
    return apiError("Contrato no encontrado", 404);
  }
  if (contract.owner_id !== user.id) {
    return apiError("Solo el propietario puede editar los términos", 403);
  }
  if (
    contract.status !== "pending_signatures" ||
    contract.owner_signature_url ||
    contract.tenant_signature_url ||
    contract.signed_at
  ) {
    return apiError(
      "No se pueden modificar los términos de un contrato firmado o activo",
      409
    );
  }

  const { data: updated, error } = await supabase
    .from("contracts")
    .update({
      terms: parsed.data.terms,
      start_date: parsed.data.startDate,
      end_date: parsed.data.endDate,
    })
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error) {
    return supabaseErrorResponse(error, "No se pudieron actualizar los términos del contrato");
  }
  if (!updated) {
    return apiError("No se pudieron aplicar los términos del contrato", 409);
  }

  if (contract.tenant_id && hasServerNotificationCapability()) {
    await insertServerNotifications([
      {
        user_id: contract.tenant_id,
        type: "contract_terms_updated",
        title: "Términos del contrato actualizados",
        message: `Vigencia definida del ${formatBogotaDate(parsed.data.startDate)} al ${formatBogotaDate(parsed.data.endDate)}. Ya puedes revisarlo y firmar.`,
        link: `/contracts/${id}`,
      },
    ]).catch(() => {});
  }

  return apiOk({ ok: true });
}
