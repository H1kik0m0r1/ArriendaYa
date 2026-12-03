import { z } from "zod";
import { isValidBogotaDate } from "@/lib/date/bogota";

export const contractTermsSchema = z
  .object({
    terms: z.string().trim().min(10, "Los términos deben tener al menos 10 caracteres"),
    startDate: z
      .string()
      .refine((v) => isValidBogotaDate(v), "Fecha de inicio inválida"),
    endDate: z
      .string()
      .refine((v) => isValidBogotaDate(v), "Fecha de fin inválida"),
  })
  .refine((d) => d.endDate >= d.startDate, {
    message: "La fecha de fin debe ser posterior a la de inicio",
    path: ["endDate"],
  });

export type ContractTermsValues = z.infer<typeof contractTermsSchema>;

export const contractSignSchema = z.object({
  signatureDataUrl: z
    .string()
    .max(3_000_000, "La firma excede el tamaño máximo permitido")
    .startsWith("data:image/png;base64,", "Firma PNG inválida"),
});

export const contractLifecycleSchema = z.object({
  action: z.enum(["renew", "suspend"]),
});
