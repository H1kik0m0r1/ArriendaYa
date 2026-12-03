import { randomUUID } from "node:crypto";
import { apiError, apiOk, supabaseErrorResponse } from "@/lib/api/http";
import { requireApiAuth } from "@/lib/auth/server-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  PRIVATE_BUCKET_RULES,
  hasValidMagicBytes,
  mimeToSafeExtension,
} from "@/lib/storage/private-files";
import { formatAllowedFileTypes } from "@/lib/utils";
import { personalDocSchema } from "@/modules/rental-requests/schemas";

const BUCKET = "personal-documents" as const;

interface DbPersonalDocRow {
  id: string;
  doc_type: string;
  file_name: string;
  file_path: string;
  mime_type: string;
  size_bytes: number;
  uploaded_at: string;
}

function mapPersonalDoc(row: DbPersonalDocRow) {
  return {
    id: row.id,
    type: row.doc_type,
    name: row.file_name,
    file_path: row.file_path,
    mime_type: row.mime_type,
    size_bytes: row.size_bytes,
    uploaded_at: row.uploaded_at,
  };
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    (/user_personal_documents/i.test(error.message || "") && /does not exist|not found/i.test(error.message || ""))
  );
}

export async function GET() {
  const auth = await requireApiAuth(["tenant", "owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  const { data, error } = await supabase
    .from("user_personal_documents")
    .select("id, doc_type, file_name, file_path, mime_type, size_bytes, uploaded_at")
    .eq("user_id", user.id)
    .order("uploaded_at", { ascending: false });

  if (error) {
    if (isMissingTableError(error)) {
      return apiError(
        "La biblioteca privada de documentos requiere aplicar la migración 0011 en Supabase.",
        503
      );
    }
    return supabaseErrorResponse(error, "No se pudieron cargar los documentos personales");
  }

  return apiOk({
    documents: ((data as DbPersonalDocRow[] | null) ?? []).map(mapPersonalDoc),
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth(["tenant", "owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return apiError("Solicitud multipart inválida", 400);
  }

  const rawType = String(formData.get("type") || "");
  const parsedType = personalDocSchema.safeParse({ type: rawType });
  if (!parsedType.success) {
    return apiError(parsedType.error.issues[0]?.message || "Tipo de documento inválido", 400);
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return apiError("Selecciona un archivo antes de continuar.", 400);
  }

  const rules = PRIVATE_BUCKET_RULES[BUCKET];
  const maxMb = Math.round(rules.maxSizeBytes / (1024 * 1024));
  if (file.size <= 0 || file.size > rules.maxSizeBytes) {
    return apiError(
      `El archivo no puede estar vacío ni superar ${maxMb} MB. Comprímelo o elige uno más liviano.`,
      400
    );
  }

  if (!rules.allowedMimeTypes.includes(file.type)) {
    return apiError(
      `Este formato no está permitido. Sube un archivo ${formatAllowedFileTypes(rules.allowedMimeTypes)}.`,
      400
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasValidMagicBytes(bytes, file.type)) {
    return apiError(
      "El archivo parece dañado o no coincide con su formato. Guárdalo nuevamente e inténtalo otra vez.",
      400
    );
  }

  const safeFileName = (file.name || "documento").trim().slice(0, 255) || "documento";
  const storagePath = `${user.id}/${randomUUID()}.${mimeToSafeExtension(file.type)}`;

  const admin = createAdminClient();
  const storageClient = admin ?? supabase;

  let { error: uploadErr } = await storageClient.storage
    .from(BUCKET)
    .upload(storagePath, bytes, { contentType: file.type, upsert: false });

  if (uploadErr && admin && /bucket.*not.*found/i.test(uploadErr.message)) {
    const { error: createErr } = await admin.storage.createBucket(BUCKET, {
      public: false,
      fileSizeLimit: rules.maxSizeBytes,
      allowedMimeTypes: rules.allowedMimeTypes,
    });
    if (!createErr) {
      const retry = await admin.storage
        .from(BUCKET)
        .upload(storagePath, bytes, { contentType: file.type, upsert: false });
      uploadErr = retry.error;
    }
  }

  if (uploadErr) {
    return supabaseErrorResponse(uploadErr, "No se pudo subir el documento a Storage privado");
  }

  const { data: inserted, error: insertErr } = await supabase
    .from("user_personal_documents")
    .insert({
      user_id: user.id,
      doc_type: parsedType.data.type,
      file_name: safeFileName,
      file_path: storagePath,
      mime_type: file.type,
      size_bytes: bytes.length,
    })
    .select("id, doc_type, file_name, file_path, mime_type, size_bytes, uploaded_at")
    .single();

  if (insertErr || !inserted) {
    await storageClient.storage.from(BUCKET).remove([storagePath]).catch(() => {});
    if (isMissingTableError(insertErr)) {
      return apiError(
        "La biblioteca privada de documentos requiere aplicar la migración 0011 en Supabase.",
        503
      );
    }
    return supabaseErrorResponse(insertErr, "No se pudo registrar el documento personal");
  }

  return apiOk({ document: mapPersonalDoc(inserted as DbPersonalDocRow) }, 201);
}
