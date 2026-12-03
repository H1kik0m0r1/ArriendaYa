import { requireApiAuth } from "@/lib/auth/server-guard";
import { parseJsonBody, validateUuidParam } from "@/lib/api/http";
import { requestTransitionSchema } from "@/lib/validators/schemas";
import { executeRentalRequestTransition } from "@/modules/rental-requests/server-transition";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner", "tenant", "admin"]);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de solicitud inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(request, requestTransitionSchema, "Acción inválida");
  if (!parsed.ok) return parsed.response;

  return executeRentalRequestTransition(auth.ctx, id, parsed.data);
}
