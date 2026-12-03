import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { z } from "zod";

type BootstrapRole = "admin" | "owner";

interface BootstrapAccountSpec {
  email: string;
  role: BootstrapRole;
  initialPassword: string;
}

interface ProfileRow {
  id: string;
  email: string;
  full_name: string | null;
  role: string;
  accepted_terms: boolean;
  suspended_at: string | null;
}

interface BootstrapRpcResult {
  status?: string;
  replaced_admin_id?: string | null;
  sealed?: boolean;
}

interface AccountReport {
  email: string;
  targetRole: BootstrapRole;
  authId: string | null;
  authAction: "created" | "existing" | "missing_dry_run" | "failed";
  emailConfirmed: boolean;
  roleBefore: string | null;
  roleAfter: string | null;
  outcome: "updated" | "unchanged" | "dry_run" | "partial_auth_pending" | "failed";
  notes: string[];
  error?: string;
}

const passwordPolicySchema = z
  .string()
  .min(8, "debe tener mínimo 8 caracteres")
  .regex(/[A-Z]/, "debe incluir al menos una letra mayúscula")
  .regex(/[a-z]/, "debe incluir al menos una letra minúscula")
  .regex(/\d/, "debe incluir al menos un número");

const emailSchema = z.string().trim().email("Correo inválido").transform((v) => v.toLowerCase());

function loadLocalEnvFile(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    if (!key || Object.prototype.hasOwnProperty.call(process.env, key)) continue;
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith("\"") && value.endsWith("\"")) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

function parseHelpFlag(args: string[]): boolean {
  return args.includes("--help") || args.includes("-h");
}

function printUsage(): void {
  console.log(
    [
      "Uso:",
      "  node scripts/bootstrap-users.ts [--dry-run] [--send-reset-links]",
      "",
      "Variables de entorno requeridas (en entorno local o .env.local):",
      "  SUPABASE_URL",
      "  SUPABASE_SERVICE_ROLE_KEY",
      "  BOOTSTRAP_ADMIN_EMAIL",
      "  BOOTSTRAP_OWNER_EMAILS         (correos separados por coma)",
      "  BOOTSTRAP_ADMIN_PASSWORD       (requerida salvo con --dry-run)",
      "  BOOTSTRAP_OWNER_PASSWORD       (requerida salvo con --dry-run)",
      "  BOOTSTRAP_REPLACE_ADMIN_EMAIL  (opcional; reemplazo único de cuenta admin de pruebas)",
      "  BOOTSTRAP_RESET_REDIRECT_URL   (opcional; requerida si usas --send-reset-links)",
      "",
      "Opciones:",
      "  --dry-run                      Solo consulta estado en Auth y public.profiles sin escribir cambios.",
      "  --send-reset-links             Envía correo de restablecimiento personal tras verificar cada cuenta.",
      "  --help, -h                     Muestra esta ayuda.",
    ].join("\n")
  );
}

function deriveInitialFullName(email: string): string {
  const localPart = email.split("@")[0] ?? "usuario";
  const words = localPart
    .replace(/[^A-Za-zÁÉÍÓÚáéíóúÑñ]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "Usuario ArriendaYa";
  return words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function validateConfig(dryRun: boolean, sendResetLinks: boolean): {
  supabaseUrl: string;
  serviceRoleKey: string;
  replaceAdminEmail: string | null;
  resetRedirectUrl: string | null;
  accounts: BootstrapAccountSpec[];
} {
  const supabaseUrl = (process.env.SUPABASE_URL ?? "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();

  if (!supabaseUrl || !supabaseUrl.startsWith("http")) {
    throw new Error("Falta la variable de entorno SUPABASE_URL válida (ej. https://<ref>.supabase.co).");
  }
  if (!serviceRoleKey) {
    throw new Error("Falta la variable de entorno SUPABASE_SERVICE_ROLE_KEY.");
  }

  const adminEmailResult = emailSchema.safeParse(process.env.BOOTSTRAP_ADMIN_EMAIL ?? "");
  if (!adminEmailResult.success) {
    throw new Error("BOOTSTRAP_ADMIN_EMAIL debe contener un correo electrónico válido.");
  }
  const adminEmail = adminEmailResult.data;

  const rawOwnerEmails = (process.env.BOOTSTRAP_OWNER_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (rawOwnerEmails.length === 0) {
    throw new Error("BOOTSTRAP_OWNER_EMAILS debe contener al menos un correo separado por comas.");
  }

  const ownerEmails: string[] = [];
  const seenEmails = new Set<string>([adminEmail]);
  for (const rawEmail of rawOwnerEmails) {
    const parsed = emailSchema.safeParse(rawEmail);
    if (!parsed.success) {
      throw new Error(`Correo inválido en BOOTSTRAP_OWNER_EMAILS: "${rawEmail}"`);
    }
    if (parsed.data === adminEmail) {
      throw new Error(`El correo ${parsed.data} no puede estar simultáneamente como admin y owner.`);
    }
    if (!seenEmails.has(parsed.data)) {
      seenEmails.add(parsed.data);
      ownerEmails.push(parsed.data);
    }
  }

  const rawReplaceAdmin = (process.env.BOOTSTRAP_REPLACE_ADMIN_EMAIL ?? "").trim();
  let replaceAdminEmail: string | null = null;
  if (rawReplaceAdmin) {
    const parsedReplace = emailSchema.safeParse(rawReplaceAdmin);
    if (!parsedReplace.success) {
      throw new Error("BOOTSTRAP_REPLACE_ADMIN_EMAIL debe contener un correo electrónico válido.");
    }
    if (seenEmails.has(parsedReplace.data)) {
      throw new Error(
        `BOOTSTRAP_REPLACE_ADMIN_EMAIL (${parsedReplace.data}) no puede coincidir con una cuenta destino.`
      );
    }
    replaceAdminEmail = parsedReplace.data;
  }

  const adminPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? "";
  const ownerPassword = process.env.BOOTSTRAP_OWNER_PASSWORD ?? "";

  if (!dryRun) {
    const adminPassCheck = passwordPolicySchema.safeParse(adminPassword);
    if (!adminPassCheck.success) {
      throw new Error(
        `BOOTSTRAP_ADMIN_PASSWORD no cumple la política de seguridad: ${adminPassCheck.error.issues[0]?.message ?? "inválida"}.`
      );
    }
    const ownerPassCheck = passwordPolicySchema.safeParse(ownerPassword);
    if (!ownerPassCheck.success) {
      throw new Error(
        `BOOTSTRAP_OWNER_PASSWORD no cumple la política de seguridad: ${ownerPassCheck.error.issues[0]?.message ?? "inválida"}.`
      );
    }
  }

  const accounts: BootstrapAccountSpec[] = [
    { email: adminEmail, role: "admin", initialPassword: adminPassword },
    ...ownerEmails.map((email) => ({
      email,
      role: "owner" as const,
      initialPassword: ownerPassword,
    })),
  ];

  const resetRedirectUrlRaw = (process.env.BOOTSTRAP_RESET_REDIRECT_URL ?? "").trim();
  if (sendResetLinks && !dryRun) {
    if (!resetRedirectUrlRaw || !resetRedirectUrlRaw.startsWith("http")) {
      throw new Error(
        "Debes definir BOOTSTRAP_RESET_REDIRECT_URL (ej. http://localhost:3000/auth/callback?next=/reset-password) al usar --send-reset-links."
      );
    }
  }

  return {
    supabaseUrl,
    serviceRoleKey,
    replaceAdminEmail,
    resetRedirectUrl: resetRedirectUrlRaw || null,
    accounts,
  };
}

async function listAllAuthUsersByEmail(admin: SupabaseClient): Promise<Map<string, User>> {
  const usersByEmail = new Map<string, User>();
  const perPage = 200;
  let page = 1;

  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Error consultando usuarios en Supabase Auth (página ${page}): ${error.message}`);
    }
    const batch = data?.users ?? [];
    for (const user of batch) {
      const normalized = (user.email ?? "").trim().toLowerCase();
      if (normalized) {
        usersByEmail.set(normalized, user);
      }
    }
    if (batch.length < perPage) break;
    page += 1;
  }

  return usersByEmail;
}

async function waitForProfileFromTrigger(
  admin: SupabaseClient,
  userId: string
): Promise<ProfileRow> {
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const { data, error } = await admin
      .from("profiles")
      .select("id, email, full_name, role, accepted_terms, suspended_at")
      .eq("id", userId)
      .maybeSingle();

    if (error) {
      throw new Error(`Error consultando public.profiles para ${userId}: ${error.message}`);
    }
    if (data) {
      return data as ProfileRow;
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  throw new Error(
    `El trigger handle_new_user() no generó la fila correspondiente en public.profiles para el usuario ${userId}.`
  );
}

function isUserBannedInAuth(user: User): boolean {
  const bannedUntil = (user as { banned_until?: string | null }).banned_until ?? null;
  if (!bannedUntil) return false;
  const bannedMs = new Date(bannedUntil).getTime();
  return !Number.isNaN(bannedMs) && bannedMs > Date.now();
}

function assertAuthUserMatchesAccount(user: User, expectedEmail: string): void {
  const actualEmail = (user.email ?? "").trim().toLowerCase();
  if (actualEmail !== expectedEmail) {
    throw new Error(
      `Inconsistencia de identidad para ${user.id}: el correo en Auth (${actualEmail}) no coincide con ${expectedEmail}.`
    );
  }
  if (isUserBannedInAuth(user)) {
    throw new Error(
      `La cuenta existente ${expectedEmail} se encuentra bloqueada en Supabase Auth (banned_until activo).`
    );
  }
}

async function ensureAuthBanForSuspendedAdmin(
  admin: SupabaseClient,
  replacedAdminId: string
): Promise<"already_active" | "applied"> {
  const { data: replacedProfile, error: profErr } = await admin
    .from("profiles")
    .select("id, suspended_at")
    .eq("id", replacedAdminId)
    .maybeSingle();
  if (profErr || !replacedProfile || !replacedProfile.suspended_at) {
    throw new Error(
      `El perfil ${replacedAdminId} no aparece suspendido en public.profiles (${profErr?.message ?? "suspended_at nulo"}).`
    );
  }

  const { data: userLookup, error: getUserErr } = await admin.auth.admin.getUserById(replacedAdminId);
  if (getUserErr || !userLookup?.user) {
    throw new Error(
      `No se pudo consultar ${replacedAdminId} en Supabase Auth: ${getUserErr?.message ?? "sin datos"}`
    );
  }
  if (isUserBannedInAuth(userLookup.user)) {
    return "already_active";
  }

  const { data: bannedData, error: banErr } = await admin.auth.admin.updateUserById(replacedAdminId, {
    ban_duration: "876000h",
  });
  if (banErr || !bannedData?.user || !isUserBannedInAuth(bannedData.user)) {
    throw new Error(
      `Falló el bloqueo en Supabase Auth para ${replacedAdminId}: ${banErr?.message ?? "banned_until no quedó activo"}`
    );
  }
  return "applied";
}

async function inspectSealedBootstrapDryRun(
  admin: SupabaseClient,
  adminUserId: string
): Promise<string[]> {
  const notes: string[] = [];
  const { data: sealRow, error: sealErr } = await admin
    .from("bootstrap_state")
    .select("lock_key, admin_user_id, replaced_admin_id")
    .eq("lock_key", "initial_admin")
    .maybeSingle();

  if (sealErr) {
    notes.push(`bootstrap_state_check=error(${sealErr.message})`);
    return notes;
  }
  if (!sealRow) {
    notes.push("bootstrap_state=unsealed");
    return notes;
  }

  notes.push("bootstrap_state=sealed");
  const replacedId =
    typeof sealRow.replaced_admin_id === "string" ? sealRow.replaced_admin_id : null;
  if (sealRow.admin_user_id === adminUserId && replacedId) {
    const { data: userLookup, error: getUserErr } = await admin.auth.admin.getUserById(replacedId);
    if (getUserErr || !userLookup?.user) {
      notes.push(`replaced_admin=${replacedId} (auth_ban=check_failed:${getUserErr?.message ?? "sin datos"})`);
    } else if (isUserBannedInAuth(userLookup.user)) {
      notes.push(`replaced_admin=${replacedId} (auth_ban=already_active)`);
    } else {
      notes.push(`replaced_admin=${replacedId} (auth_ban=pending_reconcile)`);
    }
  }
  return notes;
}

function parseRpcResult(raw: unknown): BootstrapRpcResult {
  if (typeof raw === "string") {
    return { status: raw, replaced_admin_id: null };
  }
  if (raw && typeof raw === "object") {
    return raw as BootstrapRpcResult;
  }
  return { status: "updated", replaced_admin_id: null };
}

async function processAccount(
  admin: SupabaseClient,
  existingByEmail: Map<string, User>,
  spec: BootstrapAccountSpec,
  options: {
    dryRun: boolean;
    sendResetLinks: boolean;
    resetRedirectUrl: string | null;
    replaceAdminEmail: string | null;
  }
): Promise<AccountReport> {
  const report: AccountReport = {
    email: spec.email,
    targetRole: spec.role,
    authId: null,
    authAction: "failed",
    emailConfirmed: false,
    roleBefore: null,
    roleAfter: null,
    outcome: "failed",
    notes: [],
  };

  try {
    const existingUser = existingByEmail.get(spec.email);
    let authUser: User | undefined = existingUser;

    if (!authUser) {
      if (options.dryRun) {
        report.authAction = "missing_dry_run";
        report.outcome = "dry_run";
        report.notes.push("se crearía en Auth al ejecutar sin --dry-run");
        return report;
      }

      const { data: createdData, error: createError } = await admin.auth.admin.createUser({
        email: spec.email,
        password: spec.initialPassword,
        email_confirm: true,
        user_metadata: {
          full_name: deriveInitialFullName(spec.email),
          accepted_terms: true,
        },
      });

      if (createError || !createdData.user) {
        throw new Error(
          `No se pudo crear la cuenta Auth: ${createError?.message ?? "respuesta vacía"}`
        );
      }

      authUser = createdData.user;
      report.authAction = "created";
      existingByEmail.set(spec.email, authUser);
    } else {
      assertAuthUserMatchesAccount(authUser, spec.email);
      report.authAction = "existing";
    }

    report.authId = authUser.id;
    report.emailConfirmed = Boolean(authUser.email_confirmed_at);

    const profileBefore = await waitForProfileFromTrigger(admin, authUser.id);
    report.roleBefore = profileBefore.role;

    const profileEmail = profileBefore.email.trim().toLowerCase();
    if (profileEmail !== spec.email) {
      throw new Error(
        `Inconsistencia en public.profiles para ${authUser.id}: email=${profileEmail}, esperado=${spec.email}.`
      );
    }
    if (profileBefore.suspended_at) {
      throw new Error(
        `El perfil ${spec.email} (${authUser.id}) está suspendido y no puede modificarse mediante bootstrap.`
      );
    }
    if (profileBefore.role === "admin" && spec.role !== "admin") {
      throw new Error(
        `Protección activa: no se permite degradar al administrador ${spec.email} mediante bootstrap.`
      );
    }

    if (options.dryRun) {
      report.roleAfter = profileBefore.role;
      report.outcome = "dry_run";
      if (profileBefore.role === spec.role && profileBefore.accepted_terms) {
        report.notes.push("rol ya configurado (idempotente)");
      } else {
        report.notes.push(`pendiente asignar ${profileBefore.role}->${spec.role}`);
      }
      if (spec.role === "admin") {
        const dryNotes = await inspectSealedBootstrapDryRun(admin, authUser.id);
        report.notes.push(...dryNotes);
      }
      return report;
    }

    const needsRoleOrSealCheck =
      spec.role === "admin" || profileBefore.role !== spec.role || !profileBefore.accepted_terms;

    if (!needsRoleOrSealCheck) {
      report.roleAfter = profileBefore.role;
      report.outcome = "unchanged";
      report.notes.push("rol ya configurado (idempotente)");
    } else {
      const { data: rpcRaw, error: rpcError } = await admin.rpc("bootstrap_assign_profile_role", {
        p_user_id: authUser.id,
        p_role: spec.role,
        p_accepted_terms: true,
        p_replace_admin_email: spec.role === "admin" ? options.replaceAdminEmail : null,
      });

      if (rpcError) {
        throw new Error(`bootstrap_assign_profile_role falló: ${rpcError.message}`);
      }

      const rpcRes = parseRpcResult(rpcRaw);
      report.outcome = rpcRes.status === "unchanged" ? "unchanged" : "updated";
      if (rpcRes.sealed) {
        report.notes.push("bootstrap_state=sealed");
      } else if (spec.role === "admin" && rpcRes.status === "unchanged") {
        report.notes.push("rol ya configurado (idempotente)");
      }

      const profileAfter = await waitForProfileFromTrigger(admin, authUser.id);
      report.roleAfter = profileAfter.role;
      if (profileAfter.role !== spec.role) {
        throw new Error(
          `Verificación fallida: rol final en public.profiles es "${profileAfter.role}", se esperaba "${spec.role}".`
        );
      }

      let replacedAdminId = rpcRes.replaced_admin_id ?? null;
      if (!replacedAdminId && spec.role === "admin" && options.replaceAdminEmail) {
        const prevAdminUser = existingByEmail.get(options.replaceAdminEmail);
        if (prevAdminUser) {
          const { data: prevProfile } = await admin
            .from("profiles")
            .select("id, suspended_at")
            .eq("id", prevAdminUser.id)
            .maybeSingle();
          if (prevProfile?.suspended_at) {
            replacedAdminId = prevAdminUser.id;
          }
        }
      }

      if (replacedAdminId) {
        try {
          const banState = await ensureAuthBanForSuspendedAdmin(admin, replacedAdminId);
          report.notes.push(
            `replaced_admin=${replacedAdminId} (profile=suspended, auth_ban=${banState})`
          );
        } catch (banErr: unknown) {
          const banMsg =
            banErr instanceof Error ? banErr.message : "Error inesperado en bloqueo de Auth.";
          report.outcome = "partial_auth_pending";
          report.notes.push(
            `replaced_admin=${replacedAdminId} (profile=suspended, auth_ban=pending_sync)`
          );
          report.error = `La inicialización SQL ya fue completada (rol ${profileAfter.role} verificado, perfil anterior suspendido en public.profiles y bootstrap_state sellado), pero queda pendiente la sincronización de bloqueo en Supabase Auth: ${banMsg}`;
        }
      }
    }

    if (!options.dryRun && options.sendResetLinks && options.resetRedirectUrl && report.outcome !== "partial_auth_pending") {
      const { error: resetError } = await admin.auth.resetPasswordForEmail(spec.email, {
        redirectTo: options.resetRedirectUrl,
      });
      if (resetError) {
        throw new Error(`Error enviando correo de restablecimiento: ${resetError.message}`);
      }
      report.notes.push("reset_email=sent");
    }

    return report;
  } catch (err: unknown) {
    report.outcome = "failed";
    report.error = err instanceof Error ? err.message : "Error inesperado procesando la cuenta.";
    return report;
  }
}

function printSummaryReport(reports: AccountReport[], dryRun: boolean): void {
  console.log("");
  console.log(`=== Resumen de bootstrap (${dryRun ? "DRY-RUN" : "EJECUCIÓN"}) ===`);
  for (const r of reports) {
    const statusTag =
      r.outcome === "failed"
        ? "ERROR"
        : r.outcome === "partial_auth_pending"
          ? "PENDIENTE_AUTH"
          : dryRun
            ? "DRY-RUN"
            : "OK";
    const base = `[${statusTag}] ${r.email} | target=${r.targetRole} | auth=${r.authAction}${r.authId ? ` (${r.authId})` : ""} | confirmed=${r.emailConfirmed} | rol=${r.roleBefore ?? "-"}->${r.roleAfter ?? "-"} | estado=${r.outcome}`;
    const extra = r.notes.length > 0 ? ` | ${r.notes.join("; ")}` : "";
    console.log(`${base}${extra}`);
    if (r.error) {
      console.error(`        detalle: ${r.error}`);
    }
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (parseHelpFlag(args)) {
    printUsage();
    return;
  }

  const dryRun = args.includes("--dry-run");
  const sendResetLinks = args.includes("--send-reset-links");
  loadLocalEnvFile(path.resolve(process.cwd(), ".env.local"));

  const { supabaseUrl, serviceRoleKey, replaceAdminEmail, resetRedirectUrl, accounts } =
    validateConfig(dryRun, sendResetLinks);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  console.log(
    `Iniciando bootstrap controlado (${dryRun ? "modo dry-run sin escrituras" : "ejecución real"}) para ${accounts.length} cuentas autorizadas...`
  );

  const existingByEmail = await listAllAuthUsersByEmail(admin);
  const reports: AccountReport[] = [];

  for (const account of accounts) {
    const accountReport = await processAccount(admin, existingByEmail, account, {
      dryRun,
      sendResetLinks,
      resetRedirectUrl,
      replaceAdminEmail,
    });
    reports.push(accountReport);
  }

  printSummaryReport(reports, dryRun);

  const failures = reports.filter((r) => r.outcome === "failed");
  const pendingAuth = reports.filter((r) => r.outcome === "partial_auth_pending");
  if (failures.length > 0 || pendingAuth.length > 0) {
    if (pendingAuth.length > 0) {
      console.error(
        "[PENDIENTE] La inicialización SQL ya fue completada (roles verificados y cuenta de pruebas suspendida en public.profiles), pero quedó pendiente la sincronización de bloqueo en Supabase Auth. Re-ejecuta el script para reconciliar el bloqueo sin alterar roles ni contraseñas."
      );
    }
    if (failures.length > 0) {
      console.error(
        `[ERROR] Finalizó con ${failures.length} cuenta(s) con error de ${reports.length} procesadas.`
      );
    }
    process.exitCode = 1;
    return;
  }

  console.log("Proceso finalizado sin errores. Todas las cuentas autorizadas fueron verificadas.");
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : "Error inesperado durante la inicialización.";
  console.error(`[ERROR] ${message}`);
  process.exitCode = 1;
});
