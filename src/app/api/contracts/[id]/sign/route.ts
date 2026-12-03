import { randomUUID } from "node:crypto";
import { requireApiAuth } from "@/lib/auth/server-guard";
import {
  apiError,
  apiOk,
  parseJsonBody,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";
import { createAdminClient } from "@/lib/supabase/admin";
import { contractSignSchema } from "@/lib/validators/schemas";
import { decodeSignaturePngDataUrl } from "@/lib/storage/private-files";
import { insertServerNotifications } from "@/lib/notifications/server-notify";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner", "tenant"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de contrato inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(request, contractSignSchema, "Formato de firma inválido");
  if (!parsed.ok) return parsed.response;

  const decoded = decodeSignaturePngDataUrl(parsed.data.signatureDataUrl);
  if (!decoded.ok) {
    return apiError(decoded.error, 400);
  }
  const { bytes } = decoded;

  const admin = createAdminClient();
  if (!admin) {
    return apiError(
      "Servicio de almacenamiento privado de firmas no disponible (falta SUPABASE_SERVICE_ROLE_KEY).",
      503
    );
  }

  const { data: contract } = await supabase
    .from("contracts")
    .select("*")
    .eq("id", id)
    .single();

  if (!contract) {
    return apiError("Contrato no encontrado", 404);
  }

  const isOwner = contract.owner_id === user.id;
  const isTenant = contract.tenant_id === user.id;
  if (!isOwner && !isTenant) {
    return apiError("No autorizado para firmar este contrato", 403);
  }
  if (contract.status !== "pending_signatures") {
    return apiError("El contrato ya no admite firmas", 409);
  }
  if (isOwner && contract.owner_signature_url) {
    return apiError("El propietario ya firmó este contrato", 409);
  }
  if (isTenant && contract.tenant_signature_url) {
    return apiError("El inquilino ya firmó este contrato", 409);
  }

  const hasNoSignatures = !contract.owner_signature_url && !contract.tenant_signature_url;
  if (hasNoSignatures && (contract.start_date === null || contract.end_date === null)) {
    return apiError(
      "Antes de firmar, el propietario debe definir las fechas de inicio y fin del contrato.",
      409
    );
  }

  const roleSlug = isOwner ? "owner" : "tenant";
  const signatureColumn = isOwner ? "owner_signature_url" : "tenant_signature_url";
  const path = `${contract.id}/${user.id}-${roleSlug}-${randomUUID()}.png`;

  const { error: upErr } = await admin.storage
    .from("signatures")
    .upload(path, bytes, { contentType: "image/png", upsert: false });

  if (upErr) {
    return supabaseErrorResponse(upErr, "No se pudo guardar la imagen de firma");
  }

  const updatePayload: Record<string, string> = isOwner
    ? { owner_signature_url: path }
    : { tenant_signature_url: path };

  const { data: updatedContract, error: updErr } = await supabase
    .from("contracts")
    .update(updatePayload)
    .eq("id", id)
    .eq("status", "pending_signatures")
    .is(signatureColumn, null)
    .select("status, signed_at, owner_signature_url, tenant_signature_url")
    .maybeSingle();

  if (updErr || !updatedContract) {
    await admin.storage.from("signatures").remove([path]).catch(() => {});
    if (!updErr && !updatedContract) {
      return apiError("El contrato cambió de estado o tu firma ya fue registrada", 409);
    }
    return supabaseErrorResponse(updErr, "No se pudo registrar la firma");
  }

  const finalized = updatedContract.status === "active";
  if (!finalized) {
    const counterpartyId = isOwner ? contract.tenant_id : contract.owner_id;
    if (counterpartyId) {
      await insertServerNotifications([
        {
          user_id: counterpartyId,
          type: "contract_signature_pending",
          title: "Firma pendiente en tu contrato",
          message: isOwner
            ? "El propietario ya firmó el contrato. Ingresa para revisar los términos y registrar tu firma."
            : "El inquilino ya firmó el contrato. Ingresa para completar la firma y activar el arriendo.",
          link: `/contracts/${id}`,
        },
      ]).catch(() => {});
    }
  }

  return apiOk({ ok: true, finalized, status: updatedContract.status, path });
}
