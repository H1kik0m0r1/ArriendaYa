import { z } from "zod";
import { isPastBogotaDate, isValidBogotaDate } from "@/lib/date/bogota";

export const scheduleVisitSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Escribe tu nombre para agendar la visita.")
    .min(2, "Escribe al menos 2 letras en tu nombre.")
    .regex(/^[A-Za-zÁÉÍÓÚáéíóúÑñ\s]+$/, "Usa solo letras y espacios en tu nombre."),
  phone: z
    .string()
    .trim()
    .min(1, "Ingresa tu número de teléfono para que el propietario pueda contactarte.")
    .regex(/^\d{10}$/, "El teléfono debe tener exactamente 10 dígitos, sin espacios ni guiones."),
  date: z
    .string()
    .refine((d) => isValidBogotaDate(d), "Selecciona una fecha válida (AAAA-MM-DD).")
    .refine((d) => !isPastBogotaDate(d), "Elige una fecha igual o posterior a hoy."),
});

export type ScheduleVisitValues = z.infer<typeof scheduleVisitSchema>;

export const calendarEventSchema = z
  .object({
    title: z.string().trim().min(2, "Escribe un título para tu recordatorio o evento."),
    start: z
      .string()
      .refine((d) => isValidBogotaDate(d), "Selecciona una fecha de inicio válida.")
      .refine((d) => !isPastBogotaDate(d), "La fecha de inicio debe ser hoy o una fecha futura."),
    end: z
      .string()
      .refine((d) => isValidBogotaDate(d), "Selecciona una fecha de fin válida.")
      .refine((d) => !isPastBogotaDate(d), "La fecha de fin debe ser hoy o una fecha futura."),
  })
  .refine((d) => d.end >= d.start, {
    message: "La fecha de fin debe ser igual o posterior a la fecha de inicio.",
    path: ["end"],
  });

export type CalendarEventValues = z.infer<typeof calendarEventSchema>;

export const visitStatusPatchSchema = z.object({
  status: z.enum(["aprobada", "rechazada", "reprogramada", "completada", "cancelada"]),
  date: z
    .string()
    .refine((d) => isValidBogotaDate(d), "Fecha inválida (YYYY-MM-DD)")
    .refine((d) => !isPastBogotaDate(d), "La nueva fecha no puede ser anterior a hoy (America/Bogota)")
    .optional(),
});

export type VisitStatusPatchValues = z.infer<typeof visitStatusPatchSchema>;
