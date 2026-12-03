import { requireApiAuth } from "@/lib/auth/server-guard";
import { apiError, apiOk, parseJsonBody, supabaseErrorResponse } from "@/lib/api/http";
import {
  buildPropertyCreateRecord,
  createPropertyPayloadSchema,
} from "@/modules/properties/payload";

export async function POST(request: Request) {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  const parsed = await parseJsonBody(
    request,
    createPropertyPayloadSchema,
    "Datos del inmueble inválidos"
  );
  if (!parsed.ok) return parsed.response;

  // Al crear inicialmente nunca se permite publicar sin las 4 fotografías previas en property_images
  if (parsed.data.status === "published") {
    return apiError(
      "Se requieren al menos 4 fotografías cargadas antes de publicar un inmueble nuevo.",
      400
    );
  }

  const { data: created, error } = await supabase
    .from("properties")
    .insert(buildPropertyCreateRecord(user.id, parsed.data))
    .select("*")
    .single();

  if (error || !created) {
    return supabaseErrorResponse(error, "No se pudo crear el borrador del inmueble");
  }

  return apiOk({ property: created }, 201);
}
