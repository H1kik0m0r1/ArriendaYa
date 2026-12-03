import { z } from "zod";
import { apiOk, parseJsonBody, supabaseErrorResponse } from "@/lib/api/http";
import { requireApiAuth } from "@/lib/auth/server-guard";
import { endOfBogotaDayIso, parseBogotaDate } from "@/lib/date/bogota";
import { calendarEventSchema } from "@/modules/visits/schemas";

const calendarCreatePayloadSchema = calendarEventSchema.extend({
  type: z.enum(["maintenance", "personal"]),
});

export async function POST(request: Request) {
  const auth = await requireApiAuth(["owner", "tenant", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  const parsed = await parseJsonBody(
    request,
    calendarCreatePayloadSchema,
    "Datos del evento inválidos"
  );
  if (!parsed.ok) return parsed.response;

  const startIso = parseBogotaDate(parsed.data.start).toISOString();
  const endIso = endOfBogotaDayIso(parsed.data.end);

  const { data: created, error } = await supabase
    .from("calendar_events")
    .insert({
      user_id: user.id,
      type: parsed.data.type,
      title: parsed.data.title,
      start: startIso,
      end: endIso,
    })
    .select("*")
    .single();

  if (error || !created) {
    return supabaseErrorResponse(error, "No se pudo guardar el evento");
  }

  return apiOk({ event: created }, 201);
}
