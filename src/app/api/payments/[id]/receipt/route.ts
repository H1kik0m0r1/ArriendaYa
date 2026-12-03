import { requireApiAuth } from "@/lib/auth/server-guard";
import {
  apiError,
  apiOk,
  parseJsonBody,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";
import {
  isSafeStoragePath,
  UUID_DOCUMENT_FILENAME_REGEX,
} from "@/lib/storage/private-files";
import { storageObjectExists } from "@/lib/storage/server-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { paymentReceiptAttachSchema } from "@/lib/validators/schemas";
import {
  hasServerNotificationCapability,
  insertServerNotifications,
} from "@/lib/notifications/server-notify";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["tenant"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de pago inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(request, paymentReceiptAttachSchema, "Datos de comprobante inválidos");
  if (!parsed.ok) return parsed.response;

  if (!hasServerNotificationCapability()) {
    return apiError(
      "Falta SUPABASE_SERVICE_ROLE_KEY para notificar el envío del comprobante.",
      503
    );
  }

  const { data: payment } = await supabase
    .from("payments")
    .select("id, contract_id, tenant_id, amount, concept, status, receipt_url, contract:contracts(id, owner_id)")
    .eq("id", id)
    .maybeSingle();

  if (!payment) {
    return apiError("Pago no encontrado", 404);
  }
  if (payment.tenant_id !== user.id) {
    return apiError("No autorizado para adjuntar comprobante a este pago", 403);
  }
  if (!payment.contract_id) {
    return apiError("El pago no está asociado a un contrato válido", 409);
  }
  if (payment.status !== "pendiente") {
    return apiError(
      `Solo se puede adjuntar comprobante a pagos pendientes (estado actual: ${payment.status})`,
      409
    );
  }
  if (payment.receipt_url && payment.receipt_url.trim().length > 0) {
    return apiError("Este pago ya tiene un comprobante registrado y no puede sustituirse", 409);
  }

  const { receiptPath } = parsed.data;
  if (!isSafeStoragePath(receiptPath, 3)) {
    return apiError("Ruta de comprobante inválida", 400);
  }
  const segments = receiptPath.split("/");
  const expectedPrefix = `${user.id}/${payment.contract_id}`;
  if (
    segments.length !== 3 ||
    `${segments[0]}/${segments[1]}` !== expectedPrefix ||
    !UUID_DOCUMENT_FILENAME_REGEX.test(segments[2])
  ) {
    return apiError("Ruta de comprobante no autorizada", 403);
  }

  const storageClient = createAdminClient() ?? supabase;
  const exists = await storageObjectExists(
    storageClient,
    "payment-receipts",
    expectedPrefix,
    segments[2]
  );
  if (!exists) {
    return apiError(
      "No encontramos el comprobante cargado. Vuelve a seleccionarlo y súbelo nuevamente.",
      400
    );
  }

  const { data: updatedPayment, error } = await supabase
    .from("payments")
    .update({ status: "comprobante_enviado", receipt_url: receiptPath })
    .eq("id", id)
    .eq("tenant_id", user.id)
    .eq("status", "pendiente")
    .is("receipt_url", null)
    .select("*")
    .maybeSingle();

  if (error) {
    return supabaseErrorResponse(error, "No se pudo adjuntar el comprobante al pago");
  }
  if (!updatedPayment) {
    return apiError("El pago cambió de estado antes de adjuntar el comprobante", 409);
  }

  const ownerId = (payment.contract as { owner_id?: string } | null)?.owner_id;
  if (ownerId) {
    const notifRes = await insertServerNotifications([
      {
        user_id: ownerId,
        type: "payment_receipt_attached",
        title: "Comprobante de pago adjuntado",
        message: `${payment.concept || "Pago"} ($${Number(payment.amount).toLocaleString("es-CO")}) ya tiene comprobante para tu revisión.`,
        link: "/owner/finances",
      },
    ]);
    if (!notifRes.ok) {
      const rollbackClient = createAdminClient() ?? supabase;
      await rollbackClient
        .from("payments")
        .update({ status: "pendiente", receipt_url: null })
        .eq("id", id);
      return apiError(notifRes.error, 502);
    }
  }

  return apiOk({ payment: updatedPayment });
}
