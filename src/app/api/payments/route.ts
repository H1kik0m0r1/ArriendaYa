import { requireApiAuth } from "@/lib/auth/server-guard";
import { apiError, apiOk, parseJsonBody, supabaseErrorResponse } from "@/lib/api/http";
import {
  isSafeStoragePath,
  UUID_DOCUMENT_FILENAME_REGEX,
} from "@/lib/storage/private-files";
import { storageObjectExists } from "@/lib/storage/server-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { paymentCreateSchema } from "@/lib/validators/schemas";
import {
  hasServerNotificationCapability,
  insertServerNotifications,
} from "@/lib/notifications/server-notify";
import { PAYABLE_CONTRACT_STATUSES } from "@/modules/contracts/types";

export async function POST(request: Request) {
  const auth = await requireApiAuth(["owner", "tenant", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;

  const parsed = await parseJsonBody(request, paymentCreateSchema, "Datos inválidos");
  if (!parsed.ok) return parsed.response;

  if (!hasServerNotificationCapability()) {
    return apiError(
      "Falta SUPABASE_SERVICE_ROLE_KEY para notificar el registro de pagos.",
      503
    );
  }

  const { contractId, amount, concept, receiptPath } = parsed.data;
  const { data: contract } = await supabase
    .from("contracts")
    .select("id, owner_id, tenant_id, status")
    .eq("id", contractId)
    .maybeSingle();

  if (!contract) {
    return apiError("Contrato no encontrado", 404);
  }

  if (
    !PAYABLE_CONTRACT_STATUSES.includes(
      contract.status as (typeof PAYABLE_CONTRACT_STATUSES)[number]
    )
  ) {
    return apiError(
      `No se pueden registrar pagos en un contrato en estado ${contract.status}`,
      409
    );
  }

  const isOwner = contract.owner_id === user.id && (profile.role === "owner" || profile.role === "admin");
  const isTenant = contract.tenant_id === user.id;

  if (!isOwner && !isTenant) {
    return apiError("No perteneces a este contrato", 403);
  }

  if (receiptPath) {
    if (!isTenant) {
      return apiError("Solo el inquilino puede adjuntar comprobantes de pago", 403);
    }
    if (!isSafeStoragePath(receiptPath, 3)) {
      return apiError("Ruta de comprobante inválida", 400);
    }
    const segments = receiptPath.split("/");
    const expectedPrefix = `${user.id}/${contract.id}`;
    if (
      segments.length !== 3 ||
      `${segments[0]}/${segments[1]}` !== expectedPrefix ||
      !UUID_DOCUMENT_FILENAME_REGEX.test(segments[2])
    ) {
      return apiError("Ruta de comprobante no autorizada", 403);
    }
    const fileName = segments[2];
    const storageClient = createAdminClient() ?? supabase;
    const exists = await storageObjectExists(
      storageClient,
      "payment-receipts",
      expectedPrefix,
      fileName
    );
    if (!exists) {
      return apiError("El comprobante indicado no existe en Storage", 400);
    }
  }

  const initialStatus = isTenant && receiptPath ? "comprobante_enviado" : "pendiente";

  const { data: payment, error } = await supabase
    .from("payments")
    .insert({
      contract_id: contract.id,
      tenant_id: contract.tenant_id,
      amount,
      concept,
      date: new Date().toISOString(),
      status: initialStatus,
      receipt_url: receiptPath ?? null,
    })
    .select("*")
    .single();

  if (error || !payment) {
    return supabaseErrorResponse(error, "No se pudo registrar el pago");
  }

  const targetUserId = isTenant ? contract.owner_id : contract.tenant_id;
  const notifRes = await insertServerNotifications([
    {
      user_id: targetUserId,
      type: "payment_recorded",
      title: isTenant ? "Pago / comprobante registrado" : "Nuevo cobro registrado",
      message: `${concept} — $${amount.toLocaleString("es-CO")}`,
      link: isTenant ? "/owner/finances" : "/tenant/finances",
    },
  ]);

  if (!notifRes.ok) {
    const admin = createAdminClient();
    let rolledBack = false;
    if (admin) {
      const { error: delErr } = await admin.from("payments").delete().eq("id", payment.id);
      if (delErr) {
        console.error("[payments] Error revirtiendo pago tras fallo de notificación:", delErr.message);
      } else {
        rolledBack = true;
        if (receiptPath) {
          const { data: remainingRefs } = await admin
            .from("payments")
            .select("id")
            .eq("receipt_url", receiptPath)
            .limit(1);
          if (!remainingRefs || remainingRefs.length === 0) {
            const { error: rmErr } = await admin.storage.from("payment-receipts").remove([receiptPath]);
            if (rmErr) {
              console.error("[payments] No se pudo limpiar el comprobante huérfano:", rmErr.message);
            }
          }
        }
      }
    }
    return apiError(
      rolledBack
        ? notifRes.error
        : `Falló la notificación (${notifRes.error}) y no se pudo revertir el pago registrado.`,
      502,
      { rolledBack }
    );
  }

  return apiOk({ payment }, 201);
}
