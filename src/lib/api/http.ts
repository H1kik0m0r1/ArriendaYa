import "server-only";
import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { isValidUuid } from "@/lib/storage/private-files";

export { isValidUuid };

export interface SupabaseErrorLike {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

const TECHNICAL_ERROR_PATTERN =
  /\b(relation|column|constraint|violates|syntax error|duplicate key|pg_|postgresql|postgrest|schema|permission denied for|null value in column|invalid input syntax|function .* does not exist)\b/i;

export function apiError(
  error: string,
  status = 400,
  extra?: Record<string, unknown>
): NextResponse {
  return NextResponse.json({ error, ...extra }, { status });
}

export function apiOk<T extends Record<string, unknown>>(
  payload: T,
  status = 200
): NextResponse {
  return NextResponse.json(payload, { status });
}

export function validateUuidParam(
  id: string,
  errorMessage = "El enlace o identificador que estás usando no es válido. Vuelve atrás e inténtalo de nuevo."
): NextResponse | null {
  if (!isValidUuid(id)) {
    return apiError(errorMessage, 400);
  }
  return null;
}

export async function parseJsonBody<T>(
  request: Request,
  schema: ZodType<T>,
  fallbackError = "Revisa los datos ingresados e inténtalo nuevamente."
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      response: apiError(parsed.error.issues[0]?.message || fallbackError, 400),
    };
  }
  return { ok: true, data: parsed.data };
}

export function sanitizeSupabaseError(
  error: SupabaseErrorLike | null | undefined,
  fallbackMessage: string,
  defaultStatus = 400
): { message: string; status: number } {
  if (!error) {
    return { message: fallbackMessage, status: defaultStatus };
  }

  const code = (error.code || "").trim();
  const rawMessage = (error.message || "").trim();

  // P0001 corresponde a RAISE EXCEPTION explícito de nuestros triggers/RPC de dominio
  if (code === "P0001" && rawMessage && !TECHNICAL_ERROR_PATTERN.test(rawMessage)) {
    return { message: rawMessage, status: defaultStatus };
  }

  if (code === "22P02") {
    return { message: "Algunos datos no tienen el formato esperado. Revísalos e inténtalo de nuevo.", status: 400 };
  }
  if (code === "23505") {
    return { message: "Ya existe un registro con estos mismos datos. Revisa tu historial antes de volver a intentarlo.", status: 409 };
  }
  if (code === "23503") {
    return { message: "No encontramos uno de los elementos relacionados. Recarga la página e inténtalo de nuevo.", status: 400 };
  }
  if (code === "23514") {
    return { message: "Algunos valores no cumplen las reglas permitidas. Revisa el formulario e inténtalo nuevamente.", status: 400 };
  }
  if (code === "42501") {
    return { message: "Esta acción no está disponible para tu cuenta o no tienes permisos sobre este elemento.", status: 403 };
  }
  if (code === "PGRST116") {
    return { message: "No encontramos lo que estabas buscando. Puede que ya haya sido eliminado o movido.", status: 404 };
  }
  if (/^(08|53|57|58|XX)/.test(code)) {
    return { message: fallbackMessage, status: 500 };
  }

  // Si no hay código SQL técnico y el mensaje es limpio (p. ej. validación de negocio), preservarlo
  if (!code && rawMessage && rawMessage.length <= 240 && !TECHNICAL_ERROR_PATTERN.test(rawMessage)) {
    return { message: rawMessage, status: defaultStatus };
  }

  return { message: fallbackMessage, status: defaultStatus };
}

export function supabaseErrorResponse(
  error: SupabaseErrorLike | null | undefined,
  fallbackMessage: string,
  defaultStatus = 400,
  extra?: Record<string, unknown>
): NextResponse {
  const { message, status } = sanitizeSupabaseError(error, fallbackMessage, defaultStatus);
  return apiError(message, status, extra);
}
