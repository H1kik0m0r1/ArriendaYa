import { z } from "zod";
import { apiError, apiOk, parseJsonBody, supabaseErrorResponse } from "@/lib/api/http";
import { requireApiAuth } from "@/lib/auth/server-guard";
import { insertServerNotifications } from "@/lib/notifications/server-notify";
import { scheduleVisitSchema } from "@/modules/visits/schemas";

const visitPayloadSchema = scheduleVisitSchema.extend({
  propertyId: z.string().uuid("Propiedad inválida"),
});

export async function POST(request: Request) {
  const auth = await requireApiAuth(["tenant"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  const parsed = await parseJsonBody(request, visitPayloadSchema, "Datos de visita inválidos");
  if (!parsed.ok) return parsed.response;

  const { propertyId, name, phone, date } = parsed.data;
  const { data: prop } = await supabase
    .from("properties")
    .select("*")
    .eq("id", propertyId)
    .maybeSingle();

  const record = (prop as Record<string, unknown> | null) ?? null;
  const moderationStatus =
    typeof record?.moderation_status === "string" ? record.moderation_status : "active";

  if (!record || record.status !== "published" || moderationStatus !== "active") {
    return apiError("La propiedad no está disponible para visitas", 404);
  }
  if (record.owner_id === user.id) {
    return apiError("No puedes agendar una visita en tu propia propiedad.", 400);
  }

  const { data: created, error } = await supabase
    .from("visits")
    .insert({
      property_id: propertyId,
      tenant_id: user.id,
      name,
      phone,
      date,
      papers: null,
      status: "solicitada",
    })
    .select("*")
    .single();

  if (error || !created) {
    return supabaseErrorResponse(error, "No se pudo agendar la visita");
  }

  await insertServerNotifications([
    {
      user_id: String(record.owner_id),
      type: "visit_requested",
      title: "Nueva visita programada",
      message: `${name} solicitó visitar "${String(record.name || "tu inmueble")}" el ${date}.`,
      link: "/owner/calendar",
    },
  ]).catch(() => {});

  return apiOk({ visit: created }, 201);
}
