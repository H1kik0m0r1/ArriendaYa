import { requireApiAuth } from "@/lib/auth/server-guard";
import { apiError, apiOk, supabaseErrorResponse, validateUuidParam } from "@/lib/api/http";
import { createAdminClient } from "@/lib/supabase/admin";

const BUCKET = "personal-documents" as const;

export async function DELETE(
  _request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["tenant", "owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de documento inválido");
  if (invalidId) return invalidId;

  const { data: existing, error: fetchErr } = await supabase
    .from("user_personal_documents")
    .select("id, user_id, file_path")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (fetchErr) {
    return supabaseErrorResponse(fetchErr, "No se pudo consultar el documento");
  }
  if (!existing) {
    return apiError("Documento no encontrado", 404);
  }

  const { error: delErr } = await supabase
    .from("user_personal_documents")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (delErr) {
    return supabaseErrorResponse(delErr, "No se pudo eliminar el documento");
  }

  const storageClient = createAdminClient() ?? supabase;
  await storageClient.storage.from(BUCKET).remove([existing.file_path]).catch(() => {});

  return apiOk({ ok: true });
}
