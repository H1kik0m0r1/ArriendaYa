import { z } from "zod";
import { isValidBogotaDate } from "@/lib/date/bogota";
import { isValidVideoUrl } from "@/lib/utils";

const CURRENT_YEAR = new Date().getFullYear();

const positiveIntString = (msg: string) =>
  z
    .string()
    .trim()
    .refine((v) => /^\d+$/.test(v) && Number(v) > 0, msg);

const positiveNumberString = (msg: string) =>
  z
    .string()
    .trim()
    .refine((v) => v.length > 0 && Number.isFinite(Number(v)) && Number(v) > 0, msg);

export const parkingTypeSchema = z.enum(["privado", "cubierto", "descubierto", "compartido"]);
export const propertyAgeCategorySchema = z.enum(["nuevo", "usado_reciente", "antiguo"]);
export const nearbyPlaceCategorySchema = z.enum([
  "mall",
  "school",
  "university",
  "medical",
  "supermarket",
  "park",
  "transit",
]);

export const nearbyPlaceItemSchema = z
  .object({
    category: nearbyPlaceCategorySchema,
    name: z.string().trim().min(2, "Indica el nombre del lugar").max(120, "Máximo 120 caracteres"),
    distance_value: z.number().positive("La distancia debe ser mayor a 0").max(50000).nullable().optional(),
    distance_unit: z.enum(["m", "km"]).nullable().optional(),
  })
  .superRefine((item, ctx) => {
    if (item.distance_value != null && !item.distance_unit) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["distance_unit"],
        message: "Selecciona la unidad de distancia (m o km)",
      });
    }
  });

/** Campos ampliados reutilizables para API (POST /api/properties y PUT /api/properties/[id]) */
export const propertyCharacteristicsServerSchema = z
  .object({
    includes_administration: z.boolean().nullable().optional(),
    administration_fee: z.number().nonnegative("La administración debe ser mayor o igual a 0").nullable().optional(),
    has_parking: z.boolean().nullable().optional(),
    parking: z.number().int("Cantidad de espacios entera").min(0).max(50).nullable().optional(),
    parking_type: parkingTypeSchema.nullable().optional(),
    stratum: z
      .number()
      .int("El estrato debe ser entero")
      .min(1, "El estrato debe estar entre 1 y 6")
      .max(6, "El estrato debe estar entre 1 y 6")
      .nullable()
      .optional(),
    property_age_category: propertyAgeCategorySchema.nullable().optional(),
    construction_year: z
      .number()
      .int("Año de construcción inválido")
      .min(1850, "Año de construcción mínimo 1850")
      .max(CURRENT_YEAR + 1, `Año máximo ${CURRENT_YEAR + 1}`)
      .nullable()
      .optional(),
    approximate_age_years: z
      .number()
      .int("Años de antigüedad inválidos")
      .min(0, "Mínimo 0 años")
      .max(250, "Máximo 250 años")
      .nullable()
      .optional(),
    nearby_centers: z.string().trim().max(300).nullable().optional(),
    nearby_places: z.array(nearbyPlaceItemSchema).max(25).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.includes_administration === true && data.administration_fee != null && data.administration_fee > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["administration_fee"],
        message: "No registres valor separado si la administración está incluida en el canon",
      });
    }
    if (data.has_parking === true && (data.parking == null || data.parking < 1)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parking"],
        message: "Indica al menos 1 espacio de parqueadero",
      });
    }
    if (data.has_parking === false && data.parking != null && data.parking > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parking"],
        message: "Si no dispone de parqueadero, la cantidad debe ser 0",
      });
    }
  });

export const propertySchema = z.object({
  name: z.string().trim().min(1, "Completa el nombre del inmueble para continuar."),
  type: z.string().min(1, "Selecciona el tipo de inmueble."),
  max_people: z.coerce.number().int().positive("Indica una capacidad de al menos 1 persona."),
  area_sqm: z.coerce.number().positive("Indica un área en m² mayor a cero."),
  location: z.string().trim().min(1, "Indica la ciudad o barrio donde está ubicado el inmueble."),
  description: z.string().optional(),
  rental_type: z.enum(["vivienda", "recreativo"]),
  price: z.coerce.number().positive("Ingresa un canon o precio mayor a cero."),
});

export const propertyCharacteristicsFormSchema = z
  .object({
    administration_mode: z.enum(["", "true", "false"]),
    administration_fee: z.string().trim(),
    parking_mode: z.enum(["", "true", "false"]),
    parking: z.string().trim(),
    parking_type: z.enum(["", "privado", "cubierto", "descubierto", "compartido"]),
    stratum: z
      .string()
      .trim()
      .refine((v) => v === "" || /^[1-6]$/.test(v), "El estrato debe estar entre 1 y 6"),
    property_age_category: z.enum(["", "nuevo", "usado_reciente", "antiguo"]),
    construction_year: z
      .string()
      .trim()
      .refine(
        (v) => v === "" || (/^\d{4}$/.test(v) && Number(v) >= 1850 && Number(v) <= CURRENT_YEAR + 1),
        `Ingresa un año entre 1850 y ${CURRENT_YEAR + 1}`
      ),
    approximate_age_years: z
      .string()
      .trim()
      .refine(
        (v) => v === "" || (/^\d+$/.test(v) && Number(v) >= 0 && Number(v) <= 250),
        "Ingresa años válidos entre 0 y 250"
      ),
    nearby_centers: z.string(),
    nearby_places: z.array(nearbyPlaceItemSchema).max(25),
  })
  .superRefine((data, ctx) => {
    if (data.administration_mode === "false" && data.administration_fee !== "") {
      if (!/^\d+$/.test(data.administration_fee) || Number(data.administration_fee) < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["administration_fee"],
          message: "Ingresa un valor numérico válido para la administración",
        });
      }
    }
    if (data.parking_mode === "true") {
      if (!/^\d+$/.test(data.parking) || Number(data.parking) < 1 || Number(data.parking) > 50) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["parking"],
          message: "Indica la cantidad de espacios (mínimo 1)",
        });
      }
    }
  });

export const propertyWizardSchema = propertyCharacteristicsFormSchema.and(
  z.object({
    name: z.string().trim().min(2, "Indica un nombre válido"),
    type: z.string().min(1, "Requerido"),
    location: z.string().trim().min(2, "Indica la ubicación"),
    rental_type: z.enum(["vivienda", "recreativo"]),
    max_people: positiveIntString("Mínimo 1 persona"),
    description: z.string(),
    area_sqm: positiveNumberString("Indica los m²"),
    price: positiveNumberString("Indica un precio válido"),
    price_period: z.enum(["mes", "dia", "hora"]),
    address: z.string(),
    contact_phone: z
      .string()
      .trim()
      .refine((v) => !v || /^\d{10}$/.test(v), "Debe tener 10 dígitos"),
  })
);

export type PropertyWizardValues = z.infer<typeof propertyWizardSchema>;

export const propertyEditSchema = propertyCharacteristicsFormSchema
  .and(
    z.object({
      name: z.string().trim().min(2, "El nombre es obligatorio"),
      type: z.string().min(1, "Requerido"),
      max_people: positiveIntString("Mínimo 1 persona"),
      area_sqm: positiveNumberString("Debe ser mayor a 0"),
      location: z.string().trim().min(2, "La ubicación es obligatoria"),
      description: z.string(),
      rental_type: z.enum(["vivienda", "recreativo"]),
      has_max_days: z.boolean(),
      max_rental_days: z.string(),
      price: positiveNumberString("El precio debe ser mayor a 0"),
      price_period: z.enum(["mes", "dia", "hora"]),
      contact_phone: z
        .string()
        .trim()
        .refine((v) => !v || /^\d{10}$/.test(v), "Debe tener 10 dígitos"),
      contact_email: z
        .string()
        .trim()
        .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Correo inválido"),
      contact_social: z.string(),
      discount_percent: z
        .string()
        .trim()
        .refine((v) => v === "" || (/^\d+$/.test(v) && Number(v) >= 0 && Number(v) <= 95), "Entre 0 y 95%"),
      discount_until: z
        .string()
        .refine((v) => !v || isValidBogotaDate(v), "Fecha límite de descuento inválida (YYYY-MM-DD)"),
      address: z.string(),
      floor_area: z.string(),
      condition: z.enum(["nueva", "usada"]),
      available_from: z
        .string()
        .refine((v) => !v || isValidBogotaDate(v), "Fecha de disponibilidad inválida (YYYY-MM-DD)"),
      requires_cosigner: z.boolean(),
      deposit_months: z.string(),
      renter_type: z.enum(["inmobiliaria", "dueño directo"]),
      renter_name: z.string(),
      furnished: z.enum(["amoblado", "semi", "sin amoblar"]),
      pets_allowed: z.boolean(),
      for_new: z.boolean(),
      video_url: z
        .string()
        .trim()
        .refine(
          (v) => isValidVideoUrl(v),
          "Usa un enlace seguro de YouTube o Vimeo (debe empezar por https://)."
        ),
      whatsapp_contact: z.string(),
    })
  )
  .refine(
    (v) => !v.has_max_days || !v.max_rental_days || Number(v.max_rental_days) > 0,
    { message: "Indica un máximo de días válido", path: ["max_rental_days"] }
  );

export type PropertyEditValues = z.infer<typeof propertyEditSchema>;

export const savedListSchema = z.object({
  name: z.string().trim().min(2, "Nombre muy corto").max(60, "Máximo 60 caracteres"),
});

export type SavedListValues = z.infer<typeof savedListSchema>;
