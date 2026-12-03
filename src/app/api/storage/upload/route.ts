import { randomUUID } from "node:crypto";
import { requireApiAuth } from "@/lib/auth/server-guard";
import { apiError, apiOk, supabaseErrorResponse } from "@/lib/api/http";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  PRIVATE_BUCKET_RULES,
  hasValidMagicBytes,
  isValidUuid,
  mimeToSafeExtension,
  type PrivateBucket,
} from "@/lib/storage/private-files";
import { formatAllowedFileTypes } from "@/lib/utils";
import { PAYABLE_CONTRACT_STATUSES } from "@/modules/contracts/types";

const ALLOWED_BUCKETS: PrivateBucket[] = [
  "request-documents",
  "payment-receipts",
  "identity-documents",
];

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;

  const formData = await request.formData();
  const bucketRaw = String(formData.get("bucket") || "");
  const entityId = String(formData.get("entityId") || "");
  const file = formData.get("file");

  if (!ALLOWED_BUCKETS.includes(bucketRaw as PrivateBucket)) {
    return apiError("El destino seleccionado para subir el archivo no es válido.", 400);
  }
  const bucket = bucketRaw as PrivateBucket;

  if (!(file instanceof File)) {
    return apiError("Selecciona un archivo antes de continuar.", 400);
  }

  const rules = PRIVATE_BUCKET_RULES[bucket];
  const maxMb = Math.round(rules.maxSizeBytes / (1024 * 1024));
  if (file.size <= 0 || file.size > rules.maxSizeBytes) {
    return apiError(
      `El archivo no puede estar vacío ni superar ${maxMb} MB. Comprímelo o elige uno más liviano.`,
      400
    );
  }
  if (!rules.allowedMimeTypes.includes(file.type)) {
    return apiError(
      `Este formato de archivo no está permitido. Sube un archivo ${formatAllowedFileTypes(rules.allowedMimeTypes)}.`,
      400
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasValidMagicBytes(bytes, file.type)) {
    return apiError(
      "El archivo parece dañado o no coincide con su formato. Guárdalo nuevamente en PDF, JPG, PNG o WEBP e inténtalo otra vez.",
      400
    );
  }

  // Verificar permisos sobre la entidad destino antes de subir
  let storagePath = "";
  const safeName = `${randomUUID()}.${mimeToSafeExtension(file.type)}`;

  if (bucket === "request-documents") {
    if (!entityId || !isValidUuid(entityId)) {
      return apiError("Solicitud requerida", 400);
    }
    const { data: reqRow } = await supabase
      .from("rental_requests")
      .select("id, tenant_id, status")
      .eq("id", entityId)
      .maybeSingle();
    if (!reqRow || reqRow.tenant_id !== user.id) {
      return apiError("No autorizado para subir documentos a esta solicitud", 403);
    }
    if (reqRow.status !== "first_accepted" && reqRow.status !== "returned") {
      return apiError("La solicitud no está habilitada para recibir documentos", 400);
    }
    // Prefijo {request_id}/... compatible con storage.foldername(name)[1] = request_id en 0004_security_hardening.sql
    storagePath = `${reqRow.id}/${user.id}/${safeName}`;
  } else if (bucket === "payment-receipts") {
    if (!entityId || !isValidUuid(entityId)) {
      return apiError("Contrato requerido", 400);
    }
    const { data: contractRow } = await supabase
      .from("contracts")
      .select("id, tenant_id, status")
      .eq("id", entityId)
      .maybeSingle();
    if (!contractRow || contractRow.tenant_id !== user.id) {
      return apiError("No autorizado para subir comprobantes a este contrato", 403);
    }
    if (
      !PAYABLE_CONTRACT_STATUSES.includes(
        contractRow.status as (typeof PAYABLE_CONTRACT_STATUSES)[number]
      )
    ) {
      return apiError(
        `No se pueden subir comprobantes para un contrato en estado ${contractRow.status}`,
        409
      );
    }
    storagePath = `${user.id}/${contractRow.id}/${safeName}`;
  } else if (bucket === "identity-documents") {
    if (profile.role !== "owner") {
      return apiError("Solo propietarios pueden subir documentos de verificación", 403);
    }
    storagePath = `${user.id}/${safeName}`;
  }

  const admin = createAdminClient();
  const storageClient = admin ?? supabase;

  let { error: uploadErr } = await storageClient.storage
    .from(bucket)
    .upload(storagePath, bytes, { contentType: file.type, upsert: false });

  // Si el bucket privado (p. ej. payment-receipts o identity-documents) aún no existe en Supabase,
  // créalo en modo privado tras validar permisos y vuelve a intentar una vez.
  if (uploadErr && admin && /bucket.*not.*found/i.test(uploadErr.message)) {
    const { error: createBucketErr } = await admin.storage.createBucket(bucket, { public: false });
    if (!createBucketErr) {
      const retry = await admin.storage
        .from(bucket)
        .upload(storagePath, bytes, { contentType: file.type, upsert: false });
      uploadErr = retry.error;
    }
  }

  if (uploadErr) {
    return supabaseErrorResponse(uploadErr, "No se pudo subir el archivo al almacenamiento privado");
  }

  return apiOk({ path: storagePath });
}
