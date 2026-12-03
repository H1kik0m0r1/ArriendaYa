import { z } from "zod";
import { apiError, apiOk, parseJsonBody, supabaseErrorResponse } from "@/lib/api/http";
import { recordAuditEvent } from "@/lib/audit/server-audit";
import { requireApiAuth } from "@/lib/auth/server-guard";
import { ownerInvitationSchema } from "@/lib/validators/schemas";
import {
  computeInvitationExpiresAt,
  getDefaultOwnerInvitationDays,
} from "@/modules/auth/invitations";

const deleteInvitationEmailSchema = z.string().trim().email("Correo de invitación inválido");

export async function GET() {
  const auth = await requireApiAuth(["admin"]);
  if (!auth.ok) return auth.response;
  const { supabase } = auth.ctx;

  const { data, error } = await supabase
    .from("owner_invitations")
    .select("email, invited_by, created_at, expires_at, used_at")
    .order("created_at", { ascending: false });

  if (error) return supabaseErrorResponse(error, "No se pudieron cargar las invitaciones");
  return apiOk({
    invitations: data || [],
    defaultExpiryDays: getDefaultOwnerInvitationDays(),
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth(["admin"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  const parsed = await parseJsonBody(request, ownerInvitationSchema, "Datos de invitación inválidos");
  if (!parsed.ok) return parsed.response;

  const email = parsed.data.email.toLowerCase();
  const { data: existing } = await supabase
    .from("owner_invitations")
    .select("email, used_at")
    .eq("email", email)
    .maybeSingle();

  if (existing?.used_at) {
    return apiError(
      "Esta invitación ya fue utilizada por un propietario registrado y no puede sobrescribirse.",
      409
    );
  }

  const expiry = computeInvitationExpiresAt(parsed.data.expiresInDays);
  if (!expiry.ok) {
    return apiError(expiry.error, 400);
  }

  const { error } = await supabase
    .from("owner_invitations")
    .upsert({
      email,
      invited_by: user.id,
      expires_at: expiry.expiresAt,
      used_at: null,
    });

  if (error) return supabaseErrorResponse(error, "No se pudo guardar la invitación");

  await recordAuditEvent({
    actorId: user.id,
    action: "admin.invitation_created",
    entity: "owner_invitations",
    targetType: "invitation",
    targetId: email,
    result: "success",
    details: {
      invited_email: email,
      expires_at: expiry.expiresAt,
      expires_in_days: expiry.days,
    },
  });

  return apiOk(
    { ok: true, email, expires_at: expiry.expiresAt, expiresInDays: expiry.days },
    201
  );
}

export async function DELETE(request: Request) {
  const auth = await requireApiAuth(["admin"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  const { searchParams } = new URL(request.url);
  let rawEmail = searchParams.get("email") || "";
  if (!rawEmail) {
    const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
    if (typeof body?.email === "string") rawEmail = body.email;
  }

  const emailParsed = deleteInvitationEmailSchema.safeParse(rawEmail);
  if (!emailParsed.success) {
    return apiError(emailParsed.error.issues[0]?.message || "Correo de invitación inválido", 400);
  }
  const email = emailParsed.data.toLowerCase();

  const { data: existing } = await supabase
    .from("owner_invitations")
    .select("email, used_at, expires_at")
    .eq("email", email)
    .maybeSingle();

  if (!existing) {
    return apiError("Invitación no encontrada", 404);
  }
  if (existing.used_at) {
    return apiError(
      "No se puede eliminar una invitación ya utilizada porque respalda el registro de un propietario.",
      409
    );
  }

  const { data: deleted, error } = await supabase
    .from("owner_invitations")
    .delete()
    .eq("email", email)
    .is("used_at", null)
    .select("email")
    .maybeSingle();

  if (error) return supabaseErrorResponse(error, "No se pudo eliminar la invitación");
  if (!deleted) {
    return apiError("La invitación ya fue utilizada o eliminada", 409);
  }

  await recordAuditEvent({
    actorId: user.id,
    action: "admin.invitation_deleted",
    entity: "owner_invitations",
    targetType: "invitation",
    targetId: email,
    result: "success",
    details: {
      deleted_email: email,
      previous_expires_at: existing.expires_at ?? null,
    },
  });

  return apiOk({ ok: true, email });
}
