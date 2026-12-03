import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/auth/server-guard";
import { propertyCharacteristicsServerSchema, propertySchema } from "@/modules/properties/schemas";

const createPropertyPayloadSchema = propertySchema
  .extend({
    price_period: z.enum(["mes", "dia", "hora"]).default("mes"),
    address: z.string().nullable().optional(),
    latitude: z.number().nullable().optional(),
    longitude: z.number().nullable().optional(),
    contact_phone: z.string().nullable().optional(),
    status: z.enum(["draft", "published"]).optional(),
  })
  .and(propertyCharacteristicsServerSchema);

export async function POST(request: Request) {
  const auth = await requireApiAuth(["owner", "admin"]);
  if (!auth.ok) return auth.response;
  const { user, supabase } = auth.ctx;

  const body = await request.json().catch(() => null);
  const parsed = createPropertyPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Datos del inmueble inválidos" },
      { status: 400 }
    );
  }

  // Al crear inicialmente nunca se permite publicar sin las 4 fotografías previas en property_images
  if (parsed.data.status === "published") {
    return NextResponse.json(
      {
        error:
          "Se requieren al menos 4 fotografías cargadas antes de publicar un inmueble nuevo.",
      },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const { data: created, error } = await supabase
    .from("properties")
    .insert({
      owner_id: user.id,
      name: d.name,
      type: d.type,
      max_people: d.max_people,
      area_sqm: d.area_sqm,
      location: d.location,
      description: d.description || null,
      rental_type: d.rental_type,
      price: d.price,
      price_period: d.price_period,
      address: d.address || null,
      latitude: d.latitude ?? null,
      longitude: d.longitude ?? null,
      contact_phone: d.contact_phone || null,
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
      status: "draft",
    })
    .select("*")
    .single();

  if (error || !created) {
    return NextResponse.json(
      { error: error?.message || "No se pudo crear el borrador del inmueble" },
      { status: 400 }
    );
  }

  return NextResponse.json({ property: created }, { status: 201 });
}
