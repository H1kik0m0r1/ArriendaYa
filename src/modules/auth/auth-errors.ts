export type AuthErrorContext = "register" | "login" | "reset" | "password_update";

/**
 * Traduce respuestas técnicas o en inglés de Supabase Auth a mensajes cercanos,
 * claros y accionables en español, sin exponer códigos ni detalles internos.
 */
export function translateAuthError(
  rawMessage: string | null | undefined,
  context: AuthErrorContext
): string {
  const msg = (rawMessage || "").trim().toLowerCase();

  if (
    msg.includes("already registered") ||
    msg.includes("already been registered") ||
    msg.includes("user already exists") ||
    msg.includes("user_already_exists") ||
    msg.includes("duplicate")
  ) {
    return "Este correo ya tiene una cuenta. Prueba iniciar sesión o recupera tu contraseña si no la recuerdas.";
  }

  if (
    msg.includes("invalid login credentials") ||
    msg.includes("invalid_credentials") ||
    msg.includes("wrong password")
  ) {
    return "El correo o la contraseña no son correctos. Revísalos e inténtalo de nuevo, o usa \"¿Olvidaste tu contraseña?\".";
  }

  if (msg.includes("email not confirmed") || msg.includes("email_not_confirmed")) {
    return "Aún no has confirmado tu correo. Revisa tu bandeja de entrada (o spam) y abre el enlace de verificación antes de iniciar sesión.";
  }

  if (msg.includes("banned") || msg.includes("suspend")) {
    return "Tu cuenta está suspendida en este momento. Si crees que es un error, comunícate con el administrador.";
  }

  if (
    msg.includes("rate limit") ||
    msg.includes("too many requests") ||
    msg.includes("over_email_send_rate_limit") ||
    msg.includes("for security purposes")
  ) {
    return "Has hecho varios intentos seguidos. Espera unos minutos e inténtalo nuevamente.";
  }

  if (
    msg.includes("should be different") ||
    msg.includes("same password") ||
    msg.includes("same_password")
  ) {
    return "Tu nueva contraseña debe ser diferente a la anterior. Elige otra e inténtalo nuevamente.";
  }

  if (msg.includes("weak password") || msg.includes("password should be at least")) {
    return "Tu contraseña no cumple los requisitos mínimos: usa al menos 8 caracteres con mayúscula, minúscula y número.";
  }

  if (
    msg.includes("unable to validate email") ||
    msg.includes("invalid email") ||
    msg.includes("email address") && msg.includes("invalid")
  ) {
    return "Revisa tu correo. Parece que falta algo en la dirección, por ejemplo: nombre@ejemplo.com.";
  }

  if (
    msg.includes("expired") ||
    msg.includes("invalid token") ||
    msg.includes("otp") ||
    msg.includes("auth session missing") ||
    msg.includes("session_not_found")
  ) {
    if (context === "password_update") {
      return "Este enlace de recuperación venció o ya fue utilizado. Solicita uno nuevo desde \"Recuperar contraseña\".";
    }
    return "Tu sesión venció. Vuelve a iniciar sesión para continuar.";
  }

  if (msg.includes("signups not allowed") || msg.includes("signup_disabled")) {
    return "El registro de cuentas nuevas está desactivado en este momento. Comunícate con el administrador.";
  }

  if (
    msg.includes("failed to fetch") ||
    msg.includes("network") ||
    msg.includes("timeout") ||
    msg.includes("fetch failed")
  ) {
    if (context === "register") {
      return "No pudimos crear tu cuenta en este momento. Comprueba tu conexión e inténtalo nuevamente.";
    }
    if (context === "login") {
      return "No pudimos conectarnos para iniciar sesión. Comprueba tu conexión e inténtalo nuevamente.";
    }
    return "No pudimos conectarnos en este momento. Comprueba tu conexión e inténtalo nuevamente.";
  }

  if (context === "register") {
    return "No pudimos crear tu cuenta en este momento. Revisa tus datos o inténtalo nuevamente en unos segundos.";
  }
  if (context === "login") {
    return "No pudimos iniciar sesión en este momento. Revisa tu correo y contraseña e inténtalo nuevamente.";
  }
  if (context === "reset") {
    return "No pudimos enviar el enlace de recuperación en este momento. Verifica tu correo e inténtalo de nuevo.";
  }
  return "No pudimos actualizar tu contraseña en este momento. Inténtalo nuevamente o solicita un nuevo enlace de recuperación.";
}
