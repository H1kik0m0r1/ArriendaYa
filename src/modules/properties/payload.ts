import { z } from "zod";
import { endOfBogotaDayIso, isValidBogotaDate } from "@/lib/date/bogota";
import { isValidVideoUrl, toSafeVideoEmbedUrl } from "@/lib/utils";
import {
  propertyCharacteristicsServerSchema,
  propertySchema,
} from "@/modules/properties/schemas";

export const CONTRACT_LOCKED_PROPERTY_FIELDS = [
  "name",
  "type",
  "location",
  "address",
  "area_sqm",
  "max_people",
  "rental_type",
  "price",
  "price_period",
  "max_rental_days",
  "includes_administration",
  "administration_fee",
  "deposit_months",
  "requires_cosigner",
  "furnished",
  "pets_allowed",
  "has_parking",
  "parking",
  "parking_type",
  "stratum",
] as const;

function normalizeLockedFieldValue(value: unknown): string | number | boolean | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  return String(value).trim();
}

export function findChangedContractLockedFields(
  existing: Record<string, unknown>,
  nextRecord: Record<string, unknown>
): string[] {
  const changed: string[] = [];
  for (const field of CONTRACT_LOCKED_PROPERTY_FIELDS) {
    if (normalizeLockedFieldValue(existing[field]) !== normalizeLockedFieldValue(nextRecord[field])) {
      changed.push(field);
    }
  }
  return changed;
}

const YMD_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidOptionalDiscountUntil(value: string | null | undefined): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (YMD_DATE_RE.test(trimmed)) return isValidBogotaDate(trimmed);
  return !Number.isNaN(new Date(trimmed).getTime());
}

function normalizeDiscountUntil(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (YMD_DATE_RE.test(trimmed)) return endOfBogotaDayIso(trimmed);
  return trimmed;
}

export const MIN_PHOTOS_TO_PUBLISH = 4;

export const patchPropertyStatusSchema = z.object({
  status: z.enum(["draft", "published", "rented", "paused", "maintenance", "archived"]),
});

export const createPropertyPayloadSchema = propertySchema
  .extend({
    price_period: z.enum(["mes", "dia", "hora"]).default("mes"),
    address: z.string().nullable().optional(),
    latitude: z.number().nullable().optional(),
    longitude: z.number().nullable().optional(),
    contact_phone: z.string().nullable().optional(),
    status: z.enum(["draft", "published"]).optional(),
  })
  .and(propertyCharacteristicsServerSchema);

export const updatePropertyPayloadSchema = propertySchema
  .extend({
    price_period: z.enum(["mes", "dia", "hora"]).default("mes"),
    address: z.string().nullable().optional(),
    latitude: z.number().nullable().optional(),
    longitude: z.number().nullable().optional(),
    contact_phone: z.string().nullable().optional(),
    contact_email: z.string().email("Correo inválido").nullable().optional(),
    contact_social: z.string().nullable().optional(),
    discount_percent: z.number().int().min(0).max(95).optional(),
    discount_until: z
      .string()
      .refine((v) => isValidOptionalDiscountUntil(v), "Fecha límite de descuento inválida")
      .nullable()
      .optional(),
    max_rental_days: z.number().int().positive().nullable().optional(),
    floor_area: z.number().positive().nullable().optional(),
    condition: z.enum(["nueva", "usada"]).nullable().optional(),
    available_from: z
      .string()
      .refine((v) => !v || isValidBogotaDate(v), "Fecha de disponibilidad inválida (YYYY-MM-DD)")
      .nullable()
      .optional(),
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

export type CreatePropertyPayload = z.infer<typeof createPropertyPayloadSchema>;
export type UpdatePropertyPayload = z.infer<typeof updatePropertyPayloadSchema>;

/**
 * Normaliza los campos comunes de características colombianas (administración,
 * parqueadero, estrato, antigüedad y sitios cercanos) para inserción o actualización.
 */
export function buildSharedPropertyWriteFields(
  d: CreatePropertyPayload | UpdatePropertyPayload
) {
  return {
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
    administration_fee:
      d.includes_administration === false ? (d.administration_fee ?? null) : null,
    has_parking: d.has_parking ?? null,
    parking:
      d.has_parking === true ? (d.parking ?? 1) : d.has_parking === false ? 0 : null,
    parking_type: d.has_parking === true ? (d.parking_type ?? null) : null,
    stratum: d.stratum ?? null,
    property_age_category: d.property_age_category ?? null,
    construction_year: d.construction_year ?? null,
    approximate_age_years: d.approximate_age_years ?? null,
    nearby_centers: d.nearby_centers || null,
    nearby_places: d.nearby_places ?? null,
  };
}

export function buildPropertyCreateRecord(ownerId: string, d: CreatePropertyPayload) {
  return {
    owner_id: ownerId,
    ...buildSharedPropertyWriteFields(d),
    status: "draft" as const,
  };
}

export function buildPropertyUpdateRecord(d: UpdatePropertyPayload) {
  return {
    ...buildSharedPropertyWriteFields(d),
    max_rental_days: d.max_rental_days ?? null,
    contact_email: d.contact_email || null,
    contact_social: d.contact_social || null,
    discount_percent: d.discount_percent ?? 0,
    discount_until: normalizeDiscountUntil(d.discount_until),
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
    video_url: d.video_url ? toSafeVideoEmbedUrl(d.video_url) : null,
    whatsapp_contact: d.whatsapp_contact || null,
  };
}
