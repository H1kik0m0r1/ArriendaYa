export const DEFAULT_OWNER_INVITATION_DAYS = 7;
export const MIN_OWNER_INVITATION_DAYS = 1;
export const MAX_OWNER_INVITATION_DAYS = 90;

/**
 * Resuelve la vigencia predeterminada en días desde la variable de entorno
 * `OWNER_INVITATION_DEFAULT_DAYS` (si existe y está dentro de 1..90) o usa 7 días.
 */
export function getDefaultOwnerInvitationDays(envValue?: string | undefined): number {
  const raw = envValue ?? (typeof process !== "undefined" ? process.env.OWNER_INVITATION_DEFAULT_DAYS : undefined);
  if (!raw) return DEFAULT_OWNER_INVITATION_DAYS;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed)) return DEFAULT_OWNER_INVITATION_DAYS;
  if (parsed < MIN_OWNER_INVITATION_DAYS || parsed > MAX_OWNER_INVITATION_DAYS) {
    return DEFAULT_OWNER_INVITATION_DAYS;
  }
  return parsed;
}

/**
 * Calcula una fecha ISO futura de expiración para una invitación de propietario.
 */
export function computeInvitationExpiresAt(
  expiresInDays?: number | null,
  nowMs = Date.now(),
  envDefaultDays?: string
): { ok: true; expiresAt: string; days: number } | { ok: false; error: string } {
  const days = expiresInDays ?? getDefaultOwnerInvitationDays(envDefaultDays);
  if (!Number.isInteger(days) || days < MIN_OWNER_INVITATION_DAYS || days > MAX_OWNER_INVITATION_DAYS) {
    return {
      ok: false,
      error: `La vigencia debe estar entre ${MIN_OWNER_INVITATION_DAYS} y ${MAX_OWNER_INVITATION_DAYS} días`,
    };
  }
  const targetMs = nowMs + days * 86_400_000;
  if (!Number.isFinite(targetMs) || targetMs <= nowMs) {
    return { ok: false, error: "La fecha de expiración debe ser futura" };
  }
  return { ok: true, expiresAt: new Date(targetMs).toISOString(), days };
}

export function isInvitationExpired(
  expiresAt: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!expiresAt) return false;
  const expMs = new Date(expiresAt).getTime();
  if (Number.isNaN(expMs)) return true;
  return expMs <= nowMs;
}

export function getInvitationStatus(
  invitation: { used_at?: string | null; expires_at?: string | null },
  nowMs = Date.now()
): "used" | "expired" | "pending" {
  if (invitation.used_at) return "used";
  if (isInvitationExpired(invitation.expires_at, nowMs)) return "expired";
  return "pending";
}

export function canAcceptOwnerInvitation(
  invitation: { used_at?: string | null; expires_at?: string | null },
  nowMs = Date.now()
): boolean {
  return getInvitationStatus(invitation, nowMs) === "pending";
}
