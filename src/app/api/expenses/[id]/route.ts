import { requireApiAuth } from "@/lib/auth/server-guard";
import {
  apiError,
  apiOk,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";

export async function DELETE(
  _request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de gasto inválido");
  if (invalidId) return invalidId;

  const { data: expense } = await supabase
    .from("expenses")
    .select("id, property:properties(owner_id)")
    .eq("id", id)
    .maybeSingle();

  if (!expense) {
    return apiError("Gasto no encontrado", 404);
  }

  const ownerId = (expense.property as { owner_id?: string } | null)?.owner_id;
  if (ownerId !== user.id) {
    return apiError("No autorizado para eliminar este gasto", 403);
  }

  const { data: deleted, error } = await supabase
    .from("expenses")
    .delete()
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error) {
    return supabaseErrorResponse(error, "No se pudo eliminar el gasto");
  }
  if (!deleted) {
    return apiError("El gasto ya fue eliminado o no existe", 404);
  }

  return apiOk({ ok: true });
}
