import { getDataSourceMode, isDemoMode } from "@/lib/config/env";
import { createClient } from "@/lib/supabase/client";
import { apiJsonFetch, errResult, okResult, type ServiceResult } from "@/modules/shared/service-result";
import { translateAuthError } from "./auth-errors";
import {
  deleteDemoInvitation,
  getUserRoleById,
  insertDemoInvitation,
  listDemoInvitations,
  updateOwnProfile,
} from "./repository";
import { computeInvitationExpiresAt } from "./invitations";
import type {
  ForgotPasswordFormValues,
  LoginFormValues,
  ProfileUpdateFormValues,
  RegisterFormValues,
  ResetPasswordFormValues,
} from "./schemas";
import { getHomePathForRole, type OwnerInvitation, type Role } from "./types";

export function resolveHomeRouteForRole(role: Role | null): string {
  return getHomePathForRole(role);
}

export async function logoutSession(): Promise<void> {
  const supabase = createClient();
  await supabase.auth.signOut();
  if (!isDemoMode()) {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  }
}

export async function loginWithPassword(
  values: LoginFormValues,
  nextPath?: string
): Promise<ServiceResult<{ redirectTo: string }>> {
  const supabase = createClient();
  const mode = getDataSourceMode();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: values.email,
    password: values.password,
  });

  if (error) {
    if (mode === "unconfigured") {
      return errResult(error.message);
    }
    return errResult(translateAuthError(error.message, "login"));
  }

  const userId = data.user?.id;
  if (userId) {
    const { data: rawProfile } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .single();
    const record = (rawProfile as Record<string, unknown> | null) ?? null;
    if (typeof record?.suspended_at === "string" && record.suspended_at) {
      await supabase.auth.signOut().catch(() => {});
      return errResult(
        "Tu cuenta está suspendida en este momento. Si crees que es un error, comunícate con el administrador."
      );
    }
    if (nextPath) {
      return okResult({ redirectTo: nextPath });
    }
    const role = (record?.role as Role | undefined) ?? (await getUserRoleById(userId));
    return okResult({ redirectTo: resolveHomeRouteForRole(role) });
  }

  if (nextPath) {
    return okResult({ redirectTo: nextPath });
  }

  return okResult({ redirectTo: resolveHomeRouteForRole(null) });
}

export async function registerAccount(
  values: RegisterFormValues
): Promise<ServiceResult<{ requiresEmailConfirmation: boolean }>> {
  const supabase = createClient();
  const { data, error } = await supabase.auth.signUp({
    email: values.email,
    password: values.password,
    options: {
      data: {
        full_name: values.fullName,
        phone: values.phone,
        accepted_terms: true,
      },
      emailRedirectTo: `${window.location.origin}/auth/callback`,
    },
  });

  if (error) {
    return errResult(translateAuthError(error.message, "register"));
  }

  // Supabase Auth puede devolver user sin identidades cuando el correo ya existe y email confirmation esta activo
  const identities = (data.user as { identities?: unknown[] } | null)?.identities;
  if (Array.isArray(identities) && identities.length === 0) {
    return errResult(
      "Este correo ya tiene una cuenta. Prueba iniciar sesión o recupera tu contraseña si no la recuerdas."
    );
  }

  return okResult({
    requiresEmailConfirmation: Boolean(data.user && !data.session),
  });
}

export async function requestPasswordReset(
  values: ForgotPasswordFormValues
): Promise<ServiceResult<true>> {
  const supabase = createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(values.email, {
    redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
  });
  if (error) return errResult(translateAuthError(error.message, "reset"));
  return okResult(true);
}

export async function updateUserPassword(
  values: ResetPasswordFormValues
): Promise<ServiceResult<true>> {
  const supabase = createClient();
  const { error } = await supabase.auth.updateUser({ password: values.password });
  if (error) return errResult(translateAuthError(error.message, "password_update"));
  return okResult(true);
}

export async function saveOwnProfile(
  values: ProfileUpdateFormValues
): Promise<ServiceResult<true>> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return errResult("Tu sesión venció. Vuelve a iniciar sesión para guardar tus cambios.");

  const { error } = await updateOwnProfile(user.id, values.fullName, values.phone);
  if (error) {
    return errResult("No pudimos actualizar tu perfil en este momento. Revisa tus datos e inténtalo de nuevo.");
  }
  return okResult(true);
}

export async function fetchOwnerInvitations(): Promise<ServiceResult<OwnerInvitation[]>> {
  if (isDemoMode()) {
    return okResult(await listDemoInvitations());
  }
  const res = await apiJsonFetch<{ invitations?: OwnerInvitation[] }>("/api/admin/invitations");
  if (!res.ok) return res;
  return okResult(res.data.invitations || []);
}

export async function createOwnerInvitation(
  email: string,
  expiresInDays?: number
): Promise<ServiceResult<{ email: string; expires_at?: string | null }>> {
  const normalized = email.trim().toLowerCase();
  if (isDemoMode()) {
    const expiry = computeInvitationExpiresAt(expiresInDays);
    if (!expiry.ok) return errResult(expiry.error);
    const { error } = await insertDemoInvitation(normalized, expiry.expiresAt);
    if (error) return errResult(error.message);
    return okResult({ email: normalized, expires_at: expiry.expiresAt });
  }
  const res = await apiJsonFetch<{ email?: string; expires_at?: string | null }>(
    "/api/admin/invitations",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        expiresInDays !== undefined ? { email: normalized, expiresInDays } : { email: normalized }
      ),
    }
  );
  if (!res.ok) return res;
  return okResult({
    email: res.data.email || normalized,
    expires_at: res.data.expires_at ?? null,
  });
}

export async function deleteOwnerInvitation(email: string): Promise<ServiceResult<true>> {
  const normalized = email.trim().toLowerCase();
  if (isDemoMode()) {
    const { error } = await deleteDemoInvitation(normalized);
    if (error) return errResult(error.message);
    return okResult(true);
  }
  const res = await apiJsonFetch(`/api/admin/invitations?email=${encodeURIComponent(normalized)}`, {
    method: "DELETE",
  });
  if (!res.ok) return res;
  return okResult(true);
}
