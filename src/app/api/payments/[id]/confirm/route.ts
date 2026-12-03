import { requireApiAuth } from "@/lib/auth/server-guard";
import {
  apiError,
  apiOk,
  parseJsonBody,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";
import { createAdminClient } from "@/lib/supabase/admin";
import { paymentConfirmSchema } from "@/lib/validators/schemas";
import {
  hasServerNotificationCapability,
  insertServerNotifications,
} from "@/lib/notifications/server-notify";

const REVIEWABLE_PAYMENT_STATUSES = ["pendiente", "comprobante_enviado"] as const;

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de pago inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(request, paymentConfirmSchema, "Estado de pago inválido");
  if (!parsed.ok) return parsed.response;

  const { data: payment } = await supabase
    .from("payments")
    .select("id, amount, concept, status, tenant_id, receipt_url, contract:contracts(id, owner_id)")
    .eq("id", id)
    .single();

  const ownerId = (payment?.contract as { owner_id?: string } | null)?.owner_id;
  if (!payment || ownerId !== user.id) {
    return apiError("No autorizado para confirmar este pago", 403);
  }
  if (payment.status === "confirmado" || payment.status === "rechazado") {
    return apiError(
      `El pago está en estado final (${payment.status}) y no puede modificarse`,
      409
    );
  }
  if (
    !REVIEWABLE_PAYMENT_STATUSES.includes(
      payment.status as (typeof REVIEWABLE_PAYMENT_STATUSES)[number]
    )
  ) {
    return apiError(
      `El pago no se encuentra en un estado revisable (${payment.status})`,
      409
    );
  }
  if (
    payment.status === "comprobante_enviado" &&
    parsed.data.status === "confirmado" &&
    (!payment.receipt_url || payment.receipt_url.trim().length === 0)
  ) {
    return apiError(
      "No se puede confirmar un pago con comprobante enviado sin archivo de comprobante",
      409
    );
  }
  if (payment.tenant_id && !hasServerNotificationCapability()) {
    return apiError(
      "Falta SUPABASE_SERVICE_ROLE_KEY para notificar la confirmación del pago.",
      503
    );
  }

  const previousStatus = payment.status;
  const { data: updatedPayment, error } = await supabase
    .from("payments")
    .update({ status: parsed.data.status })
    .eq("id", id)
    .in("status", [...REVIEWABLE_PAYMENT_STATUSES])
    .select("status")
    .maybeSingle();

  if (error) {
    return supabaseErrorResponse(error, "No se pudo actualizar el estado del pago");
  }
  if (!updatedPayment) {
    return apiError("El pago cambió de estado antes de procesarse", 409);
  }

  if (payment.tenant_id) {
    const notifRes = await insertServerNotifications([
      {
        user_id: payment.tenant_id,
        type: "payment_status_changed",
        title: parsed.data.status === "confirmado" ? "Pago confirmado" : "Pago rechazado",
        message: `${payment.concept || "Pago"} ($${Number(payment.amount).toLocaleString("es-CO")}) fue marcado como ${parsed.data.status}.`,
        link: "/tenant/finances",
      },
    ]);
    if (!notifRes.ok) {
      const rollbackClient = createAdminClient() ?? supabase;
      await rollbackClient.from("payments").update({ status: previousStatus }).eq("id", id);
      return apiError(notifRes.error, 502);
    }
  }

  return apiOk({ ok: true, status: parsed.data.status });
}
