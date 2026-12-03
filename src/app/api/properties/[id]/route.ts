import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/auth/server-guard";
import {
  hasServerNotificationCapability,
  insertServerNotifications,
} from "@/lib/notifications/server-notify";
import { propertyCharacteristicsServerSchema, propertySchema } from "@/modules/properties/schemas";
import { isValidVideoUrl } from "@/lib/utils";

const MIN_PHOTOS_TO_PUBLISH = 4;

const patchStatusSchema = z.object({
  status: z.enum(["draft", "published", "rented", "paused", "maintenance", "archived"]),
});

const putPropertySchema = propertySchema
  .extend({
    price_period: z.enum(["mes", "dia", "hora"]).default("mes"),
    address: z.string().nullable().optional(),
    latitude: z.number().nullable().optional(),
    longitude: z.number().nullable().optional(),
    contact_phone: z.string().nullable().optional(),
    contact_email: z.string().email("Correo inválido").nullable().optional(),
    contact_social: z.string().nullable().optional(),
    discount_percent: z.number().int().min(0).max(95).optional(),
    discount_until: z.string().nullable().optional(),
    max_rental_days: z.number().int().positive().nullable().optional(),
    floor_area: z.number().positive().nullable().optional(),
    condition: z.enum(["nueva", "usada"]).nullable().optional(),
    available_from: z.string().nullable().optional(),
    requires_cosigner: z.boolean().nullable().optional(),
    deposit_months: z.number().int().min(0).nullable().optional(),
    renter_type: z.enum(["inmobiliaria", "dueño directo"]).nullable().optional(),
    renter_name: z.string().nullable().optional(),
    furnished: z.enum(["amoblado", "semi", "sin amoblar"]).nullable().optional(),
    pets_allowed: z.boolean().nullable().optional(),
    for_new: z.boolean().nullable().optional(),
    video_url: z
      .string()
      .trim()
      .refine((v) => isValidVideoUrl(v), "Usa una URL de YouTube o Vimeo")
      .nullable()
      .optional(),
    whatsapp_contact: z.string().nullable().optional(),
  })
  .and(propertyCharacteristicsServerSchema);

export async function PUT(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const body = await request.json().catch(() => null);
  const parsed = putPropertySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Datos inválidos del inmueble" },
      { status: 400 }
    );
  }

  const { data: prop } = await supabase
    .from("properties")
    .select("id, owner_id")
    .eq("id", id)
    .maybeSingle();

  if (!prop) {
    return NextResponse.json({ error: "Propiedad no encontrada" }, { status: 404 });
  }
  if (prop.owner_id !== user.id && profile.role !== "admin") {
    return NextResponse.json({ error: "No autorizado para editar esta propiedad" }, { status: 403 });
  }

  const d = parsed.data;
  const { error } = await supabase
    .from("properties")
    .update({
      name: d.name,
      type: d.type,
      max_people: d.max_people,
      area_sqm: d.area_sqm,
      location: d.location,
      description: d.description || null,
      rental_type: d.rental_type,
      max_rental_days: d.max_rental_days ?? null,
      price: d.price,
      price_period: d.price_period,
      address: d.address || null,
      latitude: d.latitude ?? null,
      longitude: d.longitude ?? null,
      contact_phone: d.contact_phone || null,
      contact_email: d.contact_email || null,
      contact_social: d.contact_social || null,
      discount_percent: d.discount_percent ?? 0,
      discount_until: d.discount_until ?? null,
      floor_area: d.floor_area ?? null,
      condition: d.condition ?? null,
      available_from: d.available_from || null,
      requires_cosigner: d.requires_cosigner ?? null,
      deposit_months: d.deposit_months ?? null,
      renter_type: d.renter_type ?? null,
      renter_name: d.renter_name || null,
      furnished: d.furnished ?? null,
      pets_allowed: d.pets_allowed ?? null,
      for_new: d.for_new ?? null,
      video_url: d.video_url || null,
      whatsapp_contact: d.whatsapp_contact || null,
      includes_administration: d.includes_administration ?? null,
      administration_fee: d.includes_administration === false ? (d.administration_fee ?? null) : null,
      has_parking: d.has_parking ?? null,
      parking: d.has_parking === true ? (d.parking ?? 1) : d.has_parking === false ? 0 : null,
      parking_type: d.has_parking === true ? (d.parking_type ?? null) : null,
      stratum: d.stratum ?? null,
      property_age_category: d.property_age_category ?? null,
      construction_year: d.construction_year ?? null,
      approximate_age_years: d.approximate_age_years ?? null,
      nearby_centers: d.nearby_centers || null,
      nearby_places: d.nearby_places ?? null,
    })
    .eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}

export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const body = await request.json().catch(() => null);
  const parsed = patchStatusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Estado de inmueble inválido" }, { status: 400 });
  }

  const { data: prop } = await supabase
    .from("properties")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!prop) {
    return NextResponse.json({ error: "Propiedad no encontrada" }, { status: 404 });
  }
  const propRecord = prop as Record<string, unknown>;
  if (propRecord.owner_id !== user.id && profile.role !== "admin") {
    return NextResponse.json({ error: "No autorizado para modificar esta propiedad" }, { status: 403 });
  }

  const moderationStatus =
    typeof propRecord.moderation_status === "string" ? propRecord.moderation_status : "active";
  if (parsed.data.status === "published" && moderationStatus !== "active") {
    return NextResponse.json(
      {
        error:
          "Este inmueble tiene una medida administrativa vigente y no puede publicarse hasta ser restaurado.",
      },
      { status: 409 }
    );
  }

  if (parsed.data.status === "published" && propRecord.status !== "published") {
    const { count } = await supabase
      .from("property_images")
      .select("id", { count: "exact", head: true })
      .eq("property_id", id);

    if ((count ?? 0) < MIN_PHOTOS_TO_PUBLISH) {
      return NextResponse.json(
        {
          error: `Se requieren al menos ${MIN_PHOTOS_TO_PUBLISH} fotografías para publicar este inmueble (actualmente tiene ${count ?? 0}).`,
        },
        { status: 400 }
      );
    }
  }

  const { error } = await supabase
    .from("properties")
    .update({ status: parsed.data.status })
    .eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true, status: parsed.data.status });
}

export async function DELETE(
  _request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, profile, supabase } = auth.ctx;
  const { id } = await ctx.params;

  const { data: prop } = await supabase
    .from("properties")
    .select("id, owner_id, name")
    .eq("id", id)
    .single();

  if (!prop) {
    return NextResponse.json({ error: "Propiedad no encontrada" }, { status: 404 });
  }
  if (prop.owner_id !== user.id && profile.role !== "admin") {
    return NextResponse.json({ error: "No autorizado para eliminar esta propiedad" }, { status: 403 });
  }

  const { data: blockingContracts } = await supabase
    .from("contracts")
    .select("id")
    .eq("property_id", id)
    .in("status", ["pending_signatures", "active", "expiring", "renewed"])
    .limit(1);

  if (blockingContracts && blockingContracts.length > 0) {
    return NextResponse.json(
      { error: "No se puede eliminar una propiedad con contratos vigentes o en firma." },
      { status: 409 }
    );
  }

  const { data: reqs } = await supabase
    .from("rental_requests")
    .select("tenant_id")
    .eq("property_id", id);

  const uniqueTenants = Array.from(
    new Set(((reqs as Array<{ tenant_id: string }> | null) ?? []).map((r) => r.tenant_id))
  );

  if (uniqueTenants.length > 0 && !hasServerNotificationCapability()) {
    return NextResponse.json(
      { error: "Falta SUPABASE_SERVICE_ROLE_KEY para notificar a los solicitantes al retirar la propiedad." },
      { status: 503 }
    );
  }

  const { error: delErr } = await supabase.from("properties").delete().eq("id", id);
  if (delErr) {
    return NextResponse.json({ error: delErr.message }, { status: 400 });
  }

  if (uniqueTenants.length > 0) {
    const notifRes = await insertServerNotifications(
      uniqueTenants.map((tenantId) => ({
        user_id: tenantId,
        type: "property_removed",
        title: "Propiedad retirada",
        message: `La propiedad "${prop.name || "Inmueble"}" ya no se puede solicitar porque ha sido retirada.`,
        link: "/",
      }))
    );
    if (!notifRes.ok) {
      return NextResponse.json(
        { error: `Propiedad eliminada, pero falló el envío de notificaciones: ${notifRes.error}` },
        { status: 502 }
      );
    }
  }

  return NextResponse.json({ ok: true });
}
