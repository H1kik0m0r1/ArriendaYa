import { z } from "zod";

export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Ingresa tu correo electrónico para continuar.")
    .email("Revisa tu correo. Parece que falta algo en la dirección, por ejemplo: nombre@ejemplo.com."),
  password: z.string().min(1, "Ingresa tu contraseña para continuar."),
});

export type LoginFormValues = z.infer<typeof loginSchema>;

export const strongPasswordSchema = z
  .string()
  .min(1, "Crea una contraseña para continuar.")
  .min(8, "Tu contraseña debe tener al menos 8 caracteres.")
  .regex(/[A-Z]/, "Incluye al menos una letra mayúscula (A-Z) en tu contraseña.")
  .regex(/[a-z]/, "Incluye al menos una letra minúscula (a-z) en tu contraseña.")
  .regex(/\d/, "Incluye al menos un número (0-9) en tu contraseña.");

export const registerSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(1, "Completa tu nombre completo para continuar.")
    .min(2, "Escribe al menos 2 letras en tu nombre.")
    .regex(/^[A-Za-zÁÉÍÓÚáéíóúÑñ\s]+$/, "Usa solo letras y espacios en tu nombre completo."),
  phone: z
    .string()
    .trim()
    .min(1, "Ingresa tu número de celular para continuar.")
    .regex(/^\d{10}$/, "El número de celular debe tener exactamente 10 dígitos, sin espacios ni guiones."),
  email: z
    .string()
    .trim()
    .min(1, "Ingresa tu correo electrónico para continuar.")
    .email("Revisa tu correo. Parece que falta algo en la dirección, por ejemplo: nombre@ejemplo.com."),
  password: strongPasswordSchema,
  terms: z
    .boolean()
    .refine((v) => v, "Para crear tu cuenta, primero debes aceptar los términos y condiciones."),
});

export type RegisterFormValues = z.infer<typeof registerSchema>;

export const forgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Ingresa el correo con el que te registraste.")
    .email("Revisa tu correo. Parece que falta algo en la dirección, por ejemplo: nombre@ejemplo.com."),
});

export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z
  .object({
    password: strongPasswordSchema,
    confirmPassword: z.string().min(1, "Confirma tu nueva contraseña para continuar."),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Las contraseñas no coinciden. Revísalas e inténtalo otra vez.",
    path: ["confirmPassword"],
  });

export type ResetPasswordFormValues = z.infer<typeof resetPasswordSchema>;

export const profileUpdateSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(1, "Completa tu nombre completo para continuar.")
    .min(2, "Escribe al menos 2 letras en tu nombre.")
    .regex(/^[A-Za-zÁÉÍÓÚáéíóúÑñ\s]+$/, "Usa solo letras y espacios en tu nombre completo."),
  phone: z
    .string()
    .trim()
    .min(1, "Ingresa tu número de celular para continuar.")
    .regex(/^\d{10}$/, "El número de celular debe tener exactamente 10 dígitos, sin espacios ni guiones."),
});

export type ProfileUpdateFormValues = z.infer<typeof profileUpdateSchema>;

export const ownerInvitationSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Ingresa el correo del propietario para continuar.")
    .email("Revisa el correo ingresado. Ejemplo válido: nombre@ejemplo.com."),
  expiresInDays: z.coerce
    .number()
    .int("La vigencia debe ser un número entero de días.")
    .min(1, "La vigencia mínima es de 1 día.")
    .max(90, "La vigencia máxima permitida es de 90 días.")
    .optional(),
});

export type OwnerInvitationFormValues = z.infer<typeof ownerInvitationSchema>;

export function safeRedirectPath(raw: string | null | undefined, fallback = "/"): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return fallback;
  }
  return trimmed;
}

export function evaluatePasswordStrength(password: string): {
  level: number;
  label: string;
  color: string;
} {
  if (!password) return { level: 0, label: "", color: "" };
  let score = 0;
  if (password.length >= 8) score++;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
  if (/\d/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;
  if (score <= 1) return { level: 1, label: "Bajo", color: "text-red-600" };
  if (score === 2) return { level: 2, label: "Medio", color: "text-yellow-600" };
  return { level: 3, label: "Alto", color: "text-green-600" };
}
