import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import {
  parseJsonBody,
  sanitizeSupabaseError,
  validateUuidParam,
} from "@/lib/api/http";
import {
  decodeSignaturePngDataUrl,
  isSafeStoragePath,
  isValidUuid,
} from "@/lib/storage/private-files";
import { authorizePrivateStoragePath } from "@/lib/storage/server-access";
import {
  buildPropertyCreateRecord,
  buildPropertyUpdateRecord,
  createPropertyPayloadSchema,
  updatePropertyPayloadSchema,
} from "@/modules/properties/payload";
import { getHomePathForRole } from "@/modules/auth/types";
import { resolveHomeRouteForRole } from "@/modules/auth/service";
import { POST as transitionPost } from "@/app/api/requests/[id]/transition/route";
import {
  DELETE as deletePropertyHandler,
  PATCH as patchPropertyHandler,
} from "@/app/api/properties/[id]/route";
import { POST as signedUrlPost } from "@/app/api/storage/signed-url/route";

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
// 1. Primitivas HTTP y saneamiento de errores PostgreSQL / Supabase
// ---------------------------------------------------------------------------
test("API HTTP: sanitizeSupabaseError preserva P0001 de dominio y oculta detalles tecnicos SQL", () => {
  const domainTriggerErr = sanitizeSupabaseError(
    { code: "P0001", message: "Un pago en estado final (confirmado) no puede modificarse" },
    "Error genérico"
  );
  assert.equal(domainTriggerErr.status, 400);
  assert.equal(
    domainTriggerErr.message,
    "Un pago en estado final (confirmado) no puede modificarse"
  );

  const uuidErr = sanitizeSupabaseError(
    { code: "22P02", message: 'invalid input syntax for type uuid: "abc"' },
    "Error genérico"
  );
  assert.equal(uuidErr.status, 400);
  assert.doesNotMatch(uuidErr.message, /uuid|syntax/i);

  const dupErr = sanitizeSupabaseError(
    {
      code: "23505",
      message: 'duplicate key value violates unique constraint "idx_contracts_request_id_unique"',
    },
    "Error genérico"
  );
  assert.equal(dupErr.status, 409);
  assert.doesNotMatch(dupErr.message, /idx_contracts_request_id_unique|constraint/i);

  const rlsErr = sanitizeSupabaseError(
    { code: "42501", message: 'permission denied for table "payments"' },
    "Error genérico"
  );
  assert.equal(rlsErr.status, 403);
  assert.doesNotMatch(rlsErr.message, /payments|table/i);

  const notFoundErr = sanitizeSupabaseError(
    { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
    "Error genérico"
  );
  assert.equal(notFoundErr.status, 404);

  const schemaErr = sanitizeSupabaseError(
    { code: "42P01", message: 'relation "public.secret_table" does not exist' },
    "No se pudo completar la operación"
  );
  assert.equal(schemaErr.status, 400);
  assert.equal(schemaErr.message, "No se pudo completar la operación");

  const connErr = sanitizeSupabaseError(
    { code: "08006", message: "connection failure" },
    "Error interno del servidor"
  );
  assert.equal(connErr.status, 500);
  assert.equal(connErr.message, "Error interno del servidor");
});

test("API HTTP: validateUuidParam y parseJsonBody validan entradas consistentemente", async () => {
  assert.equal(isValidUuid("11111111-1111-1111-1111-111111111111"), true);
  assert.equal(isValidUuid("not-a-uuid"), false);

  assert.equal(validateUuidParam("11111111-1111-1111-1111-111111111111"), null);
  const badRes = validateUuidParam("bad-id", "ID de prueba inválido");
  assert.ok(badRes);
  assert.equal(badRes.status, 400);
  assert.deepEqual(await badRes.json(), { error: "ID de prueba inválido" });

  const schema = z.object({ name: z.string().min(3, "Nombre muy corto") });
  const okParsed = await parseJsonBody(
    new Request("http://localhost/test", {
      method: "POST",
      body: JSON.stringify({ name: "Apartamento" }),
    }),
    schema
  );
  assert.equal(okParsed.ok, true);
  if (okParsed.ok) assert.equal(okParsed.data.name, "Apartamento");

  const badJson = await parseJsonBody(
    new Request("http://localhost/test", { method: "POST", body: "{invalid" }),
    schema,
    "Payload inválido"
  );
  assert.equal(badJson.ok, false);
  if (!badJson.ok) assert.equal(badJson.response.status, 400);

  const badField = await parseJsonBody(
    new Request("http://localhost/test", { method: "POST", body: JSON.stringify({ name: "ab" }) }),
    schema
  );
  assert.equal(badField.ok, false);
  if (!badField.ok) {
    assert.equal(badField.response.status, 400);
    assert.deepEqual(await badField.response.json(), { error: "Nombre muy corto" });
  }
});

// ---------------------------------------------------------------------------
// 2. Validación de rutas de Storage privado y decodificación de firmas PNG
// ---------------------------------------------------------------------------
test("Storage privado: isSafeStoragePath y decodeSignaturePngDataUrl bloquean payloads manipulados", () => {
  assert.equal(isSafeStoragePath("11111111-1111-1111-1111-111111111111/doc.pdf"), true);
  assert.equal(isSafeStoragePath("../secret/doc.pdf"), false);
  assert.equal(isSafeStoragePath("/leading/doc.pdf"), false);
  assert.equal(isSafeStoragePath("a//b.pdf"), false);
  assert.equal(isSafeStoragePath("a\\b.pdf"), false);
  assert.equal(isSafeStoragePath("a/%2e%2e/b.pdf"), false);
  assert.equal(isSafeStoragePath("single-segment.pdf", 2), false);

  const validPng = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d,
  ]).toString("base64");
  const okSig = decodeSignaturePngDataUrl(`data:image/png;base64,${validPng}`);
  assert.equal(okSig.ok, true);

  const fakePng = Buffer.from("<svg></svg>").toString("base64");
  const badSig = decodeSignaturePngDataUrl(`data:image/png;base64,${fakePng}`);
  assert.equal(badSig.ok, false);

  const emptySig = decodeSignaturePngDataUrl("data:image/png;base64,");
  assert.equal(emptySig.ok, false);
});

// ---------------------------------------------------------------------------
// 3. Normalización compartida de payloads de propiedades y rutas por rol
// ---------------------------------------------------------------------------
test("Propiedades: buildPropertyCreateRecord y buildPropertyUpdateRecord normalizan administracion y parqueadero", () => {
  const baseInput = {
    name: "Apartamento Laureles",
    type: "apartamento" as const,
    max_people: 3,
    area_sqm: 75,
    location: "Medellín",
    description: "Amplio y luminoso",
    rental_type: "vivienda" as const,
    price: 2200000,
    price_period: "mes" as const,
    includes_administration: true,
    administration_fee: 350000,
    has_parking: false,
    parking: 2,
    parking_type: "cubierto" as const,
    stratum: 4,
  };

  // El esquema de características rechaza combinaciones contradictorias antes de llegar a BD
  assert.equal(
    createPropertyPayloadSchema.safeParse({
      ...baseInput,
      includes_administration: true,
      administration_fee: 350000,
    }).success,
    false
  );
  assert.equal(
    createPropertyPayloadSchema.safeParse({
      ...baseInput,
      has_parking: false,
      parking: 2,
    }).success,
    false
  );

  // Entradas coherentes se normalizan y siempre crean en borrador
  const parsedCreate = createPropertyPayloadSchema.parse({
    ...baseInput,
    includes_administration: true,
    administration_fee: null,
    has_parking: false,
    parking: 0,
    parking_type: null,
  });
  const createRec = buildPropertyCreateRecord("11111111-1111-1111-1111-111111111111", parsedCreate);
  assert.equal(createRec.status, "draft");
  assert.equal(createRec.administration_fee, null);
  assert.equal(createRec.parking, 0);
  assert.equal(createRec.parking_type, null);

  const parsedUpdate = updatePropertyPayloadSchema.parse({
    ...baseInput,
    includes_administration: false,
    administration_fee: 420000,
    has_parking: true,
    parking: 1,
    parking_type: "cubierto",
  });
  const updateRec = buildPropertyUpdateRecord(parsedUpdate);
  assert.equal(updateRec.administration_fee, 420000);
  assert.equal(updateRec.parking, 1);
  assert.equal(updateRec.parking_type, "cubierto");

  // Rutas por rol unificadas
  assert.equal(getHomePathForRole("owner"), resolveHomeRouteForRole("owner"));
  assert.equal(getHomePathForRole("tenant"), resolveHomeRouteForRole("tenant"));
  assert.equal(getHomePathForRole("admin"), resolveHomeRouteForRole("admin"));
  assert.equal(getHomePathForRole(null), "/");
});

// ---------------------------------------------------------------------------
// 4. Autorización por bucket en authorizePrivateStoragePath + POST /api/storage/signed-url
// ---------------------------------------------------------------------------
test("Storage Access: authorizePrivateStoragePath aplica reglas exactas por bucket", async () => {
  const ownerId = "11111111-1111-1111-1111-111111111111";
  const tenantId = "22222222-2222-2222-2222-222222222222";
  const intruderId = "33333333-3333-3333-3333-333333333333";
  const contractId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const registeredSigPath = `${contractId}/${ownerId}-owner-44444444-4444-4444-4444-444444444444.png`;
  const personalDocPath = `${tenantId}/55555555-5555-5555-5555-555555555555.pdf`;

  const fakeClient = {
    from(table: string) {
      return {
        select() {
          return {
            eq(col: string, val: string) {
              return {
                eq(col2: string, val2: string) {
                  return {
                    async maybeSingle() {
                      if (
                        table === "user_personal_documents" &&
                        col === "user_id" &&
                        val === tenantId &&
                        col2 === "file_path" &&
                        val2 === personalDocPath
                      ) {
                        return { data: { id: "doc-1", user_id: tenantId, file_path: personalDocPath } };
                      }
                      return { data: null };
                    },
                  };
                },
                async maybeSingle() {
                  if (table === "contracts" && val === contractId) {
                    return {
                      data: {
                        id: contractId,
                        owner_id: ownerId,
                        tenant_id: tenantId,
                        owner_signature_url: registeredSigPath,
                        tenant_signature_url: null,
                      },
                    };
                  }
                  return { data: null };
                },
              };
            },
          };
        },
      };
    },
  } as unknown as Parameters<typeof authorizePrivateStoragePath>[0]["dbReader"];

  // Firma registrada: participante permitido, tercero bloqueado, firma no registrada bloqueada
  assert.deepEqual(
    await authorizePrivateStoragePath({
      bucket: "signatures",
      path: registeredSigPath,
      userId: tenantId,
      isAdmin: false,
      dbReader: fakeClient,
      userClient: fakeClient,
    }),
    { ok: true }
  );
  const intruderSig = await authorizePrivateStoragePath({
    bucket: "signatures",
    path: registeredSigPath,
    userId: intruderId,
    isAdmin: false,
    dbReader: fakeClient,
    userClient: fakeClient,
  });
  assert.equal(intruderSig.ok, false);
  if (!intruderSig.ok) assert.equal(intruderSig.status, 403);

  const unregisteredSig = await authorizePrivateStoragePath({
    bucket: "signatures",
    path: `${contractId}/${ownerId}-owner-99999999-9999-9999-9999-999999999999.png`,
    userId: ownerId,
    isAdmin: false,
    dbReader: fakeClient,
    userClient: fakeClient,
  });
  assert.equal(unregisteredSig.ok, false);

  // Documento personal: dueño permitido, otro usuario bloqueado
  assert.deepEqual(
    await authorizePrivateStoragePath({
      bucket: "personal-documents",
      path: personalDocPath,
      userId: tenantId,
      isAdmin: false,
      dbReader: fakeClient,
      userClient: fakeClient,
    }),
    { ok: true }
  );
  const otherPersonal = await authorizePrivateStoragePath({
    bucket: "personal-documents",
    path: personalDocPath,
    userId: intruderId,
    isAdmin: false,
    dbReader: fakeClient,
    userClient: fakeClient,
  });
  assert.equal(otherPersonal.ok, false);
  if (!otherPersonal.ok) assert.equal(otherPersonal.status, 403);

  // Path traversal bloqueado con 400
  const traversal = await authorizePrivateStoragePath({
    bucket: "identity-documents",
    path: `../${ownerId}/doc.pdf`,
    userId: ownerId,
    isAdmin: false,
    dbReader: fakeClient,
    userClient: fakeClient,
  });
  assert.equal(traversal.ok, false);
  if (!traversal.ok) assert.equal(traversal.status, 400);
});

// ---------------------------------------------------------------------------
// 5. HTTP real: POST /api/requests/[id]/transition (refactorizado con server-transition)
// ---------------------------------------------------------------------------
test("Requests transition (HTTP real): valida UUID, permisos por rol, moderacion 409 y RPC atomico 200", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevFetch = globalThis.fetch;

  const ownerId = "11111111-1111-1111-1111-111111111111";
  const tenantId = "22222222-2222-2222-2222-222222222222";
  const reqId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const propId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const createdContractId = "cccccccc-cccc-cccc-cccc-cccccccccccc";

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "mock-anon";

  let actor = { id: ownerId, email: "owner@test.co", role: "owner" as "owner" | "tenant" };
  let moderationStatus = "active";
  let rpcCalled = false;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/auth/v1/user")) {
      return new Response(JSON.stringify({ id: actor.id, email: actor.email }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/rest/v1/profiles")) {
      return new Response(
        JSON.stringify({
          id: actor.id,
          email: actor.email,
          full_name: "Usuario Test",
          role: actor.role,
          suspended_at: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/rest/v1/rental_requests")) {
      return new Response(
        JSON.stringify({
          id: reqId,
          tenant_id: tenantId,
          status: "docs_submitted",
          property: {
            id: propId,
            owner_id: ownerId,
            rental_type: "vivienda",
            max_rental_days: null,
            status: "published",
            moderation_status: moderationStatus,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/rest/v1/rpc/accept_request_and_create_contract")) {
      rpcCalled = true;
      return new Response(JSON.stringify({ contract_id: createdContractId }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    setTestCookies([{ name: "sb-mock-auth-token", value: encodeMockSessionCookie(actor) }]);

    // 1. UUID inválido -> 400
    const badIdRes = await transitionPost(
      new Request("http://localhost/api/requests/not-uuid/transition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "second_accept" }),
      }),
      { params: Promise.resolve({ id: "not-uuid" }) }
    );
    assert.equal(badIdRes.status, 400);

    // 2. Inquilino intenta acción de propietario -> 403
    actor = { id: tenantId, email: "tenant@test.co", role: "tenant" };
    setTestCookies([{ name: "sb-mock-auth-token", value: encodeMockSessionCookie(actor) }]);
    const forbiddenRes = await transitionPost(
      new Request(`http://localhost/api/requests/${reqId}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "second_accept" }),
      }),
      { params: Promise.resolve({ id: reqId }) }
    );
    assert.equal(forbiddenRes.status, 403);

    // 3. Inmueble con moderación vigente -> 409 sin llamar RPC
    actor = { id: ownerId, email: "owner@test.co", role: "owner" };
    moderationStatus = "suspended";
    setTestCookies([{ name: "sb-mock-auth-token", value: encodeMockSessionCookie(actor) }]);
    const modRes = await transitionPost(
      new Request(`http://localhost/api/requests/${reqId}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "second_accept" }),
      }),
      { params: Promise.resolve({ id: reqId }) }
    );
    assert.equal(modRes.status, 409);
    assert.equal(rpcCalled, false);

    // 4. second_accept válido -> invoca RPC atómico y devuelve 200 + contractId
    moderationStatus = "active";
    const okRes = await transitionPost(
      new Request(`http://localhost/api/requests/${reqId}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "second_accept" }),
      }),
      { params: Promise.resolve({ id: reqId }) }
    );
    assert.equal(okRes.status, 200);
    assert.equal(rpcCalled, true);
    assert.deepEqual(await okRes.json(), {
      ok: true,
      status: "accepted",
      contractId: createdContractId,
    });
  } finally {
    setTestCookies([]);
    process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    globalThis.fetch = prevFetch;
  }
});

// ---------------------------------------------------------------------------
// 6. HTTP real: PATCH y DELETE /api/properties/[id] + POST /api/storage/signed-url
// ---------------------------------------------------------------------------
test("Properties [id] y Signed URL (HTTP real): validan UUID, reglas de publicacion/eliminacion y ocultan errores tecnicos SQL", async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevFetch = globalThis.fetch;

  const ownerId = "11111111-1111-1111-1111-111111111111";
  const propId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "mock-anon";
  setTestCookies([
    { name: "sb-mock-auth-token", value: encodeMockSessionCookie({ id: ownerId, email: "owner@test.co" }) },
  ]);

  let photoCount = 2;
  let propModeration = "active";
  let hasBlockingContract = false;
  let simulateSqlLeakOnPatch = false;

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
    if (url.includes("/rest/v1/properties") && method === "GET") {
      return new Response(
        JSON.stringify({
          id: propId,
          owner_id: ownerId,
          name: "Apto Prueba",
          status: "draft",
          moderation_status: propModeration,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/rest/v1/property_images")) {
      return new Response(null, {
        status: 200,
        headers: { "content-range": `0-0/${photoCount}` },
      });
    }
    if (url.includes("/rest/v1/properties") && method === "PATCH") {
      if (simulateSqlLeakOnPatch) {
        return new Response(
          JSON.stringify({
            code: "42P01",
            message: 'relation "public.internal_audit_shadow" does not exist',
          }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("/rest/v1/contracts") && method === "GET") {
      return new Response(JSON.stringify(hasBlockingContract ? [{ id: "contract-1" }] : []), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    // 1. UUID inválido en PATCH -> 400
    const badIdPatch = await patchPropertyHandler(
      new Request("http://localhost/api/properties/invalid/status", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "published" }),
      }),
      { params: Promise.resolve({ id: "invalid" }) }
    );
    assert.equal(badIdPatch.status, 400);

    // 2. Publicar con < 4 fotos -> 400
    photoCount = 2;
    const fewPhotosRes = await patchPropertyHandler(
      new Request(`http://localhost/api/properties/${propId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "published" }),
      }),
      { params: Promise.resolve({ id: propId }) }
    );
    assert.equal(fewPhotosRes.status, 400);

    // 3. Publicar inmueble moderado -> 409
    photoCount = 5;
    propModeration = "paused_by_admin";
    const modPatchRes = await patchPropertyHandler(
      new Request(`http://localhost/api/properties/${propId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "published" }),
      }),
      { params: Promise.resolve({ id: propId }) }
    );
    assert.equal(modPatchRes.status, 409);

    // 4. Error técnico de Postgres nunca se filtra en la respuesta HTTP
    propModeration = "active";
    simulateSqlLeakOnPatch = true;
    const sqlLeakRes = await patchPropertyHandler(
      new Request(`http://localhost/api/properties/${propId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "published" }),
      }),
      { params: Promise.resolve({ id: propId }) }
    );
    const sqlLeakBody = (await sqlLeakRes.json()) as { error: string };
    assert.doesNotMatch(sqlLeakBody.error, /internal_audit_shadow|relation/i);

    // 5. Eliminar propiedad con contrato vigente -> 409
    hasBlockingContract = true;
    const delBlockedRes = await deletePropertyHandler(
      new Request(`http://localhost/api/properties/${propId}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: propId }) }
    );
    assert.equal(delBlockedRes.status, 409);

    // 6. Signed URL rechaza path traversal con 400
    const badSignedUrlRes = await signedUrlPost(
      new Request("http://localhost/api/storage/signed-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bucket: "identity-documents", path: `../${ownerId}/doc.pdf` }),
      })
    );
    assert.equal(badSignedUrlRes.status, 400);
  } finally {
    setTestCookies([]);
    process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    globalThis.fetch = prevFetch;
  }
});
