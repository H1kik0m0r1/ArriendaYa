import { z } from "zod";

export const createRentalRequestSchema = z
  .object({
    propertyId: z.string().uuid("Propiedad inválida"),
    applicantFullName: z
      .string()
      .trim()
      .min(2, "Ingresa tu nombre completo (mínimo 2 caracteres)")
      .max(120, "Máximo 120 caracteres"),
    applicantPhone: z
      .string()
      .trim()
      .regex(/^[0-9+\-\s()]{7,20}$/, "Ingresa un teléfono válido (7 a 20 caracteres)"),
    rentalReason: z
      .string()
      .trim()
      .min(5, "Describe el motivo de arriendo (mínimo 5 caracteres)")
      .max(1000, "Máximo 1000 caracteres"),
    householdSize: z
      .number()
      .int("Debe ser un número entero")
      .min(1, "Debe haber al menos 1 integrante en el hogar")
      .max(50, "Máximo 50 integrantes"),
    hasChildren: z.boolean(),
    childrenCount: z.number().int("Debe ser un número entero").min(0).max(30),
    hasPets: z.boolean(),
    petsType: z.string().trim().max(80, "Máximo 80 caracteres").nullable().optional(),
    petsCount: z.number().int("Debe ser un número entero").min(0).max(30),
    additionalInfo: z.string().trim().max(1500, "Máximo 1500 caracteres").nullable().optional(),
    truthDeclarationAccepted: z
      .boolean()
      .refine((v) => v === true, "Debes aceptar la declaración de veracidad para enviar la solicitud"),
    signatureDataUrl: z
      .string()
      .trim()
      .startsWith("data:image/png;base64,", "Debes registrar tu firma manuscrita antes de enviar"),
  })
  .superRefine((data, ctx) => {
    if (data.hasChildren && data.childrenCount < 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["childrenCount"],
        message: "Indica cuántos hijos o menores convivirán (mínimo 1)",
      });
    }
    if (data.hasPets) {
      if (data.petsCount < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["petsCount"],
          message: "Indica la cantidad de mascotas (mínimo 1)",
        });
      }
      if (!data.petsType || data.petsType.trim().length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["petsType"],
          message: "Indica el tipo de mascota (ej. perro, gato)",
        });
      }
    }
  });

export type CreateRentalRequestPayload = z.infer<typeof createRentalRequestSchema>;

export const requestTransitionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("first_accept") }),
  z.object({ action: z.literal("first_reject"), reason: z.string().trim().min(3, "Indica el motivo del rechazo") }),
  z.object({ action: z.literal("second_accept") }),
  z.object({ action: z.literal("second_reject"), reason: z.string().trim().min(3, "Indica el motivo del rechazo") }),
  z.object({
    action: z.literal("second_return"),
    returnMessage: z.string().trim().min(3, "Indica qué documento falta o debe corregirse"),
  }),
  z.object({
    action: z.literal("submit_docs"),
    laborProfile: z.enum(["empleado", "independiente", "pensionado"]),
    hasCosigner: z.boolean(),
    cosignerRequiresProperty: z.boolean(),
    durationValue: z.number().int().positive("Indica una duración válida"),
    durationUnit: z.enum(["dias", "meses", "horas"]),
    documents: z
      .array(
        z.object({
          docType: z.string().trim().min(1),
          filePath: z.string().trim().min(1),
        })
      )
      .min(1, "Debes adjuntar al menos un documento"),
  }),
  z.object({ action: z.literal("cancel"), reason: z.string().trim().optional() }),
]);

export const requestDocsFormSchema = z.object({
  laborProfile: z.enum(["empleado", "independiente", "pensionado"]),
  hasCosigner: z.boolean(),
  cosignerRequiresProperty: z.boolean(),
  durationValue: z
    .string()
    .trim()
    .refine((v) => /^\d+$/.test(v) && Number(v) > 0, "Indica la duración deseada"),
  durationUnit: z.enum(["dias", "meses", "horas"]),
});

export type RequestDocsFormValues = z.infer<typeof requestDocsFormSchema>;

export const requestNoteSchema = z.object({
  text: z.string().trim().min(1, "Escribe una observación").max(2000, "Máximo 2000 caracteres"),
});

export const documentReviewSchema = z.object({
  status: z.enum(["aprobado", "rechazado"]),
});

export const personalDocSchema = z.object({
  type: z.string().trim().min(2, "Indica el tipo de documento").max(80),
});

export type PersonalDocFormValues = z.infer<typeof personalDocSchema>;
