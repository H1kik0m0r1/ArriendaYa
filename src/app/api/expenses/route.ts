import { requireApiAuth } from "@/lib/auth/server-guard";
import { apiError, apiOk, parseJsonBody, supabaseErrorResponse } from "@/lib/api/http";
import { expenseCreateSchema } from "@/lib/validators/schemas";

export async function POST(request: Request) {
  const auth = await requireApiAuth(["owner"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  const parsed = await parseJsonBody(request, expenseCreateSchema, "Datos del gasto inválidos");
  if (!parsed.ok) return parsed.response;

  const { propertyId, type, amount, period } = parsed.data;

  const { data: property } = await supabase
    .from("properties")
    .select("id, owner_id")
    .eq("id", propertyId)
    .maybeSingle();

  if (!property || property.owner_id !== user.id) {
    return apiError("No autorizado para registrar gastos en este inmueble", 403);
  }

  const { data: expense, error } = await supabase
    .from("expenses")
    .insert({
      property_id: propertyId,
      type,
      amount,
      period,
    })
    .select("*")
    .single();

  if (error || !expense) {
    return supabaseErrorResponse(error, "No se pudo registrar el gasto");
  }

  return apiOk({ expense }, 201);
}
