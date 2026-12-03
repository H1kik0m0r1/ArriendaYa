import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import {
  buildPropertySearchOrFilter,
  sanitizePostgrestSearchTerm,
} from "@/modules/properties/search";
import { resolveContractsRouteForRole } from "@/modules/contracts/routes";
import {
  PRIVATE_BUCKET_RULES,
  hasValidMagicBytes,
} from "@/lib/storage/private-files";
import { contractSignSchema } from "@/modules/contracts/schemas";
import { signedUrlSchema } from "@/modules/shared/schemas";
import { paymentConfirmSchema } from "@/lib/validators/schemas";
import { addPersonalDocument } from "@/modules/rental-requests/personal-docs";
import { proxy } from "@/proxy";
import { POST as signContractPost } from "@/app/api/contracts/[id]/sign/route";
import { POST as confirmPaymentPost } from "@/app/api/payments/[id]/confirm/route";

const ROOT = process.cwd();
const MIGRATION_0011_PATH = path.join(
  ROOT,
  "supabase",
  "migrations",
  "0011_p0_security_and_integrity.sql"
);

// ---------------------------------------------------------------------------
// 1. BUG-04: Sanitizacion de filtros PostgREST .or() en busqueda de inmuebles
// ---------------------------------------------------------------------------
test("BUG-04: sanitizePostgrestSearchTerm elimina delimitadores PostgREST y escapa comodines", () => {
  assert.equal(sanitizePostgrestSearchTerm("Medellín, (Laureles)"), "Medellín Laureles");
  assert.equal(
    sanitizePostgrestSearchTerm("a%,id.neq.00000000-0000-0000-0000-000000000000"),
    "a\\% id.neq.00000000-0000-0000-0000-000000000000"
  );
  assert.equal(sanitizePostgrestSearchTerm("100%_apto*test\\path"), "100\\%\\_apto test path");
  assert.equal(sanitizePostgrestSearchTerm(",,,()***\"'"), "");
});

test("BUG-04: buildPropertySearchOrFilter nunca permite inyectar clausulas adicionales", () => {
  const filter = buildPropertySearchOrFilter("Bogotá,price.gt.0,status.eq.draft");
  assert.ok(filter);
  // Exactamente una coma separadora entre name.ilike y location.ilike
  assert.equal(filter.split(",").length, 2);
  assert.match(filter, /^name\.ilike\.%.+%,location\.ilike\.%.+%$/);
  assert.equal(buildPropertySearchOrFilter("   ,,,()  "), null);
});

// ---------------------------------------------------------------------------
// 2. BUG-03: Navegacion de /contracts por rol
// ---------------------------------------------------------------------------
test("BUG-03: resolveContractsRouteForRole dirige correctamente a los tres roles", () => {
  assert.equal(resolveContractsRouteForRole("owner"), "/owner/contracts");
  assert.equal(resolveContractsRouteForRole("tenant"), "/tenant/contracts");
  assert.equal(resolveContractsRouteForRole("admin"), "/admin");
});

test("BUG-03: src/app/contracts/page.tsx ya no contiene enlaces rotos a /owner ni /owner/messages", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "app", "contracts", "page.tsx"), "utf8");
  assert.doesNotMatch(src, /href:\s*"\/owner"/);
  assert.doesNotMatch(src, /href:\s*"\/owner\/messages"/);
  assert.match(src, /resolveContractsRouteForRole/);
});

// ---------------------------------------------------------------------------
// 3. BUG-01: Documentos personales en Storage privado + manejo seguro de cuota
// ---------------------------------------------------------------------------
test("BUG-01: personal-documents esta habilitado en reglas privadas y signedUrlSchema", () => {
  const rules = PRIVATE_BUCKET_RULES["personal-documents"];
  assert.equal(rules.maxSizeBytes, 10 * 1024 * 1024);
  assert.deepEqual(rules.allowedMimeTypes, [
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
  ]);
  assert.equal(
    signedUrlSchema.safeParse({
      bucket: "personal-documents",
      path: "11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222.pdf",
    }).success,
    true
  );
  assert.equal(
    signedUrlSchema.safeParse({ bucket: "unknown-bucket", path: "a/b.pdf" }).success,
    false
  );
});

test("BUG-01: hasValidMagicBytes rechaza archivos falsificados", () => {
  const validPdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
  const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const fakeHtmlAsPdf = new Uint8Array(Buffer.from("<html><script>alert(1)</script></html>"));

  assert.equal(hasValidMagicBytes(validPdf, "application/pdf"), true);
  assert.equal(hasValidMagicBytes(validPng, "image/png"), true);
  assert.equal(hasValidMagicBytes(fakeHtmlAsPdf, "application/pdf"), false);
  assert.equal(hasValidMagicBytes(fakeHtmlAsPdf, "image/png"), false);
});

test("BUG-01: en modo produccion addPersonalDocument falla honestamente si el servidor falla (no simula en localStorage)", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevDemo = process.env.NEXT_PUBLIC_DEMO_MODE;
  const prevFetch = globalThis.fetch;

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  process.env.NEXT_PUBLIC_DEMO_MODE = "false";

  let calledUrl = "";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calledUrl = String(input);
    return new Response(JSON.stringify({ error: "Error controlado de Storage" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const file = new File([pdfBytes], "cedula.pdf", { type: "application/pdf" });
    const res = await addPersonalDocument("Cédula", file);
    assert.equal(calledUrl, "/api/personal-documents");
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.match(res.error, /Error controlado de Storage/);
    }
  } finally {
    process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    process.env.NEXT_PUBLIC_DEMO_MODE = prevDemo;
    globalThis.fetch = prevFetch;
  }
});

test("BUG-01: en modo demo addPersonalDocument rechaza archivos >1MB y captura QuotaExceededError sin colgar", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevDemo = process.env.NEXT_PUBLIC_DEMO_MODE;

  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  process.env.NEXT_PUBLIC_DEMO_MODE = "true";

  try {
    const oversized = new File([new Uint8Array(2 * 1024 * 1024)], "grande.pdf", {
      type: "application/pdf",
    });
    const res = await addPersonalDocument("Certificado", oversized);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.match(res.error, /1MB|máximo/i);
    }
  } finally {
    process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    process.env.NEXT_PUBLIC_DEMO_MODE = prevDemo;
  }
});

// ---------------------------------------------------------------------------
// 4. BUG-02 y BUG-05: Filtro de solicitudes + ToastProvider/NearbyChecker
// ---------------------------------------------------------------------------
test("BUG-02: /owner/requests y /tenant/requests mantienen montado RequestsPipelineView cuando hay filtro activo", () => {
  const ownerPage = fs.readFileSync(
    path.join(ROOT, "src", "app", "owner", "requests", "page.tsx"),
    "utf8"
  );
  const tenantPage = fs.readFileSync(
    path.join(ROOT, "src", "app", "tenant", "requests", "page.tsx"),
    "utf8"
  );
  const pipeline = fs.readFileSync(
    path.join(ROOT, "src", "components", "requests", "RequestsPipelineView.tsx"),
    "utf8"
  );

  assert.match(ownerPage, /requests\.length === 0 && !filter/);
  assert.match(tenantPage, /requests\.length === 0 && !filter/);
  assert.match(pipeline, /Ver todos los estados/);
});

test("BUG-05: ToastProvider memoiza su contexto y NearbyChecker ejecuta una sola vez en rutas de catalogo", () => {
  const toastSrc = fs.readFileSync(path.join(ROOT, "src", "components", "ui", "Toast.tsx"), "utf8");
  const nearbySrc = fs.readFileSync(
    path.join(ROOT, "src", "components", "layout", "NearbyChecker.tsx"),
    "utf8"
  );

  assert.match(toastSrc, /useMemo\(\(\) => \(\{ show \}\), \[show\]\)/);
  assert.match(nearbySrc, /hasCheckedRef/);
  assert.match(nearbySrc, /pathname !== "\/" && pathname !== "\/properties"/);
  assert.match(nearbySrc, /try\s*\{[\s\S]*localStorage\.getItem/);
});

// ---------------------------------------------------------------------------
// 5. Reglas de firma dual, inmutabilidad y maquina de estados de contratos
// ---------------------------------------------------------------------------
interface SimContract {
  id: string;
  request_id: string | null;
  property_id: string;
  owner_id: string;
  tenant_id: string;
  status: "pending_signatures" | "active" | "expiring" | "suspended" | "renewed";
  owner_signature_url: string | null;
  tenant_signature_url: string | null;
  signed_at: string | null;
}

/**
 * Simulador determinista de las reglas de protect_signed_contracts() + on_contract_activated()
 * definidas en 0011_p0_security_and_integrity.sql para validar flujos de firma dual.
 */
function applyContractSignature(
  contract: SimContract,
  actorId: string,
  patch: Partial<Pick<SimContract, "owner_signature_url" | "tenant_signature_url" | "status">>,
  propertyState: { status: string; moderation_status: string }
): { ok: true; contract: SimContract; propertyStatus: string } | { ok: false; error: string } {
  if (
    contract.owner_signature_url !== null &&
    patch.owner_signature_url !== undefined &&
    patch.owner_signature_url !== contract.owner_signature_url
  ) {
    return { ok: false, error: "La firma del propietario no puede modificarse ni eliminarse" };
  }
  if (
    contract.tenant_signature_url !== null &&
    patch.tenant_signature_url !== undefined &&
    patch.tenant_signature_url !== contract.tenant_signature_url
  ) {
    return { ok: false, error: "La firma del inquilino no puede modificarse ni eliminarse" };
  }

  const next: SimContract = { ...contract };

  if (patch.owner_signature_url !== undefined && patch.owner_signature_url !== contract.owner_signature_url) {
    if (actorId !== contract.owner_id) {
      return { ok: false, error: "Solo el propietario puede registrar su firma" };
    }
    if (contract.status !== "pending_signatures") {
      return { ok: false, error: "Contrato cerrado" };
    }
    next.owner_signature_url = patch.owner_signature_url;
  }

  if (patch.tenant_signature_url !== undefined && patch.tenant_signature_url !== contract.tenant_signature_url) {
    if (actorId !== contract.tenant_id) {
      return { ok: false, error: "Solo el inquilino puede registrar su firma" };
    }
    if (contract.status !== "pending_signatures") {
      return { ok: false, error: "Contrato cerrado" };
    }
    next.tenant_signature_url = patch.tenant_signature_url;
  }

  let nextPropStatus = propertyState.status;
  if (
    contract.status === "pending_signatures" &&
    next.owner_signature_url !== null &&
    next.tenant_signature_url !== null
  ) {
    if (propertyState.moderation_status !== "active") {
      return { ok: false, error: "Inmueble con moderación administrativa" };
    }
    next.status = "active";
    next.signed_at = new Date().toISOString();
    nextPropStatus = "rented";
  }

  return { ok: true, contract: next, propertyStatus: nextPropStatus };
}

test("Contratos: activacion correcta cuando el INQUILINO firma en segundo lugar", () => {
  const base: SimContract = {
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    request_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
    property_id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
    owner_id: "11111111-1111-1111-1111-111111111111",
    tenant_id: "22222222-2222-2222-2222-222222222222",
    status: "pending_signatures",
    owner_signature_url: null,
    tenant_signature_url: null,
    signed_at: null,
  };
  const prop = { status: "published", moderation_status: "active" };

  const step1 = applyContractSignature(
    base,
    base.owner_id,
    { owner_signature_url: `${base.id}/${base.owner_id}-owner-33333333-3333-3333-3333-333333333333.png` },
    prop
  );
  assert.equal(step1.ok, true);
  if (!step1.ok) return;
  assert.equal(step1.contract.status, "pending_signatures");
  assert.equal(step1.contract.signed_at, null);

  const step2 = applyContractSignature(
    step1.contract,
    base.tenant_id,
    { tenant_signature_url: `${base.id}/${base.tenant_id}-tenant-44444444-4444-4444-4444-444444444444.png` },
    prop
  );
  assert.equal(step2.ok, true);
  if (!step2.ok) return;
  assert.equal(step2.contract.status, "active");
  assert.ok(step2.contract.signed_at);
  assert.equal(step2.propertyStatus, "rented");
});

test("Contratos: activacion correcta cuando el PROPIETARIO firma en segundo lugar", () => {
  const base: SimContract = {
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    request_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
    property_id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
    owner_id: "11111111-1111-1111-1111-111111111111",
    tenant_id: "22222222-2222-2222-2222-222222222222",
    status: "pending_signatures",
    owner_signature_url: null,
    tenant_signature_url: null,
    signed_at: null,
  };
  const prop = { status: "published", moderation_status: "active" };

  const step1 = applyContractSignature(
    base,
    base.tenant_id,
    { tenant_signature_url: `${base.id}/${base.tenant_id}-tenant-44444444-4444-4444-4444-444444444444.png` },
    prop
  );
  assert.equal(step1.ok, true);
  if (!step1.ok) return;
  assert.equal(step1.contract.status, "pending_signatures");

  const step2 = applyContractSignature(
    step1.contract,
    base.owner_id,
    { owner_signature_url: `${base.id}/${base.owner_id}-owner-33333333-3333-3333-3333-333333333333.png` },
    prop
  );
  assert.equal(step2.ok, true);
  if (!step2.ok) return;
  assert.equal(step2.contract.status, "active");
  assert.ok(step2.contract.signed_at);
  assert.equal(step2.propertyStatus, "rented");
});

test("Contratos: propietario NO puede registrar ni modificar la firma del inquilino", () => {
  const signedByTenant: SimContract = {
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    request_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
    property_id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
    owner_id: "11111111-1111-1111-1111-111111111111",
    tenant_id: "22222222-2222-2222-2222-222222222222",
    status: "pending_signatures",
    owner_signature_url: null,
    tenant_signature_url: null,
    signed_at: null,
  };
  const prop = { status: "published", moderation_status: "active" };

  // Intento 1: propietario intenta firmar en lugar del inquilino
  const spoofAttempt = applyContractSignature(
    signedByTenant,
    signedByTenant.owner_id,
    { tenant_signature_url: "fake/path.png" },
    prop
  );
  assert.equal(spoofAttempt.ok, false);

  // Intento 2: inquilino firma y propietario intenta sobrescribir o borrar su firma
  const validTenantSign = applyContractSignature(
    signedByTenant,
    signedByTenant.tenant_id,
    { tenant_signature_url: `${signedByTenant.id}/${signedByTenant.tenant_id}-tenant-44444444-4444-4444-4444-444444444444.png` },
    prop
  );
  assert.equal(validTenantSign.ok, true);
  if (!validTenantSign.ok) return;

  const overwriteAttempt = applyContractSignature(
    validTenantSign.contract,
    signedByTenant.owner_id,
    { tenant_signature_url: "tampered.png" },
    prop
  );
  assert.equal(overwriteAttempt.ok, false);
  if (!overwriteAttempt.ok) {
    assert.match(overwriteAttempt.error, /no puede modificarse ni eliminarse/i);
  }
});

test("Contratos: contractSignSchema rechaza payloads Base64 sobredimensionados y formatos no PNG", () => {
  const validPngDataUrl = "data:image/png;base64,iVBORw0KGgo=";
  assert.equal(contractSignSchema.safeParse({ signatureDataUrl: validPngDataUrl }).success, true);

  const svgPayload = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
  assert.equal(contractSignSchema.safeParse({ signatureDataUrl: svgPayload }).success, false);

  const oversized = `data:image/png;base64,${"A".repeat(3_000_001)}`;
  assert.equal(contractSignSchema.safeParse({ signatureDataUrl: oversized }).success, false);
});

// ---------------------------------------------------------------------------
// 6. Verificacion de contratos SQL de la Migracion 0011 (P0 — rev 2 endurecida)
// ---------------------------------------------------------------------------
test("Migracion 0011: cierra todos los vectores P0 (profiles, contracts, signatures, payments, is_admin, RPC atomico, personal-documents)", () => {
  const sql = fs.readFileSync(MIGRATION_0011_PATH, "utf8");

  // 1. profiles: elimina FOR ALL, revoca INSERT/DELETE y protege INSERT
  assert.match(sql, /drop policy if exists "profiles self" on public\.profiles;/i);
  assert.match(sql, /revoke insert, delete on public\.profiles from anon, authenticated;/i);
  assert.match(sql, /create trigger trg_protect_profile_insert\s+before insert on public\.profiles/i);

  // 2. is_admin() y catalogo anonimo + politicas heredadas restringidas a TO authenticated
  assert.match(sql, /revoke all on function public\.is_admin\(\) from public, anon;/i);
  assert.match(sql, /grant execute on function public\.is_admin\(\) to authenticated, service_role;/i);
  assert.match(sql, /create policy "properties anon public read"\s+on public\.properties\s+for select\s+to anon\s+using \(status = 'published' and moderation_status = 'active'\);/i);

  // Ninguna politica creada en 0011 que invoque is_admin() puede omitir "to authenticated"
  const policyBlocks = sql.match(/create policy "[^"]+"[\s\S]*?;/gi) ?? [];
  assert.ok(policyBlocks.length >= 20, "Debe validar todas las politicas definidas en 0011");
  for (const block of policyBlocks) {
    if (/public\.is_admin\(\)/i.test(block)) {
      assert.match(
        block,
        /\bto authenticated\b/i,
        `Politica con is_admin() sin TO authenticated: ${block.slice(0, 120)}`
      );
    }
  }

  // 3. contracts: unicidad, validacion INSERT, bypass solo service_role y RPC atomico
  assert.match(sql, /create unique index if not exists idx_contracts_request_id_unique/i);
  assert.match(sql, /create unique index if not exists idx_contracts_property_active_unique/i);
  assert.match(sql, /revoke delete on public\.contracts from anon, authenticated;/i);
  assert.match(sql, /create or replace function public\.accept_request_and_create_contract\(/i);
  assert.match(
    sql,
    /revoke all on function public\.accept_request_and_create_contract\(uuid, text\) from public, anon, service_role;/i
  );
  assert.match(
    sql,
    /grant execute on function public\.accept_request_and_create_contract\(uuid, text\) to authenticated;/i
  );

  // Bypass de protect_signed_contracts limitado exclusivamente a service_role (no is_admin())
  const protectContractsMatch = sql.match(
    /create or replace function public\.protect_signed_contracts\(\)[\s\S]*?\$\$;/i
  );
  assert.ok(protectContractsMatch, "Debe existir protect_signed_contracts()");
  assert.doesNotMatch(protectContractsMatch[0], /public\.is_admin\(\)/i);

  // 4. signatures: elimina FOR ALL e INSERT directo; solo SELECT para authenticated
  assert.match(sql, /drop policy if exists "Contract participants access signatures" on storage\.objects;/i);
  assert.match(sql, /drop policy if exists "signatures participant insert" on storage\.objects;/i);
  assert.match(sql, /create policy "signatures participants select"/i);
  assert.doesNotMatch(
    sql,
    /create policy "signatures[^"]*"\s+on storage\.objects\s+for (all|insert|update|delete)/i
  );

  // 5. payments: elimina FOR ALL, revoca DELETE y protege pagos en estado final (confirmado/rechazado)
  assert.match(sql, /drop policy if exists "payments participants" on public\.payments;/i);
  assert.match(sql, /revoke delete on public\.payments from anon, authenticated;/i);
  assert.match(sql, /create trigger trg_prevent_payment_delete\s+before delete on public\.payments/i);
  assert.match(sql, /if old\.status in \('confirmado', 'rechazado'\) then\s+raise exception 'Un pago en estado final \(%\) no puede eliminarse'/i);

  // 6. payment-receipts sin UPDATE/DELETE, profile-avatars 5MB y user_personal_documents con REVOKE explicito
  assert.match(sql, /create policy "payment_receipts participants select"/i);
  assert.match(sql, /create policy "payment_receipts tenant insert"/i);
  assert.doesNotMatch(
    sql,
    /create policy "payment_receipts[^"]*"\s+on storage\.objects\s+for (all|update|delete)/i
  );
  assert.match(
    sql,
    /\('profile-avatars',\s*'profile-avatars',\s*false,\s*5242880,\s*array\['image\/jpeg',\s*'image\/png',\s*'image\/webp'\]\)/i
  );
  assert.match(sql, /create table if not exists public\.user_personal_documents/i);
  assert.match(sql, /revoke all on public\.user_personal_documents from public, anon, authenticated;/i);
  assert.match(sql, /grant select, insert, delete on public\.user_personal_documents to authenticated;/i);
});

test("Migracion 0011: seguridad de casts ::uuid (sin 22P02), orden de locks (properties -> rental_requests), roles y contexto interno", () => {
  const sql = fs.readFileSync(MIGRATION_0011_PATH, "utf8");

  // 1. Todo cast ::uuid dentro de politicas storage.objects debe estar protegido dentro de CASE WHEN
  const storagePolicies = sql.match(/create policy "[^"]+"\s+on storage\.objects[\s\S]*?;/gi) ?? [];
  assert.ok(storagePolicies.length >= 13, "Debe incluir todas las politicas de storage.objects en 0011");
  for (const policy of storagePolicies) {
    const uuidCasts = policy.match(/::uuid/gi) ?? [];
    if (uuidCasts.length > 0) {
      const caseUuidMatches = policy.match(/case\s+when[\s\S]*?then[\s\S]*?::uuid\s+else\s+null\s+end/gi) ?? [];
      assert.equal(
        caseUuidMatches.length,
        uuidCasts.length,
        `Cast ::uuid fuera de CASE WHEN en politica: ${policy.slice(0, 120)}`
      );
    }
    // Todas las politicas SELECT de buckets privados deben exigir suspended_at is null
    if (/\bfor select\b/i.test(policy)) {
      assert.match(
        policy,
        /suspended_at is null/i,
        `Politica SELECT de Storage privado sin verificacion suspended_at is null: ${policy.slice(0, 120)}`
      );
    }
  }

  // 2. Orden canonico de locks FOR UPDATE (properties antes que rental_requests) en las 3 funciones
  for (const fnName of [
    "validate_contract_insert",
    "protect_signed_contracts",
    "accept_request_and_create_contract",
  ]) {
    const fnRegex = new RegExp(
      `create or replace function public\\.${fnName}\\([\\s\\S]*?\\$\\$;`,
      "i"
    );
    const match = sql.match(fnRegex);
    assert.ok(match, `Debe existir ${fnName}()`);
    const body = match[0];
    const propLockIdx = body.search(/from public\.properties[^;]*for update/i);
    const reqLockIdx = body.search(/from public\.rental_requests[^;]*for update/i);
    assert.ok(propLockIdx > -1 && reqLockIdx > -1, `${fnName} debe bloquear properties y rental_requests`);
    assert.ok(
      propLockIdx < reqLockIdx,
      `${fnName} debe bloquear properties ANTES que rental_requests para evitar deadlock AB-BA`
    );
  }

  // 3. Validacion de rol owner/admin en validate_contract_insert y accept_request_and_create_contract
  const validateInsertFn = sql.match(
    /create or replace function public\.validate_contract_insert\(\)[\s\S]*?\$\$;/i
  )?.[0] ?? "";
  const acceptRpcFn = sql.match(
    /create or replace function public\.accept_request_and_create_contract\([\s\S]*?\$\$;/i
  )?.[0] ?? "";
  assert.match(validateInsertFn, /role::text not in \('owner', 'admin'\)/i);
  assert.match(acceptRpcFn, /role::text not in \('owner', 'admin'\)/i);
  assert.match(acceptRpcFn, /length\(v_terms\) > 20000/i);

  // 4. on_contract_activated fija set_config DESPUES de update public.properties y ANTES de update public.rental_requests
  const onActivatedFn = sql.match(
    /create or replace function public\.on_contract_activated\(\)[\s\S]*?\$\$;/i
  )?.[0] ?? "";
  const updPropIdx = onActivatedFn.indexOf("update public.properties");
  const setCfgIdx = onActivatedFn.indexOf("set_config('arriendaya.internal_contract_activation', new.id::text");
  const updReqIdx = onActivatedFn.indexOf("update public.rental_requests");
  const clearCfgIdx = onActivatedFn.indexOf("set_config('arriendaya.internal_contract_activation', ''");
  assert.ok(updPropIdx > -1 && setCfgIdx > updPropIdx && updReqIdx > setCfgIdx && clearCfgIdx > updReqIdx);

  // 5. Rama 1 de enforce_rental_request_transitions congela columnas restantes durante property_rented
  const enforceFn = sql.match(
    /create or replace function public\.enforce_rental_request_transitions\(\)[\s\S]*?\$\$;/i
  )?.[0] ?? "";
  assert.match(enforceFn, /new\.rejection_reason is not distinct from old\.rejection_reason/i);
  assert.match(enforceFn, /new\.return_message is not distinct from old\.return_message/i);
  assert.match(enforceFn, /new\.cancelled_by_role is not distinct from old\.cancelled_by_role/i);
  assert.match(enforceFn, /new\.first_reminder_sent is not distinct from old\.first_reminder_sent/i);
  assert.match(enforceFn, /new\.second_reminder_sent is not distinct from old\.second_reminder_sent/i);
});

test("Migracion 0011: second_accept en API prioriza el RPC atomico accept_request_and_create_contract", () => {
  const transitionSrc = fs.readFileSync(
    path.join(ROOT, "src", "modules", "rental-requests", "server-transition.ts"),
    "utf8"
  );
  assert.match(transitionSrc, /\.rpc\("accept_request_and_create_contract"/);
  assert.match(transitionSrc, /moderation_status !== "active"/);
});

// ---------------------------------------------------------------------------
// 7. Rutas protegidas en src/proxy.ts para los 3 roles y no autenticados
// ---------------------------------------------------------------------------
test("Proxy: protege /admin, /owner y /tenant cuando Supabase no esta configurado ni en demo", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevDemo = process.env.NEXT_PUBLIC_DEMO_MODE;

  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  process.env.NEXT_PUBLIC_DEMO_MODE = "false";

  try {
    for (const protectedPath of ["/admin", "/owner/dashboard", "/tenant/dashboard", "/contracts"]) {
      const req = new NextRequest(`http://localhost:3000${protectedPath}`);
      const res = await proxy(req);
      assert.equal(res.status, 307, `Debe redirigir ${protectedPath}`);
      assert.equal(res.headers.get("location"), "http://localhost:3000/login?error=config");
    }

    const publicReq = new NextRequest("http://localhost:3000/");
    const publicRes = await proxy(publicReq);
    assert.equal(publicRes.status, 200);
  } finally {
    process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    process.env.NEXT_PUBLIC_DEMO_MODE = prevDemo;
  }
});

test("Proxy: redirige anonimos a /login?next=... y bloquea acceso cruzado de roles (admin, owner, tenant)", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevDemo = process.env.NEXT_PUBLIC_DEMO_MODE;
  const prevFetch = globalThis.fetch;

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "mock-anon";
  process.env.NEXT_PUBLIC_DEMO_MODE = "false";

  let mockUser: { id: string; email: string } | null = null;
  let mockProfile: { id: string; role: "admin" | "owner" | "tenant"; suspended_at: string | null } | null = null;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/auth/v1/user")) {
      if (!mockUser) {
        return new Response(JSON.stringify({ message: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(mockUser), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/rest/v1/profiles")) {
      return new Response(JSON.stringify(mockProfile), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as typeof fetch;

  function authedRequest(urlStr: string): NextRequest {
    const req = new NextRequest(urlStr);
    if (mockUser) {
      const sessionPayload = JSON.stringify({
        access_token: "mock-jwt-token",
        refresh_token: "mock-refresh-token",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: mockUser,
      });
      const encoded = `base64-${Buffer.from(sessionPayload, "utf8").toString("base64url")}`;
      req.cookies.set("sb-mock-auth-token", encoded);
    }
    return req;
  }

  try {
    // Caso 1: usuario no autenticado intenta entrar a /admin, /owner/dashboard, /tenant/dashboard
    mockUser = null;
    mockProfile = null;
    for (const p of ["/admin", "/owner/dashboard", "/tenant/dashboard"]) {
      const res = await proxy(authedRequest(`http://localhost:3000${p}`));
      assert.equal(res.status, 307);
      assert.equal(res.headers.get("location"), `http://localhost:3000/login?next=${encodeURIComponent(p)}`);
    }

    // Caso 2: inquilino accede a /tenant/dashboard (200) pero es bloqueado en /admin y /owner/dashboard
    mockUser = { id: "22222222-2222-2222-2222-222222222222", email: "tenant@test.co" };
    mockProfile = { id: mockUser.id, role: "tenant", suspended_at: null };
    assert.equal((await proxy(authedRequest("http://localhost:3000/tenant/dashboard"))).status, 200);
    assert.equal(
      (await proxy(authedRequest("http://localhost:3000/admin"))).headers.get("location"),
      "http://localhost:3000/tenant/dashboard"
    );
    assert.equal(
      (await proxy(authedRequest("http://localhost:3000/owner/dashboard"))).headers.get("location"),
      "http://localhost:3000/tenant/dashboard"
    );

    // Caso 3: propietario accede a /owner/dashboard (200) pero es bloqueado en /admin y /tenant/dashboard
    mockUser = { id: "11111111-1111-1111-1111-111111111111", email: "owner@test.co" };
    mockProfile = { id: mockUser.id, role: "owner", suspended_at: null };
    assert.equal((await proxy(authedRequest("http://localhost:3000/owner/dashboard"))).status, 200);
    assert.equal(
      (await proxy(authedRequest("http://localhost:3000/admin"))).headers.get("location"),
      "http://localhost:3000/owner/dashboard"
    );
    assert.equal(
      (await proxy(authedRequest("http://localhost:3000/tenant/dashboard"))).headers.get("location"),
      "http://localhost:3000/owner/dashboard"
    );

    // Caso 4: administrador accede a /admin (200) pero es redirigido desde /owner/dashboard y /tenant/dashboard
    mockUser = { id: "99999999-9999-9999-9999-999999999999", email: "admin@test.co" };
    mockProfile = { id: mockUser.id, role: "admin", suspended_at: null };
    assert.equal((await proxy(authedRequest("http://localhost:3000/admin"))).status, 200);
    assert.equal(
      (await proxy(authedRequest("http://localhost:3000/owner/dashboard"))).headers.get("location"),
      "http://localhost:3000/admin"
    );
    assert.equal(
      (await proxy(authedRequest("http://localhost:3000/tenant/dashboard"))).headers.get("location"),
      "http://localhost:3000/admin"
    );

    // Caso 5: usuario suspendido es expulsado a /login?error=suspended
    mockProfile = { id: mockUser.id, role: "admin", suspended_at: "2026-11-26T00:00:00Z" };
    const suspendedRes = await proxy(authedRequest("http://localhost:3000/admin"));
    assert.equal(suspendedRes.status, 307);
    assert.equal(suspendedRes.headers.get("location"), "http://localhost:3000/login?error=suspended");
  } finally {
    process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    process.env.NEXT_PUBLIC_DEMO_MODE = prevDemo;
    globalThis.fetch = prevFetch;
  }
});

// ---------------------------------------------------------------------------
// 8. Cierre Fase 1 (H-01 a H-05): Integridad de pagos, perfiles y firma 503
// ---------------------------------------------------------------------------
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
  (globalThis as unknown as { __TEST_REQUEST_COOKIES__?: Array<{ name: string; value: string }> }).__TEST_REQUEST_COOKIES__ = cookies;
}

const VALID_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]).toString("base64");

function stripSqlLineComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "");
}

test("H-01 y H-02 (SQL): protect_payments valida formato y existencia en Storage, bloquea sustitucion de comprobante y protege estados finales", () => {
  const sql = fs.readFileSync(MIGRATION_0011_PATH, "utf8");
  const fnMatch = sql.match(/create or replace function public\.protect_payments\(\)[\s\S]*?\$\$;/i);
  assert.ok(fnMatch, "Debe existir public.protect_payments() en 0011");
  const body = stripSqlLineComments(fnMatch[0]);

  // H-04: Dominio de estados y retiro del bypass de public.is_admin()
  assert.match(sql, /add constraint chk_payments_status_domain\s+check \(status in \('pendiente', 'comprobante_enviado', 'confirmado', 'rechazado'\)\)/i);
  assert.match(body, /new\.status not in \('pendiente', 'comprobante_enviado', 'confirmado', 'rechazado'\)/i);
  assert.match(body, /if current_setting\('role', true\) = 'service_role' then/i);
  assert.doesNotMatch(body, /public\.is_admin\(\)/i);

  // H-01: Formato {tenant_id}/{contract_id}/{uuid}.{pdf|jpg|jpeg|png|webp} + existencia en storage.objects
  assert.match(body, /\\\.\(pdf\|jpg\|jpeg\|png\|webp\)\$/i);
  assert.match(body, /from storage\.objects o\s+where o\.bucket_id = 'payment-receipts'\s+and o\.name = new\.receipt_url/i);
  assert.match(body, /if old\.receipt_url is not null and new\.receipt_url is distinct from old\.receipt_url then/i);

  // H-02: Estados finales inmutables (confirmado y rechazado) y validacion de comprobante al confirmar
  assert.match(body, /if old\.status in \('confirmado', 'rechazado'\) then/i);
  assert.match(body, /if old\.status not in \('pendiente', 'comprobante_enviado'\) then/i);
  assert.match(body, /if new\.status not in \('confirmado', 'rechazado'\) then/i);
  assert.match(body, /if old\.status = 'comprobante_enviado'\s+and new\.status = 'confirmado'\s+and \(old\.receipt_url is null or length\(trim\(old\.receipt_url\)\) = 0\) then/i);
  assert.match(sql, /create trigger trg_protect_payments\s+before insert or update on public\.payments/i);

  // H-04: prevent_payment_delete bloquea tanto confirmado como rechazado ANTES del bypass de service_role
  const deleteFn = sql.match(/create or replace function public\.prevent_payment_delete\(\)[\s\S]*?\$\$;/i)?.[0] ?? "";
  const finalCheckIdx = deleteFn.search(/if old\.status in \('confirmado', 'rechazado'\) then/i);
  const serviceRoleIdx = deleteFn.search(/if current_setting\('role', true\) = 'service_role' then/i);
  assert.ok(finalCheckIdx > -1 && serviceRoleIdx > finalCheckIdx, "prevent_payment_delete debe bloquear confirmado/rechazado incluso para service_role");
});

test("H-01 y H-02 (Reglas deterministas): inquilino no puede usar URL externa/inexistente ni sustituir comprobante; propietario no puede reabrir rechazado/confirmado", () => {
  const tenantId = "22222222-2222-2222-2222-222222222222";
  const ownerId = "11111111-1111-1111-1111-111111111111";
  const contractId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const validReceipt = `${tenantId}/${contractId}/33333333-3333-3333-3333-333333333333.pdf`;
  const existingStorageObjects = new Set<string>([validReceipt]);
  const validStatuses = new Set(["pendiente", "comprobante_enviado", "confirmado", "rechazado"]);
  const receiptRegex = new RegExp(
    `^${tenantId}/${contractId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(pdf|jpg|jpeg|png|webp)$`,
    "i"
  );

  function simulatePaymentInsert(actorId: string, status: string, receiptUrl: string | null) {
    if (!validStatuses.has(status)) return { ok: false, error: "Estado de pago invalido" };
    if (actorId === tenantId) {
      if (status !== "pendiente" && status !== "comprobante_enviado") {
        return { ok: false, error: "Inquilino no puede confirmar ni rechazar" };
      }
      if (receiptUrl && receiptUrl.trim().length > 0) {
        if (!receiptRegex.test(receiptUrl)) return { ok: false, error: "Formato invalido" };
        if (!existingStorageObjects.has(receiptUrl)) return { ok: false, error: "No existe en Storage" };
        return { ok: true, status: "comprobante_enviado", receipt_url: receiptUrl };
      }
      if (status === "comprobante_enviado") return { ok: false, error: "Falta comprobante" };
      return { ok: true, status: "pendiente", receipt_url: null };
    }
    return { ok: false, error: "No autorizado" };
  }

  function simulatePaymentUpdate(
    actorId: string,
    oldRow: { status: string; receipt_url: string | null },
    newRow: { status: string; receipt_url: string | null }
  ) {
    if (!validStatuses.has(newRow.status)) return { ok: false, error: "Estado fuera de dominio" };
    if (oldRow.status === "confirmado" || oldRow.status === "rechazado") {
      return { ok: false, error: "Estado final inmutable" };
    }
    if (oldRow.receipt_url !== null && newRow.receipt_url !== oldRow.receipt_url) {
      return { ok: false, error: "Comprobante inmutable" };
    }
    if (actorId === ownerId) {
      if (newRow.receipt_url !== oldRow.receipt_url) return { ok: false, error: "Propietario no altera comprobante" };
      if (newRow.status !== "confirmado" && newRow.status !== "rechazado") {
        return { ok: false, error: "Transicion invalida" };
      }
      if (oldRow.status === "comprobante_enviado" && newRow.status === "confirmado" && !oldRow.receipt_url) {
        return { ok: false, error: "Sin comprobante" };
      }
      return { ok: true, status: newRow.status };
    }
    if (actorId === tenantId) {
      if (oldRow.status !== "pendiente") return { ok: false, error: "Ya enviado" };
      if (!newRow.receipt_url || !receiptRegex.test(newRow.receipt_url) || !existingStorageObjects.has(newRow.receipt_url)) {
        return { ok: false, error: "Comprobante invalido" };
      }
      return { ok: true, status: "comprobante_enviado" };
    }
    return { ok: false, error: "No autorizado" };
  }

  // 1. URL externa, extension prohibida y archivo inexistente rechazados
  assert.equal(simulatePaymentInsert(tenantId, "comprobante_enviado", "https://evil.test/receipt.pdf").ok, false);
  assert.equal(simulatePaymentInsert(tenantId, "comprobante_enviado", `${tenantId}/${contractId}/33333333-3333-3333-3333-333333333333.svg`).ok, false);
  assert.equal(simulatePaymentInsert(tenantId, "comprobante_enviado", `${tenantId}/${contractId}/44444444-4444-4444-4444-444444444444.pdf`).ok, false);
  assert.equal(simulatePaymentInsert(tenantId, "comprobante_enviado", validReceipt).ok, true);

  // 2. Sustitucion o borrado de comprobante enviado bloqueado
  assert.equal(
    simulatePaymentUpdate(
      tenantId,
      { status: "comprobante_enviado", receipt_url: validReceipt },
      { status: "comprobante_enviado", receipt_url: `${tenantId}/${contractId}/55555555-5555-5555-5555-555555555555.pdf` }
    ).ok,
    false
  );
  assert.equal(
    simulatePaymentUpdate(
      tenantId,
      { status: "comprobante_enviado", receipt_url: validReceipt },
      { status: "pendiente", receipt_url: null }
    ).ok,
    false
  );

  // 3 y 4. Estados finales (rechazado / confirmado) inmutables para el propietario
  assert.equal(
    simulatePaymentUpdate(ownerId, { status: "rechazado", receipt_url: validReceipt }, { status: "confirmado", receipt_url: validReceipt }).ok,
    false
  );
  assert.equal(
    simulatePaymentUpdate(ownerId, { status: "confirmado", receipt_url: validReceipt }, { status: "rechazado", receipt_url: validReceipt }).ok,
    false
  );

  // 5. Estado fuera del dominio valido rechazado en SQL y schema Zod
  assert.equal(simulatePaymentInsert(tenantId, "confirmed", null).ok, false);
  assert.equal(paymentConfirmSchema.safeParse({ status: "confirmed" }).success, false);
  assert.equal(paymentConfirmSchema.safeParse({ status: "pendiente" }).success, false);
  assert.equal(paymentConfirmSchema.safeParse({ status: "confirmado" }).success, true);
  assert.equal(paymentConfirmSchema.safeParse({ status: "rechazado" }).success, true);
});

test("H-03 (SQL y reglas): protect_profile_insert sin pg_trigger_depth() y protect_profile_sensitive_fields protege campos sensibles, created_at y accepted_terms", () => {
  const sql = fs.readFileSync(MIGRATION_0011_PATH, "utf8");

  const insertFn = stripSqlLineComments(
    sql.match(/create or replace function public\.protect_profile_insert\(\)[\s\S]*?\$\$;/i)?.[0] ?? ""
  );
  assert.ok(insertFn, "Debe existir protect_profile_insert()");
  assert.doesNotMatch(insertFn, /pg_trigger_depth/i, "No debe existir bypass por pg_trigger_depth()");
  assert.match(insertFn, /current_setting\('role', true\) = 'service_role'/i);
  assert.match(insertFn, /session_user in \('postgres', 'supabase_admin', 'supabase_auth_admin'\)/i);

  const updateFn = stripSqlLineComments(
    sql.match(/create or replace function public\.protect_profile_sensitive_fields\(\)[\s\S]*?\$\$;/i)?.[0] ?? ""
  );
  assert.ok(updateFn, "Debe existir protect_profile_sensitive_fields() reafirmada en 0011");
  assert.match(sql, /create trigger trg_protect_profile_sensitive_fields\s+before update on public\.profiles/i);
  assert.match(updateFn, /new\.role is distinct from old\.role/i);
  assert.match(updateFn, /new\.email is distinct from old\.email/i);
  assert.match(updateFn, /new\.suspended_at is distinct from old\.suspended_at/i);
  assert.match(updateFn, /new\.suspended_reason is distinct from old\.suspended_reason/i);
  assert.match(updateFn, /new\.suspended_by is distinct from old\.suspended_by/i);
  assert.match(updateFn, /new\.created_at is distinct from old\.created_at/i);
  assert.match(updateFn, /old\.accepted_terms = true and new\.accepted_terms is distinct from true/i);

  // Verificacion determinista de las reglas de perfil (alta normal vs escalada/reversion)
  const baseProfile = {
    role: "tenant",
    email: "tenant@test.co",
    suspended_at: null as string | null,
    suspended_reason: null as string | null,
    suspended_by: null as string | null,
    created_at: "2026-01-01T00:00:00Z",
    accepted_terms: true,
    full_name: "Ana Perez",
  };
  function simulateProfileSelfUpdate(oldP: typeof baseProfile, patch: Partial<typeof baseProfile>) {
    const next = { ...oldP, ...patch };
    if (next.role !== oldP.role) return false;
    if (next.email !== oldP.email) return false;
    if (
      next.suspended_at !== oldP.suspended_at ||
      next.suspended_reason !== oldP.suspended_reason ||
      next.suspended_by !== oldP.suspended_by
    ) {
      return false;
    }
    if (next.created_at !== oldP.created_at) return false;
    if (oldP.accepted_terms && !next.accepted_terms) return false;
    return true;
  }

  assert.equal(simulateProfileSelfUpdate(baseProfile, { full_name: "Ana M. Perez" }), true);
  assert.equal(simulateProfileSelfUpdate(baseProfile, { role: "admin" }), false);
  assert.equal(simulateProfileSelfUpdate(baseProfile, { email: "otro@test.co" }), false);
  assert.equal(simulateProfileSelfUpdate(baseProfile, { suspended_at: "2026-12-01T00:00:00Z" }), false);
  assert.equal(simulateProfileSelfUpdate(baseProfile, { suspended_reason: "x" }), false);
  assert.equal(simulateProfileSelfUpdate(baseProfile, { suspended_by: "11111111-1111-1111-1111-111111111111" }), false);
  assert.equal(simulateProfileSelfUpdate(baseProfile, { created_at: "2020-01-01T00:00:00Z" }), false);
  assert.equal(simulateProfileSelfUpdate(baseProfile, { accepted_terms: false }), false);
});

test("H-02 (HTTP real): POST /api/payments/[id]/confirm bloquea estados finales (rechazado/confirmado), bloquea confirmacion sin comprobante y permite flujo valido", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = globalThis.fetch;

  const ownerId = "11111111-1111-1111-1111-111111111111";
  const tenantId = "22222222-2222-2222-2222-222222222222";
  const contractId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const paymentId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "mock-anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role";
  setTestCookies([
    { name: "sb-mock-auth-token", value: encodeMockSessionCookie({ id: ownerId, email: "owner@test.co" }) },
  ]);

  let currentPayment = {
    id: paymentId,
    amount: 1500000,
    concept: "Arriendo Diciembre",
    status: "rechazado",
    tenant_id: tenantId,
    receipt_url: `${tenantId}/${contractId}/33333333-3333-3333-3333-333333333333.pdf` as string | null,
    contract: { id: contractId, owner_id: ownerId },
  };
  let patchCalls = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.includes("/auth/v1/user")) {
      return new Response(JSON.stringify({ id: ownerId, email: "owner@test.co" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/rest/v1/profiles")) {
      return new Response(
        JSON.stringify({ id: ownerId, email: "owner@test.co", full_name: "Owner", role: "owner", suspended_at: null }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/rest/v1/payments") && method === "GET") {
      return new Response(JSON.stringify(currentPayment), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/rest/v1/payments") && method === "PATCH") {
      patchCalls += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as { status?: string };
      return new Response(JSON.stringify({ status: body.status }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/rest/v1/notifications") && method === "POST") {
      return new Response(JSON.stringify([]), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    // 1. Propietario intenta confirmar pago rechazado -> 409 (sin PATCH)
    const rejectedRes = await confirmPaymentPost(
      new Request(`http://localhost:3000/api/payments/${paymentId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "confirmado" }),
      }),
      { params: Promise.resolve({ id: paymentId }) }
    );
    assert.equal(rejectedRes.status, 409);
    assert.equal(patchCalls, 0);

    // 2. Propietario intenta rechazar pago ya confirmado -> 409 (sin PATCH)
    currentPayment = { ...currentPayment, status: "confirmado" };
    const confirmedRes = await confirmPaymentPost(
      new Request(`http://localhost:3000/api/payments/${paymentId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "rechazado" }),
      }),
      { params: Promise.resolve({ id: paymentId }) }
    );
    assert.equal(confirmedRes.status, 409);
    assert.equal(patchCalls, 0);

    // 3. Propietario intenta confirmar comprobante_enviado sin receipt_url -> 409
    currentPayment = { ...currentPayment, status: "comprobante_enviado", receipt_url: null };
    const missingReceiptRes = await confirmPaymentPost(
      new Request(`http://localhost:3000/api/payments/${paymentId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "confirmado" }),
      }),
      { params: Promise.resolve({ id: paymentId }) }
    );
    assert.equal(missingReceiptRes.status, 409);
    assert.equal(patchCalls, 0);

    // 4. Estado fuera de dominio ("confirmed") -> 400
    const badStatusRes = await confirmPaymentPost(
      new Request(`http://localhost:3000/api/payments/${paymentId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "confirmed" }),
      }),
      { params: Promise.resolve({ id: paymentId }) }
    );
    assert.equal(badStatusRes.status, 400);

    // 5. Flujo valido: comprobante_enviado con receipt_url -> 200 confirmado
    currentPayment = {
      ...currentPayment,
      status: "comprobante_enviado",
      receipt_url: `${tenantId}/${contractId}/33333333-3333-3333-3333-333333333333.pdf`,
    };
    const validRes = await confirmPaymentPost(
      new Request(`http://localhost:3000/api/payments/${paymentId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "confirmado" }),
      }),
      { params: Promise.resolve({ id: paymentId }) }
    );
    assert.equal(validRes.status, 200);
    const validJson = (await validRes.json()) as { ok: boolean; status: string };
    assert.equal(validJson.ok, true);
    assert.equal(validJson.status, "confirmado");
    assert.equal(patchCalls, 1);
  } finally {
    setTestCookies([]);
    process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    globalThis.fetch = prevFetch;
  }
});

test("H-05 (HTTP real): POST /api/contracts/[id]/sign devuelve 503 sin SUPABASE_SERVICE_ROLE_KEY (sin fallback) y firma correctamente cuando esta configurada", async () => {
  const signSrc = fs.readFileSync(
    path.join(ROOT, "src", "app", "api", "contracts", "[id]", "sign", "route.ts"),
    "utf8"
  );
  assert.doesNotMatch(signSrc, /createAdminClient\(\)\s*\?\?\s*supabase/);

  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevFetch = globalThis.fetch;

  const ownerId = "11111111-1111-1111-1111-111111111111";
  const tenantId = "22222222-2222-2222-2222-222222222222";
  const contractId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "mock-anon";
  setTestCookies([
    { name: "sb-mock-auth-token", value: encodeMockSessionCookie({ id: ownerId, email: "owner@test.co" }) },
  ]);

  let storageUploadAuthHeader = "";

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.includes("/auth/v1/user")) {
      return new Response(JSON.stringify({ id: ownerId, email: "owner@test.co" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/rest/v1/profiles")) {
      return new Response(
        JSON.stringify({ id: ownerId, email: "owner@test.co", full_name: "Owner", role: "owner", suspended_at: null }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/rest/v1/contracts") && method === "GET") {
      return new Response(
        JSON.stringify({
          id: contractId,
          owner_id: ownerId,
          tenant_id: tenantId,
          status: "pending_signatures",
          owner_signature_url: null,
          tenant_signature_url: `${contractId}/${tenantId}-tenant-44444444-4444-4444-4444-444444444444.png`,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/storage/v1/object/signatures/")) {
      const headers = new Headers(init?.headers);
      storageUploadAuthHeader = headers.get("authorization") ?? "";
      return new Response(JSON.stringify({ Key: "signatures/ok.png" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/rest/v1/contracts") && method === "PATCH") {
      return new Response(
        JSON.stringify({
          status: "active",
          signed_at: "2026-12-03T00:00:00Z",
          owner_signature_url: `${contractId}/${ownerId}-owner-ok.png`,
          tenant_signature_url: `${contractId}/${tenantId}-tenant-44444444-4444-4444-4444-444444444444.png`,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    // 1. Sin SUPABASE_SERVICE_ROLE_KEY -> 503 explicito
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const res503 = await signContractPost(
      new Request(`http://localhost:3000/api/contracts/${contractId}/sign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signatureDataUrl: `data:image/png;base64,${VALID_PNG_BASE64}` }),
      }),
      { params: Promise.resolve({ id: contractId }) }
    );
    assert.equal(res503.status, 503);
    const json503 = (await res503.json()) as { error: string };
    assert.match(json503.error, /SUPABASE_SERVICE_ROLE_KEY/i);
    assert.equal(storageUploadAuthHeader, "");

    // 2. Con SUPABASE_SERVICE_ROLE_KEY -> 200 y subida hecha con service_role
    process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-secret";
    const res200 = await signContractPost(
      new Request(`http://localhost:3000/api/contracts/${contractId}/sign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signatureDataUrl: `data:image/png;base64,${VALID_PNG_BASE64}` }),
      }),
      { params: Promise.resolve({ id: contractId }) }
    );
    assert.equal(res200.status, 200);
    const json200 = (await res200.json()) as { ok: boolean; finalized: boolean; status: string };
    assert.equal(json200.ok, true);
    assert.equal(json200.finalized, true);
    assert.equal(json200.status, "active");
    assert.equal(storageUploadAuthHeader, "Bearer mock-service-role-secret");
  } finally {
    setTestCookies([]);
    process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    globalThis.fetch = prevFetch;
  }
});
