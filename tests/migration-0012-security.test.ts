import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import {
  GET as conversationsGet,
  POST as conversationsPost,
} from "@/app/api/conversations/route";
import { POST as conversationMessagesPost } from "@/app/api/conversations/messages/route";
import { POST as visitsPost } from "@/app/api/visits/route";

const ROOT = process.cwd();
const MIGRATION_0012_PATH = path.join(
  ROOT,
  "supabase",
  "migrations",
  "0012_phase4_functional_integrity.sql"
);
const MIGRATION_0012_RAW = fs.readFileSync(MIGRATION_0012_PATH);
const MIGRATION_0012_SQL = MIGRATION_0012_RAW.toString("utf8");
const EXPECTED_REVIEWED_0012_SHA256 =
  "42690939E8A116A31DC7D7F914F4B268D7CA0B195D21F304EA44BF887CF574F8";

function encodeMockSessionCookie(user: { id: string; email: string }): string {
  const payload = JSON.stringify({
    access_token: "mock-jwt-token",
    refresh_token: "mock-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user,
  });
  return `base64-${Buffer.from(payload, "utf8").toString("base64url")}`;
}

function setTestCookies(cookies: Array<{ name: string; value: string }>): void {
  (
    globalThis as unknown as {
      __TEST_REQUEST_COOKIES__?: Array<{ name: string; value: string }>;
    }
  ).__TEST_REQUEST_COOKIES__ = cookies;
}

// ---------------------------------------------------------------------------
// Modelos deterministas de especificacion de las reglas RLS + triggers de 0012
// (Validan contratos logicos en Node; NO sustituyen ejecucion real en PostgreSQL.)
// ---------------------------------------------------------------------------
interface Actor {
  id: string;
  role: "owner" | "tenant" | "admin";
  suspendedAt: string | null;
  email?: string | null;
  dbRole?: "authenticated" | "service_role";
}

function isActiveUser(actor: Actor): boolean {
  return actor.suspendedAt === null;
}

function isActiveAdmin(actor: Actor): boolean {
  return actor.role === "admin" && actor.suspendedAt === null;
}

function evaluateHasOwnerTenantRelation(
  caller: Actor,
  ownerProfile: Actor | null,
  tenantProfile: Actor | null,
  hasDbLink: boolean
): boolean {
  if (!ownerProfile || !tenantProfile || ownerProfile.id === tenantProfile.id) return false;
  if (caller.id !== ownerProfile.id && caller.id !== tenantProfile.id) return false;
  if (!isActiveUser(caller)) return false;
  if (ownerProfile.role !== "owner" || ownerProfile.suspendedAt !== null) return false;
  if (tenantProfile.role !== "tenant" || tenantProfile.suspendedAt !== null) return false;
  return hasDbLink;
}

function evaluateVisitUpdate(
  actor: Actor,
  visit: {
    id: string;
    property_id: string;
    property_owner_id: string;
    tenant_id: string;
    status: string;
    name: string;
    phone: string;
    date: string;
  },
  patch: Partial<{ status: string | null; name: string; phone: string; date: string }>
): { ok: boolean; reason?: string } {
  if (actor.dbRole === "service_role") return { ok: true };
  const nextStatus = patch.status === undefined ? visit.status : patch.status;
  const validStatuses = new Set([
    "solicitada",
    "aprobada",
    "rechazada",
    "reprogramada",
    "completada",
    "cancelada",
  ]);
  if (nextStatus === null || !validStatuses.has(nextStatus)) {
    return { ok: false, reason: "invalid_or_null_status" };
  }
  if (isActiveAdmin(actor)) return { ok: true };
  if (!isActiveUser(actor)) return { ok: false, reason: "suspended" };

  if (actor.id === visit.property_owner_id) {
    if (
      (patch.name !== undefined && patch.name !== visit.name) ||
      (patch.phone !== undefined && patch.phone !== visit.phone)
    ) {
      return { ok: false, reason: "owner_cannot_tamper_requester" };
    }
    if (
      ["cancelada", "rechazada", "completada"].includes(visit.status) &&
      nextStatus !== visit.status
    ) {
      return { ok: false, reason: "final_status" };
    }
    return ["aprobada", "rechazada", "reprogramada", "completada", "cancelada"].includes(nextStatus)
      ? { ok: true }
      : { ok: false, reason: "invalid_owner_transition" };
  }

  if (actor.id === visit.tenant_id) {
    if (
      (patch.name !== undefined && patch.name !== visit.name) ||
      (patch.phone !== undefined && patch.phone !== visit.phone) ||
      (patch.date !== undefined && patch.date !== visit.date)
    ) {
      return { ok: false, reason: "tenant_cannot_edit_fields" };
    }
    if (nextStatus !== "cancelada") {
      return { ok: false, reason: "tenant_cannot_approve_or_change_status" };
    }
    if (!["solicitada", "aprobada", "reprogramada"].includes(visit.status)) {
      return { ok: false, reason: "visit_already_final" };
    }
    return { ok: true };
  }

  return { ok: false, reason: "not_participant" };
}

function evaluateMessageInsert(
  actor: Actor,
  conv: { owner_id: string; tenant_id: string },
  payload: { sender_id?: string | null; sender?: string | null; text: string }
): { ok: boolean; stampedSenderId?: string; stampedSender?: string; reason?: string } {
  if (actor.dbRole === "service_role") return { ok: true };
  if (!isActiveUser(actor)) return { ok: false, reason: "suspended" };

  let expectedSender: "owner" | "tenant";
  if (actor.id === conv.owner_id) expectedSender = "owner";
  else if (actor.id === conv.tenant_id) expectedSender = "tenant";
  else return { ok: false, reason: "not_participant" };

  if (payload.sender_id != null && payload.sender_id !== actor.id) {
    return { ok: false, reason: "spoofed_sender_id" };
  }
  if (payload.sender != null && payload.sender !== expectedSender) {
    return { ok: false, reason: "spoofed_sender_role" };
  }
  const trimmed = payload.text.trim();
  if (trimmed.length < 1 || trimmed.length > 2000) {
    return { ok: false, reason: "invalid_text" };
  }
  return { ok: true, stampedSenderId: actor.id, stampedSender: expectedSender };
}

function evaluateMessageMutateOrDelete(actor: Actor): { ok: boolean; reason?: string } {
  if (actor.dbRole === "service_role") return { ok: true };
  return { ok: false, reason: "messages_immutable" };
}

function evaluateConversationInsert(
  actor: Actor,
  ownerProfile: Actor | null,
  tenantProfile: Actor | null,
  hasDbLink: boolean,
  _clientTenantEmail?: string | null
): { ok: boolean; derivedTenantEmail?: string; reason?: string } {
  void _clientTenantEmail;
  if (actor.dbRole === "service_role") return { ok: true };
  if (!isActiveUser(actor)) return { ok: false, reason: "suspended" };
  if (!ownerProfile || !tenantProfile || ownerProfile.id === tenantProfile.id) {
    return { ok: false, reason: "invalid_parties" };
  }
  if (actor.id !== ownerProfile.id && actor.id !== tenantProfile.id && !isActiveAdmin(actor)) {
    return { ok: false, reason: "not_participant" };
  }
  if (!evaluateHasOwnerTenantRelation(actor, ownerProfile, tenantProfile, hasDbLink)) {
    return { ok: false, reason: "no_verifiable_relation" };
  }
  if (!tenantProfile.email) {
    return { ok: false, reason: "missing_tenant_email" };
  }
  return { ok: true, derivedTenantEmail: tenantProfile.email };
}

function evaluateConversationAccess(
  actor: Actor,
  op: "SELECT" | "UPDATE" | "DELETE",
  conv: { owner_id: string; tenant_id: string }
): { ok: boolean; reason?: string } {
  if (actor.dbRole === "service_role") return { ok: true };
  if (op === "UPDATE" || op === "DELETE") return { ok: false, reason: "conversations_immutable" };
  if (isActiveAdmin(actor) || actor.id === conv.owner_id || actor.id === conv.tenant_id) {
    return { ok: true };
  }
  return { ok: false, reason: "not_participant" };
}

function evaluateExpenseWrite(
  actor: Actor,
  op: "INSERT" | "UPDATE" | "DELETE",
  propertyOwnerId: string,
  amount?: number | null
): { ok: boolean; reason?: string } {
  if (actor.dbRole === "service_role") return { ok: true };
  if (!isActiveUser(actor)) return { ok: false, reason: "suspended" };
  if (actor.id !== propertyOwnerId) return { ok: false, reason: "not_property_owner" };
  if (op !== "DELETE" && (amount == null || amount <= 0)) {
    return { ok: false, reason: "amount_must_be_positive" };
  }
  return { ok: true };
}

function evaluateReportAccess(
  actor: Actor,
  op: "SELECT" | "INSERT" | "UPDATE" | "DELETE",
  report: {
    reporter_id: string;
    target_type: string;
    target_property_owner_id?: string | null;
    nextStatus?: string | null;
    clientReviewedBy?: string | null;
  }
): { ok: boolean; stampedReviewedBy?: string; reason?: string } {
  if (actor.dbRole === "service_role") return { ok: true };
  if (op === "DELETE") return { ok: false, reason: "reports_no_delete" };
  if (op === "SELECT") {
    if (
      isActiveAdmin(actor) ||
      actor.id === report.reporter_id ||
      (report.target_type === "property" && actor.id === report.target_property_owner_id)
    ) {
      return { ok: true };
    }
    return { ok: false, reason: "not_authorized" };
  }
  if (op === "INSERT") {
    if (!isActiveUser(actor)) return { ok: false, reason: "suspended" };
    if (actor.id !== report.reporter_id) return { ok: false, reason: "spoofed_reporter" };
    return { ok: true };
  }
  // UPDATE
  if (!isActiveAdmin(actor)) return { ok: false, reason: "only_active_admin_can_update" };
  const validStatuses = new Set(["pendiente", "en_revision", "respondido", "resuelto", "desestimado"]);
  const nextStatus = report.nextStatus === undefined ? "respondido" : report.nextStatus;
  if (nextStatus === null || !validStatuses.has(nextStatus)) {
    return { ok: false, reason: "invalid_or_null_status" };
  }
  return { ok: true, stampedReviewedBy: actor.id };
}

function evaluateOwnerVerificationAction(
  actor: Actor,
  op: "SELECT" | "INSERT" | "UPDATE" | "DELETE",
  row: {
    user_id: string;
    oldStatus?: string;
    oldDocUrl?: string | null;
    oldEmailVerified?: boolean;
    oldPhoneVerified?: boolean;
    oldNotes?: string | null;
    oldReviewedBy?: string | null;
    oldReviewedAt?: string | null;
    newDocUrl?: string | null;
    newStatus?: string;
    docExistsInStorage?: boolean;
    mutatesReviewMetadata?: boolean;
  }
): {
  ok: boolean;
  result?: {
    status: string;
    email_verified: boolean;
    phone_verified: boolean;
    notes: string | null;
    reviewed_by: string | null;
    reviewed_at: string | null;
  };
  reason?: string;
} {
  if (actor.dbRole === "service_role") return { ok: true };
  if (op === "DELETE") return { ok: false, reason: "verifications_no_delete" };
  if (op === "SELECT") {
    return actor.id === row.user_id || isActiveAdmin(actor)
      ? { ok: true }
      : { ok: false, reason: "not_authorized" };
  }
  if (isActiveAdmin(actor)) return { ok: true };
  if (!isActiveUser(actor)) return { ok: false, reason: "suspended" };
  if (actor.role !== "owner" || actor.id !== row.user_id) {
    return { ok: false, reason: "only_self_owner" };
  }
  const docRegex =
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(pdf|jpg|jpeg|png|webp)$/i;
  if (
    !row.newDocUrl ||
    !docRegex.test(row.newDocUrl) ||
    row.newDocUrl.split("/")[0] !== actor.id
  ) {
    return { ok: false, reason: "invalid_doc_path" };
  }
  if (!row.docExistsInStorage) return { ok: false, reason: "doc_not_in_storage" };
  if (op === "INSERT") {
    return {
      ok: true,
      result: {
        status: "pendiente",
        email_verified: false,
        phone_verified: false,
        notes: null,
        reviewed_by: null,
        reviewed_at: null,
      },
    };
  }
  if (row.oldStatus === "verificado") return { ok: false, reason: "already_verified" };
  if (row.mutatesReviewMetadata) return { ok: false, reason: "cannot_edit_review_metadata" };
  if (row.newDocUrl !== row.oldDocUrl) {
    return {
      ok: true,
      result: {
        status: "pendiente",
        email_verified: Boolean(row.oldEmailVerified),
        phone_verified: Boolean(row.oldPhoneVerified),
        notes: null,
        reviewed_by: null,
        reviewed_at: null,
      },
    };
  }
  if (row.newStatus && row.newStatus !== row.oldStatus) {
    return { ok: false, reason: "cannot_change_status_without_new_doc" };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// 1. Verificacion estructural de 0012_phase4_functional_integrity.sql (revisada)
// ---------------------------------------------------------------------------
test("Migracion 0012 (revisada): elimina FOR ALL, usa TO authenticated y conserva las 6 mejoras de revision", () => {
  const sqlWithoutLineComments = MIGRATION_0012_SQL.replace(/--.*$/gm, "");

  // Politicas antiguas FOR ALL eliminadas
  const droppedLegacyPolicies = [
    'drop policy if exists "visits tenant own" on public.visits;',
    'drop policy if exists "conversations participants" on public.conversations;',
    'drop policy if exists "messages participants" on public.messages;',
    'drop policy if exists "expenses owner" on public.expenses;',
    'drop policy if exists "reports admin all" on public.reports;',
    'drop policy if exists "owner_verifications self" on public.owner_verifications;',
    'drop policy if exists "owner_verifications admin all" on public.owner_verifications;',
  ];
  for (const stmt of droppedLegacyPolicies) {
    assert.ok(MIGRATION_0012_SQL.includes(stmt), `Falta eliminar politica heredada: ${stmt}`);
  }

  // Politicas granulares exclusivamente TO authenticated (sin FOR ALL ni anon)
  const policyBlocks = sqlWithoutLineComments.match(/create\s+policy\s+"[^"]+"[\s\S]*?;/gi) ?? [];
  assert.ok(policyBlocks.length >= 16, `Se esperaban >= 16 politicas granulares, encontradas: ${policyBlocks.length}`);
  for (const block of policyBlocks) {
    assert.doesNotMatch(block, /\bfor\s+all\b/i, `Politica prohibida FOR ALL:\n${block}`);
    assert.match(block, /\bto\s+authenticated\b/i, `Politica sin TO authenticated:\n${block}`);
    assert.doesNotMatch(block, /\bto\s+anon\b/i, `Politica expuesta a anon:\n${block}`);
  }

  // Las 6 correcciones de la revision independiente deben estar presentes:
  // 1) Anti-enumeracion + roles activos en has_owner_tenant_relation()
  assert.match(sqlWithoutLineComments, /auth\.uid\(\)\s+in\s*\(\s*p_owner_id\s*,\s*p_tenant_id\s*\)/i);
  assert.match(sqlWithoutLineComments, /po\.role::text\s*=\s*'owner'[\s\S]*?pt\.role::text\s*=\s*'tenant'/i);
  // 2) Rechazo de status NULL en protect_visits() y protect_reports()
  assert.match(sqlWithoutLineComments, /if\s+new\.status\s+is\s+null[\s\S]*?Estado de visita invalido/i);
  assert.match(sqlWithoutLineComments, /if\s+new\.status\s+is\s+null[\s\S]*?Estado de reporte invalido/i);
  // 3) Derivacion de tenant_email desde public.profiles en protect_conversations()
  assert.match(sqlWithoutLineComments, /select\s+p\.email\s+into\s+v_tenant_email[\s\S]*?new\.tenant_email\s*:=\s*v_tenant_email;/i);
  // 4) reviewed_by forzado a v_actor en protect_reports() (sin coalesce)
  assert.match(sqlWithoutLineComments, /new\.reviewed_by\s*:=\s*v_actor;/i);
  assert.doesNotMatch(sqlWithoutLineComments, /new\.reviewed_by\s*:=\s*coalesce\(/i);
  // 5) Reinicio de notes/reviewed_by/reviewed_at al reenviar documento en protect_owner_verification()
  assert.match(
    sqlWithoutLineComments,
    /new\.identity_doc_url\s+is\s+distinct\s+from\s+old\.identity_doc_url[\s\S]*?new\.notes\s*:=\s*null;[\s\S]*?new\.reviewed_by\s*:=\s*null;[\s\S]*?new\.reviewed_at\s*:=\s*null;/i
  );
  // 6) Revocacion dinamica de EXECUTE en todas las funciones RETURNS trigger del esquema public
  assert.match(
    sqlWithoutLineComments,
    /p\.prorettype\s*=\s*'trigger'::regtype[\s\S]*?revoke all on function %I\.%I\(%s\) from public, anon, authenticated, service_role/i
  );

  // Confirmar decisiones de Seccion 3 y no-destructividad
  assert.doesNotMatch(sqlWithoutLineComments, /unique\s*\(\s*owner_id\s*,\s*tenant_id\s*\)/i);
  assert.doesNotMatch(sqlWithoutLineComments, /create\s+unique\s+index[\s\S]*?on\s+public\.conversations/i);
  assert.doesNotMatch(sqlWithoutLineComments, /\bread_at\b/i);
  assert.doesNotMatch(sqlWithoutLineComments, /\bdelete\s+from\b/i);
  assert.doesNotMatch(sqlWithoutLineComments, /\btruncate\b/i);
  assert.doesNotMatch(sqlWithoutLineComments, /\bdrop\s+table\b/i);
});

// ---------------------------------------------------------------------------
// 2. Escenarios obligatorios de seguridad (11 casos + flujos legitimos)
// ---------------------------------------------------------------------------
const OWNER_ACTIVE: Actor = {
  id: "11111111-1111-4111-8111-111111111111",
  role: "owner",
  suspendedAt: null,
  email: "owner@arriendaya.co",
};
const OWNER_SUSPENDED: Actor = {
  id: "11111111-1111-4111-8111-111111111111",
  role: "owner",
  suspendedAt: "2026-12-01T10:00:00Z",
  email: "owner@arriendaya.co",
};
const TENANT_ACTIVE: Actor = {
  id: "22222222-2222-4222-8222-222222222222",
  role: "tenant",
  suspendedAt: null,
  email: "tenant@arriendaya.co",
};
const OUTSIDER: Actor = {
  id: "33333333-3333-4333-8333-333333333333",
  role: "tenant",
  suspendedAt: null,
  email: "outsider@arriendaya.co",
};
const ADMIN_ACTIVE: Actor = {
  id: "44444444-4444-4444-8444-444444444444",
  role: "admin",
  suspendedAt: null,
  email: "admin@arriendaya.co",
};
const ADMIN_SUSPENDED: Actor = {
  id: "44444444-4444-4444-8444-444444444444",
  role: "admin",
  suspendedAt: "2026-12-01T10:00:00Z",
  email: "admin@arriendaya.co",
};
const SERVICE_ROLE: Actor = {
  id: "00000000-0000-0000-0000-000000000000",
  role: "admin",
  suspendedAt: null,
  dbRole: "service_role",
};

test("0012 Seguridad [visits]: bloquea auto-aprobacion y status NULL (incluso admin); permite cancelar/aprobar legitimos", () => {
  const visit = {
    id: "aaaa1111-1111-4111-8111-111111111111",
    property_id: "bbbb1111-1111-4111-8111-111111111111",
    property_owner_id: OWNER_ACTIVE.id,
    tenant_id: TENANT_ACTIVE.id,
    status: "solicitada",
    name: "Carlos Ruiz",
    phone: "3001234567",
    date: "2026-12-20",
  };

  assert.equal(evaluateVisitUpdate(TENANT_ACTIVE, visit, { status: "aprobada" }).ok, false);
  assert.equal(evaluateVisitUpdate(TENANT_ACTIVE, visit, { status: null }).ok, false);
  assert.equal(evaluateVisitUpdate(OWNER_ACTIVE, visit, { status: null }).ok, false);
  assert.equal(evaluateVisitUpdate(ADMIN_ACTIVE, visit, { status: null }).ok, false);
  assert.equal(evaluateVisitUpdate(TENANT_ACTIVE, visit, { status: "cancelada" }).ok, true);
  assert.equal(evaluateVisitUpdate(OWNER_ACTIVE, visit, { status: "aprobada" }).ok, true);
  assert.equal(evaluateVisitUpdate(OWNER_SUSPENDED, visit, { status: "aprobada" }).ok, false);
  assert.equal(evaluateVisitUpdate(ADMIN_ACTIVE, visit, { status: "cancelada" }).ok, true);
  assert.equal(evaluateVisitUpdate(ADMIN_SUSPENDED, visit, { status: "cancelada" }).ok, false);
});

test("0012 Seguridad [conversations + has_owner_tenant_relation]: bloquea enumeracion ajena y sobrescribe tenant_email del cliente", () => {
  // Consulta de relaciones entre terceros ajenos -> BLOQUEADA (false)
  assert.equal(
    evaluateHasOwnerTenantRelation(OUTSIDER, OWNER_ACTIVE, TENANT_ACTIVE, true),
    false
  );
  assert.equal(
    evaluateHasOwnerTenantRelation(ADMIN_ACTIVE, OWNER_ACTIVE, TENANT_ACTIVE, true),
    false
  );
  // Participante activo con relacion real -> TRUE
  assert.equal(
    evaluateHasOwnerTenantRelation(OWNER_ACTIVE, OWNER_ACTIVE, TENANT_ACTIVE, true),
    true
  );
  assert.equal(
    evaluateHasOwnerTenantRelation(TENANT_ACTIVE, OWNER_ACTIVE, TENANT_ACTIVE, true),
    true
  );
  // Sin relacion real o con participante suspendido -> FALSE
  assert.equal(
    evaluateHasOwnerTenantRelation(OWNER_ACTIVE, OWNER_ACTIVE, TENANT_ACTIVE, false),
    false
  );
  assert.equal(
    evaluateHasOwnerTenantRelation(OWNER_SUSPENDED, OWNER_SUSPENDED, TENANT_ACTIVE, true),
    false
  );

  // Intento de alterar tenant_email al crear conversacion: se ignora valor del cliente y se deriva de profiles
  const created = evaluateConversationInsert(
    OWNER_ACTIVE,
    OWNER_ACTIVE,
    TENANT_ACTIVE,
    true,
    "phishing@evil.example"
  );
  assert.equal(created.ok, true);
  assert.equal(created.derivedTenantEmail, TENANT_ACTIVE.email);

  // Lectura por tercero ajeno y DELETE bloqueados
  const conv = { owner_id: OWNER_ACTIVE.id, tenant_id: TENANT_ACTIVE.id };
  assert.equal(evaluateConversationAccess(OUTSIDER, "SELECT", conv).ok, false);
  assert.equal(evaluateConversationAccess(ADMIN_SUSPENDED, "SELECT", conv).ok, false);
  assert.equal(evaluateConversationAccess(ADMIN_ACTIVE, "SELECT", conv).ok, true);
  assert.equal(evaluateConversationAccess(OWNER_ACTIVE, "DELETE", conv).ok, false);
});

test("0012 Seguridad [messages]: bloquea falsificacion de sender_id/sender y eliminacion de mensajes", () => {
  const conv = { owner_id: OWNER_ACTIVE.id, tenant_id: TENANT_ACTIVE.id };

  assert.equal(
    evaluateMessageInsert(TENANT_ACTIVE, conv, {
      sender_id: OWNER_ACTIVE.id,
      sender: "tenant",
      text: "Mensaje falsificado",
    }).ok,
    false
  );
  assert.equal(
    evaluateMessageInsert(TENANT_ACTIVE, conv, {
      sender_id: null,
      sender: "owner",
      text: "Suplantando al dueño",
    }).ok,
    false
  );
  assert.equal(
    evaluateMessageInsert(OUTSIDER, conv, {
      sender_id: OUTSIDER.id,
      sender: "tenant",
      text: "Intruso",
    }).ok,
    false
  );

  const okTenant = evaluateMessageInsert(TENANT_ACTIVE, conv, {
    sender_id: null,
    sender: "tenant",
    text: "Confirmo la visita",
  });
  assert.equal(okTenant.ok, true);
  assert.equal(okTenant.stampedSenderId, TENANT_ACTIVE.id);
  assert.equal(okTenant.stampedSender, "tenant");

  assert.equal(evaluateMessageMutateOrDelete(TENANT_ACTIVE).ok, false);
  assert.equal(evaluateMessageMutateOrDelete(OWNER_ACTIVE).ok, false);
  assert.equal(evaluateMessageMutateOrDelete(ADMIN_ACTIVE).ok, false);
  assert.equal(evaluateMessageMutateOrDelete(SERVICE_ROLE).ok, true);
});

test("0012 Seguridad [expenses]: bloquea propietario suspendido y montos <= 0 o NULL; permite propietario activo", () => {
  assert.equal(evaluateExpenseWrite(OWNER_SUSPENDED, "INSERT", OWNER_ACTIVE.id, 150000).ok, false);
  assert.equal(evaluateExpenseWrite(OWNER_SUSPENDED, "UPDATE", OWNER_ACTIVE.id, 150000).ok, false);
  assert.equal(evaluateExpenseWrite(OWNER_SUSPENDED, "DELETE", OWNER_ACTIVE.id).ok, false);

  assert.equal(evaluateExpenseWrite(OWNER_ACTIVE, "INSERT", OWNER_ACTIVE.id, 0).ok, false);
  assert.equal(evaluateExpenseWrite(OWNER_ACTIVE, "INSERT", OWNER_ACTIVE.id, -1000).ok, false);
  assert.equal(evaluateExpenseWrite(OWNER_ACTIVE, "INSERT", OWNER_ACTIVE.id, null).ok, false);
  assert.equal(evaluateExpenseWrite(OUTSIDER, "INSERT", OWNER_ACTIVE.id, 150000).ok, false);

  assert.equal(evaluateExpenseWrite(OWNER_ACTIVE, "INSERT", OWNER_ACTIVE.id, 150000).ok, true);
  assert.equal(evaluateExpenseWrite(OWNER_ACTIVE, "UPDATE", OWNER_ACTIVE.id, 200000).ok, true);
  assert.equal(evaluateExpenseWrite(OWNER_ACTIVE, "DELETE", OWNER_ACTIVE.id).ok, true);
});

test("0012 Seguridad [reports]: bloquea admin suspendido, status NULL y falsificacion de reviewed_by", () => {
  const report = {
    reporter_id: TENANT_ACTIVE.id,
    target_type: "property",
    target_property_owner_id: OWNER_ACTIVE.id,
  };

  assert.equal(evaluateReportAccess(ADMIN_SUSPENDED, "SELECT", report).ok, false);
  assert.equal(evaluateReportAccess(ADMIN_SUSPENDED, "UPDATE", report).ok, false);
  assert.equal(evaluateReportAccess(ADMIN_ACTIVE, "UPDATE", { ...report, nextStatus: null }).ok, false);
  assert.equal(evaluateReportAccess(ADMIN_ACTIVE, "DELETE", report).ok, false);

  // Admin activo actualiza: reviewed_by siempre se sella con su propio auth.uid()
  const okUpdate = evaluateReportAccess(ADMIN_ACTIVE, "UPDATE", {
    ...report,
    nextStatus: "respondido",
    clientReviewedBy: OUTSIDER.id,
  });
  assert.equal(okUpdate.ok, true);
  assert.equal(okUpdate.stampedReviewedBy, ADMIN_ACTIVE.id);

  assert.equal(evaluateReportAccess(TENANT_ACTIVE, "SELECT", report).ok, true);
  assert.equal(evaluateReportAccess(OWNER_ACTIVE, "SELECT", report).ok, true);
  assert.equal(evaluateReportAccess(OUTSIDER, "SELECT", report).ok, false);
  assert.equal(evaluateReportAccess(SERVICE_ROLE, "UPDATE", report).ok, true);
});

test("0012 Seguridad [owner_verifications]: bloquea DELETE y edicion de verificadas; reenvio tras rechazo reinicia revision", () => {
  const validDoc1 = `${OWNER_ACTIVE.id}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.pdf`;
  const validDoc2 = `${OWNER_ACTIVE.id}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png`;

  assert.equal(
    evaluateOwnerVerificationAction(OWNER_ACTIVE, "DELETE", { user_id: OWNER_ACTIVE.id }).ok,
    false
  );
  assert.equal(
    evaluateOwnerVerificationAction(ADMIN_ACTIVE, "DELETE", { user_id: OWNER_ACTIVE.id }).ok,
    false
  );
  assert.equal(
    evaluateOwnerVerificationAction(OWNER_SUSPENDED, "INSERT", {
      user_id: OWNER_ACTIVE.id,
      newDocUrl: validDoc1,
      docExistsInStorage: true,
    }).ok,
    false
  );

  // Reenvio tras rechazo reinicia status='pendiente', notes=null, reviewed_by=null, reviewed_at=null
  const resubmitted = evaluateOwnerVerificationAction(OWNER_ACTIVE, "UPDATE", {
    user_id: OWNER_ACTIVE.id,
    oldStatus: "rechazado",
    oldDocUrl: validDoc1,
    oldEmailVerified: true,
    oldPhoneVerified: false,
    oldNotes: "Documento borroso",
    oldReviewedBy: ADMIN_ACTIVE.id,
    oldReviewedAt: "2026-12-01T15:00:00Z",
    newDocUrl: validDoc2,
    newStatus: "pendiente",
    docExistsInStorage: true,
  });
  assert.equal(resubmitted.ok, true);
  assert.deepEqual(resubmitted.result, {
    status: "pendiente",
    email_verified: true,
    phone_verified: false,
    notes: null,
    reviewed_by: null,
    reviewed_at: null,
  });

  // Verificacion ya aprobada no puede editarse por el propietario
  assert.equal(
    evaluateOwnerVerificationAction(OWNER_ACTIVE, "UPDATE", {
      user_id: OWNER_ACTIVE.id,
      oldStatus: "verificado",
      oldDocUrl: validDoc1,
      newDocUrl: validDoc2,
      newStatus: "pendiente",
      docExistsInStorage: true,
    }).ok,
    false
  );

  // Admin activo puede revisar; admin suspendido NO
  assert.equal(
    evaluateOwnerVerificationAction(ADMIN_ACTIVE, "UPDATE", {
      user_id: OWNER_ACTIVE.id,
      oldStatus: "pendiente",
      newStatus: "verificado",
    }).ok,
    true
  );
  assert.equal(
    evaluateOwnerVerificationAction(ADMIN_SUSPENDED, "UPDATE", {
      user_id: OWNER_ACTIVE.id,
      oldStatus: "pendiente",
      newStatus: "verificado",
    }).ok,
    false
  );
});

// ---------------------------------------------------------------------------
// 3. Integridad SHA-256 de 0012 revisada + pruebas HTTP reales de alineacion de roles
// ---------------------------------------------------------------------------
test("Migracion 0012: conserva exactamente el SHA-256 de la version revisada", () => {
  const actualHash = crypto
    .createHash("sha256")
    .update(MIGRATION_0012_RAW)
    .digest("hex")
    .toUpperCase();
  assert.equal(actualHash, EXPECTED_REVIEWED_0012_SHA256);
});

test("API /api/conversations y /api/conversations/messages (HTTP real): bloquea admin, suspendidos y destinos no-tenant; permite owner activo con tenant activo", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = globalThis.fetch;

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "mock-anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role";

  let currentActor: Actor = OWNER_ACTIVE;
  let targetProfile: {
    id: string;
    email: string;
    role: "owner" | "tenant" | "admin";
    suspended_at: string | null;
  } = {
    id: TENANT_ACTIVE.id,
    email: TENANT_ACTIVE.email!,
    role: "tenant",
    suspended_at: null,
  };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || "GET").toUpperCase();

    if (url.includes("/auth/v1/user")) {
      return new Response(
        JSON.stringify({ id: currentActor.id, email: currentActor.email }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/rest/v1/profiles")) {
      if (url.includes("email=ilike.")) {
        return new Response(JSON.stringify(targetProfile), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          id: currentActor.id,
          email: currentActor.email,
          full_name: "Usuario Prueba",
          role: currentActor.role,
          suspended_at: currentActor.suspendedAt,
          suspended_reason: currentActor.suspendedAt ? "Suspendido" : null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/rest/v1/properties")) {
      return new Response(JSON.stringify([{ id: "bbbb1111-1111-4111-8111-111111111111" }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/rest/v1/contracts")) {
      return new Response(JSON.stringify({ id: "cccc1111-1111-4111-8111-111111111111" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/rest/v1/conversations")) {
      if (method === "POST") {
        return new Response(
          JSON.stringify({
            id: "dddd1111-1111-4111-8111-111111111111",
            owner_id: currentActor.id,
            tenant_id: targetProfile.id,
            tenant_email: targetProfile.email,
            created_at: "2026-12-03T15:00:00Z",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify(null), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  const cookieFor = (actor: Actor) => [
    {
      name: "sb-mock-auth-token",
      value: encodeMockSessionCookie({ id: actor.id, email: actor.email || "u@test.co" }),
    },
  ];

  try {
    // 1) Admin intentando crear, listar o enviar mensajes como participante -> 403
    currentActor = ADMIN_ACTIVE;
    setTestCookies(cookieFor(ADMIN_ACTIVE));

    const adminCreate = await conversationsPost(
      new NextRequest("http://localhost:3000/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantEmail: TENANT_ACTIVE.email }),
      })
    );
    assert.equal(adminCreate.status, 403);

    const adminList = await conversationsGet();
    assert.equal(adminList.status, 403);

    const adminMsg = await conversationMessagesPost(
      new NextRequest("http://localhost:3000/api/conversations/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: "dddd1111-1111-4111-8111-111111111111",
          text: "Hola",
        }),
      })
    );
    assert.equal(adminMsg.status, 403);

    // 2) Inquilino intentando abrir conversacion por POST /api/conversations -> 403
    currentActor = TENANT_ACTIVE;
    setTestCookies(cookieFor(TENANT_ACTIVE));
    const tenantCreate = await conversationsPost(
      new NextRequest("http://localhost:3000/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantEmail: OWNER_ACTIVE.email }),
      })
    );
    assert.equal(tenantCreate.status, 403);

    // 3) Propietario suspendido intentando abrir conversacion -> 403 ACCOUNT_SUSPENDED
    currentActor = OWNER_SUSPENDED;
    setTestCookies(cookieFor(OWNER_SUSPENDED));
    const suspOwnerCreate = await conversationsPost(
      new NextRequest("http://localhost:3000/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantEmail: TENANT_ACTIVE.email }),
      })
    );
    assert.equal(suspOwnerCreate.status, 403);

    // 4) Propietario activo intentando abrir conversacion con otro owner o tenant suspendido -> 403
    currentActor = OWNER_ACTIVE;
    setTestCookies(cookieFor(OWNER_ACTIVE));
    targetProfile = {
      id: OUTSIDER.id,
      email: "otro-owner@arriendaya.co",
      role: "owner",
      suspended_at: null,
    };
    const nonTenantTarget = await conversationsPost(
      new NextRequest("http://localhost:3000/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantEmail: targetProfile.email }),
      })
    );
    assert.equal(nonTenantTarget.status, 403);

    targetProfile = {
      id: TENANT_ACTIVE.id,
      email: TENANT_ACTIVE.email!,
      role: "tenant",
      suspended_at: "2026-12-01T10:00:00Z",
    };
    const suspendedTenantTarget = await conversationsPost(
      new NextRequest("http://localhost:3000/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantEmail: targetProfile.email }),
      })
    );
    assert.equal(suspendedTenantTarget.status, 403);

    // 5) Propietario activo con inquilino activo y relacion verificable -> 201
    targetProfile = {
      id: TENANT_ACTIVE.id,
      email: TENANT_ACTIVE.email!,
      role: "tenant",
      suspended_at: null,
    };
    const okCreate = await conversationsPost(
      new NextRequest("http://localhost:3000/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantEmail: TENANT_ACTIVE.email }),
      })
    );
    assert.equal(okCreate.status, 201);
  } finally {
    globalThis.fetch = prevFetch;
    setTestCookies([]);
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevAnon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
  }
});

test("API POST /api/visits (HTTP real): restringe creacion exclusivamente a inquilinos activos; rechaza owner, admin y suspendidos", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = globalThis.fetch;

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "mock-anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role";

  let currentActor: Actor = OWNER_ACTIVE;
  const propId = "bbbb1111-1111-4111-8111-111111111111";

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/auth/v1/user")) {
      return new Response(
        JSON.stringify({ id: currentActor.id, email: currentActor.email }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/rest/v1/profiles")) {
      return new Response(
        JSON.stringify({
          id: currentActor.id,
          email: currentActor.email,
          full_name: "Usuario Visita",
          role: currentActor.role,
          suspended_at: currentActor.suspendedAt,
          suspended_reason: currentActor.suspendedAt ? "Suspendido" : null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/rest/v1/properties")) {
      return new Response(
        JSON.stringify({
          id: propId,
          owner_id: OWNER_ACTIVE.id,
          name: "Apto Prueba",
          status: "published",
          moderation_status: "active",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/rest/v1/visits")) {
      return new Response(
        JSON.stringify({
          id: "eeee1111-1111-4111-8111-111111111111",
          property_id: propId,
          tenant_id: currentActor.id,
          name: "Carlos Ruiz",
          phone: "3001234567",
          date: "2099-12-20",
          status: "solicitada",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  const makeVisitReq = () =>
    new NextRequest("http://localhost:3000/api/visits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        propertyId: propId,
        name: "Carlos Ruiz",
        phone: "3001234567",
        date: "2099-12-20",
      }),
    });

  const cookieFor = (actor: Actor) => [
    {
      name: "sb-mock-auth-token",
      value: encodeMockSessionCookie({ id: actor.id, email: actor.email || "u@test.co" }),
    },
  ];

  try {
    // 1) Propietario intentando agendar visita -> 403
    currentActor = OWNER_ACTIVE;
    setTestCookies(cookieFor(OWNER_ACTIVE));
    assert.equal((await visitsPost(makeVisitReq())).status, 403);

    // 2) Administrador intentando agendar visita -> 403
    currentActor = ADMIN_ACTIVE;
    setTestCookies(cookieFor(ADMIN_ACTIVE));
    assert.equal((await visitsPost(makeVisitReq())).status, 403);

    // 3) Inquilino suspendido intentando agendar visita -> 403
    const tenantSuspended: Actor = {
      ...TENANT_ACTIVE,
      suspendedAt: "2026-12-01T10:00:00Z",
    };
    currentActor = tenantSuspended;
    setTestCookies(cookieFor(tenantSuspended));
    assert.equal((await visitsPost(makeVisitReq())).status, 403);

    // 4) Inquilino activo agendando visita en inmueble publicado -> 201
    currentActor = TENANT_ACTIVE;
    setTestCookies(cookieFor(TENANT_ACTIVE));
    const okRes = await visitsPost(makeVisitReq());
    assert.equal(okRes.status, 201);
  } finally {
    globalThis.fetch = prevFetch;
    setTestCookies([]);
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevAnon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
  }
});
