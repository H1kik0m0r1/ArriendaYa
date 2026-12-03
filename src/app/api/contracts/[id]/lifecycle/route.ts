import { requireApiAuth } from "@/lib/auth/server-guard";
import {
  apiError,
  apiOk,
  parseJsonBody,
  supabaseErrorResponse,
  validateUuidParam,
} from "@/lib/api/http";
import {
  addMonthsBogota,
  formatBogotaDate,
  getBogotaTodayIso,
  isValidBogotaDate,
} from "@/lib/date/bogota";
import { createAdminClient } from "@/lib/supabase/admin";
import { contractLifecycleSchema } from "@/lib/validators/schemas";
import {
  hasServerNotificationCapability,
  insertServerNotifications,
} from "@/lib/notifications/server-notify";
import { PAYABLE_CONTRACT_STATUSES } from "@/modules/contracts/types";
import { MIN_PHOTOS_TO_PUBLISH } from "@/modules/properties/payload";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const invalidId = validateUuidParam(id, "Identificador de contrato inválido");
  if (invalidId) return invalidId;

  const parsed = await parseJsonBody(request, contractLifecycleSchema, "Acción inválida");
  if (!parsed.ok) return parsed.response;

  if (!hasServerNotificationCapability()) {
    return apiError(
      "Falta SUPABASE_SERVICE_ROLE_KEY para notificar cambios del contrato.",
      503
    );
  }

  const { data: contract } = await supabase
    .from("contracts")
    .select("id, owner_id, tenant_id, property_id, end_date, status, reminder_month_sent, reminder_week_sent")
    .eq("id", id)
    .maybeSingle();

  if (!contract) {
    return apiError("Contrato no encontrado", 404);
  }
  if (contract.owner_id !== user.id) {
    return apiError("Solo el propietario del contrato puede renovarlo o suspenderlo", 403);
  }
  if (
    !PAYABLE_CONTRACT_STATUSES.includes(
      contract.status as (typeof PAYABLE_CONTRACT_STATUSES)[number]
    )
  ) {
    return apiError("Solo contratos activos, próximos a vencer o renovados pueden gestionarse", 409);
  }

  if (parsed.data.action === "renew") {
    const baseYmd =
      contract.end_date && isValidBogotaDate(contract.end_date)
        ? contract.end_date
        : getBogotaTodayIso();
    const newEnd = addMonthsBogota(baseYmd, 12);

    const { data: updatedRenew, error } = await supabase
      .from("contracts")
      .update({
        end_date: newEnd,
        reminder_month_sent: false,
        reminder_week_sent: false,
        status: "active",
      })
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (error) return supabaseErrorResponse(error, "No se pudo renovar el contrato");
    if (!updatedRenew) return apiError("No se pudo aplicar la renovación del contrato", 409);

    const notifRes = await insertServerNotifications([
      {
        user_id: contract.tenant_id,
        type: "contract_renewed",
        title: "Contrato renovado",
        message: `Tu contrato fue renovado hasta ${formatBogotaDate(newEnd)}.`,
        link: `/contracts/${contract.id}`,
      },
    ]);
    if (!notifRes.ok) {
      const rollbackClient = createAdminClient() ?? supabase;
      const { error: rollbackErr } = await rollbackClient
        .from("contracts")
        .update({
          end_date: contract.end_date,
          reminder_month_sent: contract.reminder_month_sent,
          reminder_week_sent: contract.reminder_week_sent,
          status: contract.status,
        })
        .eq("id", id);

      if (rollbackErr) {
        console.error("[contracts/lifecycle] Error revirtiendo renovación:", rollbackErr.message);
        return apiError(
          `Falló la notificación (${notifRes.error}) y tampoco se pudo revertir la renovación.`,
          502,
          { rolledBack: false }
        );
      }

      return apiError(notifRes.error, 502, { rolledBack: true });
    }

    return apiOk({ ok: true, endDate: newEnd });
  }

  // Al suspender, determinar si el inmueble puede republicarse o debe pasar a paused
  // (ej. si tiene moderación administrativa vigente o menos de 4 fotografías)
  const [{ data: propMeta }, { count: photoCount }] = await Promise.all([
    supabase
      .from("properties")
      .select("id, moderation_status")
      .eq("id", contract.property_id)
      .maybeSingle(),
    supabase
      .from("property_images")
      .select("id", { count: "exact", head: true })
      .eq("property_id", contract.property_id),
  ]);

  const moderationStatus =
    typeof (propMeta as { moderation_status?: string } | null)?.moderation_status === "string"
      ? (propMeta as { moderation_status?: string }).moderation_status
      : "active";
  const nextPropertyStatus =
    moderationStatus === "active" && (photoCount ?? 0) >= MIN_PHOTOS_TO_PUBLISH
      ? "published"
      : "paused";

  const { data: updatedSusp, error: suspErr } = await supabase
    .from("contracts")
    .update({ status: "suspended" })
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (suspErr) return supabaseErrorResponse(suspErr, "No se pudo suspender el contrato");
  if (!updatedSusp) return apiError("No se pudo aplicar la suspensión del contrato", 409);

  const { error: propErr } = await supabase
    .from("properties")
    .update({ status: nextPropertyStatus })
    .eq("id", contract.property_id);

  if (propErr) {
    const rollbackClient = createAdminClient() ?? supabase;
    const { error: rbErr } = await rollbackClient.from("contracts").update({ status: contract.status }).eq("id", id);
    if (rbErr) {
      console.error("[contracts/lifecycle] Error revirtiendo suspensión tras fallo en inmueble:", rbErr.message);
    }
    return supabaseErrorResponse(
      propErr,
      "No se pudo actualizar el inmueble al suspender el contrato",
      400,
      { rolledBack: !rbErr }
    );
  }

  const notifRes = await insertServerNotifications([
    {
      user_id: contract.tenant_id,
      type: "contract_suspended",
      title: "Contrato suspendido",
      message: "El propietario ha suspendido el contrato.",
      link: `/contracts/${contract.id}`,
    },
  ]);

  if (!notifRes.ok) {
    const rollbackClient = createAdminClient() ?? supabase;
    const { error: propRbErr } = await rollbackClient.from("properties").update({ status: "rented" }).eq("id", contract.property_id);
    const { error: conRbErr } = await rollbackClient.from("contracts").update({ status: contract.status }).eq("id", id);
    if (propRbErr || conRbErr) {
      console.error("[contracts/lifecycle] Error revirtiendo suspensión:", propRbErr?.message, conRbErr?.message);
      return apiError(
        `Falló la notificación (${notifRes.error}) y la reversión fue incompleta.`,
        502,
        { rolledBack: false }
      );
    }
    return apiError(notifRes.error, 502, { rolledBack: true });
  }

  return apiOk({ ok: true, propertyStatus: nextPropertyStatus });
}
