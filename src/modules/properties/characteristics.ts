import { NEARBY_PLACE_CATEGORIES, PARKING_TYPES, PROPERTY_AGE_CATEGORIES } from "@/lib/constants";
import type { z } from "zod";
import type { propertyCharacteristicsFormSchema } from "./schemas";
import type { NearbyPlaceCategory, ParkingType, Property, PropertyAgeCategory } from "./types";

type CharacteristicsFormValues = z.infer<typeof propertyCharacteristicsFormSchema>;

export function getParkingTypeLabel(type?: ParkingType | null): string {
  return PARKING_TYPES.find((p) => p.value === type)?.label || "";
}

export function getAgeCategoryLabel(category?: PropertyAgeCategory | null): string {
  return PROPERTY_AGE_CATEGORIES.find((a) => a.value === category)?.label || "";
}

export function getNearbyCategoryLabel(category: NearbyPlaceCategory): string {
  return NEARBY_PLACE_CATEGORIES.find((c) => c.value === category)?.label || category;
}

export function buildCharacteristicsPayload(values: CharacteristicsFormValues) {
  const includes_administration =
    values.administration_mode === "true" ? true : values.administration_mode === "false" ? false : null;
  const administration_fee =
    includes_administration === false && values.administration_fee.trim()
      ? Number(values.administration_fee.trim())
      : null;

  const has_parking =
    values.parking_mode === "true" ? true : values.parking_mode === "false" ? false : null;
  const parking =
    has_parking === true && values.parking.trim()
      ? Number(values.parking.trim())
      : has_parking === false
        ? 0
        : null;
  const parking_type = has_parking === true && values.parking_type ? values.parking_type : null;

  const stratum = values.stratum.trim() ? Number(values.stratum.trim()) : null;
  const property_age_category = values.property_age_category || null;
  const construction_year = values.construction_year.trim() ? Number(values.construction_year.trim()) : null;
  const approximate_age_years = values.approximate_age_years.trim()
    ? Number(values.approximate_age_years.trim())
    : null;

  const nearby_places =
    values.nearby_places && values.nearby_places.length > 0
      ? values.nearby_places.map((item) => ({
          category: item.category,
          name: item.name.trim(),
          distance_value: item.distance_value ?? null,
          distance_unit: item.distance_value != null ? (item.distance_unit ?? "m") : null,
        }))
      : null;

  return {
    includes_administration,
    administration_fee,
    has_parking,
    parking,
    parking_type,
    stratum,
    property_age_category,
    construction_year,
    approximate_age_years,
    nearby_centers: values.nearby_centers.trim() || null,
    nearby_places,
  };
}

export function getCharacteristicsFormDefaults(property?: Partial<Property> | null): CharacteristicsFormValues {
  const administration_mode =
    property?.includes_administration === true
      ? "true"
      : property?.includes_administration === false
        ? "false"
        : "";

  const parking_mode =
    property?.has_parking === true
      ? "true"
      : property?.has_parking === false
        ? "false"
        : property?.parking != null && property.parking > 0
          ? "true"
          : property?.parking === 0
            ? "false"
            : "";

  return {
    administration_mode,
    administration_fee:
      administration_mode === "false" && property?.administration_fee != null
        ? String(property.administration_fee)
        : "",
    parking_mode,
    parking: parking_mode === "true" && property?.parking != null ? String(property.parking) : "",
    parking_type: parking_mode === "true" && property?.parking_type ? property.parking_type : "",
    stratum: property?.stratum != null ? String(property.stratum) : "",
    property_age_category:
      property?.property_age_category ||
      (property?.condition === "nueva" ? "nuevo" : ""),
    construction_year: property?.construction_year != null ? String(property.construction_year) : "",
    approximate_age_years:
      property?.approximate_age_years != null ? String(property.approximate_age_years) : "",
    nearby_centers: property?.nearby_centers || "",
    nearby_places: Array.isArray(property?.nearby_places) ? property.nearby_places : [],
  };
}

export function formatAdministrationSummary(property: Property): {
  mode: "included" | "separate" | "unspecified";
  shortBadge: string | null;
  detailLabel: string;
  fee: number | null;
  estimatedMonthlyTotal: number | null;
} {
  if (property.includes_administration === true) {
    return {
      mode: "included",
      shortBadge: "Admin. incluida",
      detailLabel: "Administración incluida en el canon",
      fee: null,
      estimatedMonthlyTotal: property.price_period === "mes" ? property.price : null,
    };
  }
  if (property.includes_administration === false) {
    const fee =
      property.administration_fee != null && Number(property.administration_fee) > 0
        ? Number(property.administration_fee)
        : null;
    return {
      mode: "separate",
      shortBadge: fee
        ? `+ $${new Intl.NumberFormat("es-CO").format(fee)} admin.`
        : "Admin. aparte",
      detailLabel: fee
        ? `No incluida — se paga aparte ($${new Intl.NumberFormat("es-CO").format(fee)}/mes)`
        : "No incluida — se paga aparte (valor por confirmar)",
      fee,
      estimatedMonthlyTotal:
        property.price_period === "mes" && fee != null ? Number(property.price) + fee : null,
    };
  }
  return {
    mode: "unspecified",
    shortBadge: null,
    detailLabel: "No especificada por el propietario",
    fee: null,
    estimatedMonthlyTotal: null,
  };
}

export function formatParkingSummary(property: Property): {
  state: "yes" | "no" | "unspecified";
  shortLabel: string | null;
  detailLabel: string;
} {
  if (property.has_parking === false || (property.has_parking == null && property.parking === 0)) {
    return {
      state: "no",
      shortLabel: "Sin parqueadero",
      detailLabel: "No dispone de parqueadero",
    };
  }
  if (property.has_parking === true || (property.parking != null && property.parking > 0)) {
    const count = property.parking && property.parking > 0 ? property.parking : 1;
    const typeLabel = getParkingTypeLabel(property.parking_type);
    const countText = count === 1 ? "1 parqueadero" : `${count} parqueaderos`;
    return {
      state: "yes",
      shortLabel: typeLabel ? `${count} parq. · ${typeLabel}` : countText,
      detailLabel: typeLabel ? `${countText} (${typeLabel})` : countText,
    };
  }
  return {
    state: "unspecified",
    shortLabel: null,
    detailLabel: "No especificado",
  };
}
