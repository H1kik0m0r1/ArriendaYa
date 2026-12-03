import { z } from "zod";
import { requireApiAuth } from "@/lib/auth/server-guard";
import { apiError, apiOk, parseJsonBody, supabaseErrorResponse } from "@/lib/api/http";
import {
  isSafeStoragePath,
  UUID_DOCUMENT_FILENAME_REGEX,
} from "@/lib/storage/private-files";
import { storageObjectExists } from "@/lib/storage/server-access";
import { createAdminClient } from "@/lib/supabase/admin";

const verificationSubmitSchema = z.object({
  identityDocPath: z.string().trim().min(5, "Ruta de documento inválida"),
});

export async function GET() {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  const { data, error } = await supabase
    .from("owner_verifications")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    return supabaseErrorResponse(error, "No se pudo consultar el estado de verificación");
  }
  return apiOk({ verification: data ?? null });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth(["owner"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  const parsed = await parseJsonBody(request, verificationSubmitSchema, "Documento inválido");
  if (!parsed.ok) return parsed.response;

  const path = parsed.data.identityDocPath;
  if (!isSafeStoragePath(path, 2)) {
    return apiError("Ruta de documento de verificación no autorizada", 403);
  }
  const parts = path.split("/");
  if (parts.length !== 2 || parts[0] !== user.id || !UUID_DOCUMENT_FILENAME_REGEX.test(parts[1])) {
    return apiError("Ruta de documento de verificación no autorizada", 403);
  }

  const storageClient = createAdminClient() ?? supabase;
  const exists = await storageObjectExists(storageClient, "identity-documents", user.id, parts[1]);
  if (!exists) {
    return apiError("El documento indicado no existe en Storage", 400);
  }

  const { data, error } = await supabase
    .from("owner_verifications")
    .upsert(
      {
        user_id: user.id,
        identity_doc_url: path,
        status: "pendiente",
      },
      { onConflict: "user_id" }
    )
    .select("*")
    .single();

  if (error || !data) {
    return supabaseErrorResponse(error, "No se pudo registrar la verificación");
  }

  return apiOk({ verification: data });
}
