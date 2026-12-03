import { z } from "zod";

export const paymentCreateSchema = z.object({
  contractId: z.string().uuid("Selecciona un contrato válido para registrar el pago."),
  amount: z.coerce.number().positive("Ingresa un monto mayor a cero."),
  concept: z.string().trim().min(2, "Escribe el concepto del pago (ej. Canon de abril).").max(200),
  receiptPath: z.string().trim().optional(),
});

export const paymentFormSchema = z.object({
  contractId: z.string().min(1, "Selecciona un contrato vigente para continuar."),
  amount: z
    .string()
    .trim()
    .refine((v) => v.length > 0 && Number.isFinite(Number(v)) && Number(v) > 0, "Ingresa un monto mayor a cero."),
  concept: z.string().trim().min(2, "Escribe el concepto del pago (ej. Canon de abril).").max(200),
});

export type PaymentFormValues = z.infer<typeof paymentFormSchema>;

export const paymentConfirmSchema = z.object({
  status: z.enum(["confirmado", "rechazado"]),
});

export const paymentReceiptAttachSchema = z.object({
  receiptPath: z.string().trim().min(5, "Sube un comprobante válido antes de enviarlo."),
});

export const expenseCreateSchema = z.object({
  propertyId: z.string().uuid("Selecciona un inmueble válido para registrar el gasto."),
  type: z.string().trim().min(2, "Indica el tipo de gasto (ej. Administración o Mantenimiento).").max(120),
  amount: z.coerce.number().positive("Ingresa un valor mayor a cero."),
  period: z.string().trim().min(2, "Indica el período del gasto (ej. 2026-11).").max(40),
});

export const expenseFormSchema = z.object({
  propertyId: z.string().min(1, "Selecciona un inmueble para registrar el gasto."),
  type: z.string().trim().min(2, "Indica el tipo de gasto (ej. Administración o Mantenimiento).").max(120),
  amount: z
    .string()
    .trim()
    .refine((v) => v.length > 0 && Number.isFinite(Number(v)) && Number(v) > 0, "Ingresa un valor mayor a cero."),
  period: z.string().trim().min(2, "Indica el período del gasto (ej. 2026-11).").max(40),
});

export type ExpenseFormValues = z.infer<typeof expenseFormSchema>;
