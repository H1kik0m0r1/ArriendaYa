import { requireApiAuth } from "@/lib/auth/server-guard";
import {
  apiError,
  apiOk,
  parseJsonBody,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";
import { requestNoteSchema } from "@/lib/validators/schemas";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de solicitud inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(request, requestNoteSchema, "Nota inválida");
  if (!parsed.ok) return parsed.response;

  const { data: reqRow } = await supabase
    .from("rental_requests")
    .select("id, property:properties(owner_id)")
    .eq("id", id)
    .maybeSingle();
  const ownerId = (reqRow?.property as { owner_id?: string } | null)?.owner_id;
  if (!reqRow || (ownerId !== user.id && profile.role !== "admin")) {
    return apiError("No autorizado para comentar esta solicitud", 403);
  }

  const { data: note, error } = await supabase
    .from("request_notes")
    .insert({
      request_id: id,
      author_id: user.id,
      text: parsed.data.text,
    })
    .select("id, text, created_at")
    .single();

  if (error || !note) {
    return supabaseErrorResponse(error, "Error al guardar nota");
  }

  return apiOk({ note }, 201);
}
