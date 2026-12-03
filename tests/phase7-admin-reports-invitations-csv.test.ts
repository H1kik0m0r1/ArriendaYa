import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { csvCell, sanitizeCsvFormula } from "@/lib/csv/safe-csv";
import {
  canAcceptOwnerInvitation,
  computeInvitationExpiresAt,
  getDefaultOwnerInvitationDays,
  isInvitationExpired,
} from "@/modules/auth/invitations";
import { POST as reportsPost } from "@/app/api/reports/route";
import { POST as reportReplyPost } from "@/app/api/reports/[id]/reply/route";
import {
  GET as invitationsGet,
  POST as invitationsPost,
  DELETE as invitationsDelete,
} from "@/app/api/admin/invitations/route";
import { GET as adminAuditGet } from "@/app/api/admin/audit/route";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_OWNER_ID = "55555555-5555-4555-8555-555555555555";
const TENANT_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "99999999-9999-4999-8999-999999999999";
const FAKE_ADMIN_ID = "88888888-8888-4888-8888-888888888888";
const PROPERTY_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const REPORT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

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

type MockActor = {
  id: string;
  email: string;
  role: "owner" | "tenant" | "admin";
  suspended_at?: string | null;
};

function withMockEnv(
  run: (setActor: (actor: MockActor) => void) => Promise<void>,
  handler: (url: string, method: string, bodyText: string, actor: MockActor) => Response | null
) {
  return async () => {
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevFetch = globalThis.fetch;

    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "mock-anon";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role";

    let actor: MockActor = { id: TENANT_ID, email: "tenant@test.co", role: "tenant", suspended_at: null };
    const setActor = (next: MockActor) => {
      actor = { suspended_at: null, ...next };
      setTestCookies([
        { name: "sb-mock-auth-token", value: encodeMockSessionCookie({ id: next.id, email: next.email }) },
      ]);
    };
    setActor(actor);

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const bodyText = typeof init?.body === "string" ? init.body : "";

      if (url.includes("/auth/v1/user")) {
        return new Response(JSON.stringify({ id: actor.id, email: actor.email }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/profiles")) {
        const profileObj = {
          id: actor.id,
          email: actor.email,
          full_name: actor.role,
          role: actor.role,
          suspended_at: actor.suspended_at ?? null,
        };
        return new Response(
          JSON.stringify(url.includes("id=in.") ? [profileObj] : profileObj),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      const custom = handler(url, method, bodyText, actor);
      if (custom) return custom;

      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      await run(setActor);
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
      process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
      globalThis.fetch = prevFetch;
      setTestCookies([]);
    }
  };
}

// ---------------------------------------------------------------------------
// 1. Reportar inmuebles (POST /api/reports)
// ---------------------------------------------------------------------------
test("Fase 7.1 (Reportar inmueble): valida UUID, bloquea auto-reporte y duplicados activos, permite reporte valido", async () => {
  let hasDuplicate = false;

  await withMockEnv(
    async (setActor) => {
      // 1. UUID invalido -> 400
      setActor({ id: TENANT_ID, email: "tenant@test.co", role: "tenant" });
      const badUuid = await reportsPost(
        new NextRequest("http://localhost:3000/api/reports", {
          method: "POST",
          body: JSON.stringify({
            propertyId: "not-a-uuid",
            reason: "Informacion falsa",
            description: "Las fotos no corresponden al apartamento publicado.",
          }),
        })
      );
      assert.equal(badUuid.status, 400);

      // 2. Propietario intentando reportar su propio inmueble -> 400
      setActor({ id: OWNER_ID, email: "owner@test.co", role: "owner" });
      const selfReport = await reportsPost(
        new NextRequest("http://localhost:3000/api/reports", {
          method: "POST",
          body: JSON.stringify({
            propertyId: PROPERTY_ID,
            reason: "Prueba propia",
            description: "Intento de reporte sobre mi propio inmueble.",
          }),
        })
      );
      assert.equal(selfReport.status, 400);

      // 3. Inquilino crea reporte valido -> 201
      setActor({ id: TENANT_ID, email: "tenant@test.co", role: "tenant" });
      hasDuplicate = false;
      const validRes = await reportsPost(
        new NextRequest("http://localhost:3000/api/reports", {
          method: "POST",
          body: JSON.stringify({
            propertyId: PROPERTY_ID,
            reason: "Precio inconsistente",
            description: "El precio anunciado no coincide con lo que solicitan por mensaje.",
          }),
        })
      );
      assert.equal(validRes.status, 201);

      // 4. Duplicado activo del mismo inquilino sobre el mismo inmueble -> 409
      hasDuplicate = true;
      const dupRes = await reportsPost(
        new NextRequest("http://localhost:3000/api/reports", {
          method: "POST",
          body: JSON.stringify({
            propertyId: PROPERTY_ID,
            reason: "Precio inconsistente",
            description: "Reenvio accidental del mismo reporte activo.",
          }),
        })
      );
      assert.equal(dupRes.status, 409);
    },
    (url, method, bodyText) => {
      if (url.includes("/rest/v1/properties") && method === "GET") {
        return new Response(JSON.stringify({ id: PROPERTY_ID, owner_id: OWNER_ID }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/reports") && method === "GET") {
        return new Response(JSON.stringify(hasDuplicate ? [{ id: REPORT_ID }] : []), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/reports") && method === "POST") {
        const body = JSON.parse(bodyText);
        return new Response(
          JSON.stringify({ id: REPORT_ID, ...body, created_at: "2026-12-03T16:00:00Z" }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      return null;
    }
  )();
});

// ---------------------------------------------------------------------------
// 2. Protección de resoluciones administrativas (POST /api/reports/[id]/reply)
// ---------------------------------------------------------------------------
test("Fase 7.2 (Resoluciones de reportes y H-08): bloquea inquilino, admin suspendido y propietario sobre resolucion admin; fuerza reviewed_by desde servidor", async () => {
  let reportRow = {
    id: REPORT_ID,
    reporter_id: TENANT_ID,
    target_type: "property",
    target_id: PROPERTY_ID,
    reason: "Fotos enganosas",
    status: "pendiente",
    response: null as string | null,
    reviewed_by: null as string | null,
  };
  let lastPatchBody: Record<string, unknown> | null = null;
  const notifications: Array<Record<string, unknown>> = [];

  await withMockEnv(
    async (setActor) => {
      // 1. Inquilino no puede resolver/responder reportes (403)
      setActor({ id: TENANT_ID, email: "tenant@test.co", role: "tenant" });
      const tenantRes = await reportReplyPost(
        new NextRequest(`http://localhost:3000/api/reports/${REPORT_ID}/reply`, {
          method: "POST",
          body: JSON.stringify({ status: "resuelto", response: "Me lo apruebo solo" }),
        }),
        { params: Promise.resolve({ id: REPORT_ID }) }
      );
      assert.equal(tenantRes.status, 403);

      // 2. Admin suspendido bloqueado (403)
      setActor({
        id: ADMIN_ID,
        email: "admin@test.co",
        role: "admin",
        suspended_at: "2026-12-01T00:00:00Z",
      });
      const suspendedAdminRes = await reportReplyPost(
        new NextRequest(`http://localhost:3000/api/reports/${REPORT_ID}/reply`, {
          method: "POST",
          body: JSON.stringify({ status: "resuelto", response: "Resuelto por suspendido" }),
        }),
        { params: Promise.resolve({ id: REPORT_ID }) }
      );
      assert.equal(suspendedAdminRes.status, 403);

      // 3. Admin activo resuelve reporte; ignora reviewed_by y campos originales enviados por cliente
      setActor({ id: ADMIN_ID, email: "admin@test.co", role: "admin", suspended_at: null });
      const adminResolve = await reportReplyPost(
        new NextRequest(`http://localhost:3000/api/reports/${REPORT_ID}/reply`, {
          method: "POST",
          body: JSON.stringify({
            status: "resuelto",
            response: "Caso verificado y cerrado oficialmente.",
            reviewed_by: FAKE_ADMIN_ID,
            reporter_id: FAKE_ADMIN_ID,
            reason: "Motivo alterado",
          }),
        }),
        { params: Promise.resolve({ id: REPORT_ID }) }
      );
      assert.equal(adminResolve.status, 200);
      assert.equal(lastPatchBody?.reviewed_by, ADMIN_ID);
      assert.equal(lastPatchBody?.reporter_id, undefined);
      assert.equal(lastPatchBody?.reason, undefined);
      assert.equal(notifications.length, 1);

      // 4. Transicion invalida desde resuelto -> pendiente rechazada (409)
      reportRow = {
        ...reportRow,
        status: "resuelto",
        response: "Caso verificado y cerrado oficialmente.",
        reviewed_by: ADMIN_ID,
      };
      const badTransition = await reportReplyPost(
        new NextRequest(`http://localhost:3000/api/reports/${REPORT_ID}/reply`, {
          method: "POST",
          body: JSON.stringify({ status: "pendiente" }),
        }),
        { params: Promise.resolve({ id: REPORT_ID }) }
      );
      assert.equal(badTransition.status, 409);

      // 5. Propietario NO puede sobrescribir reporte ya resuelto/revisado por admin (409)
      setActor({ id: OWNER_ID, email: "owner@test.co", role: "owner" });
      const ownerOverwrite = await reportReplyPost(
        new NextRequest(`http://localhost:3000/api/reports/${REPORT_ID}/reply`, {
          method: "POST",
          body: JSON.stringify({ response: "Intento reabrir reporte resuelto por admin" }),
        }),
        { params: Promise.resolve({ id: REPORT_ID }) }
      );
      assert.equal(ownerOverwrite.status, 409);

      // 6. Propietario ajeno bloqueado (403)
      reportRow = { ...reportRow, status: "pendiente", reviewed_by: null, response: null };
      setActor({ id: OTHER_OWNER_ID, email: "other@test.co", role: "owner" });
      const foreignOwner = await reportReplyPost(
        new NextRequest(`http://localhost:3000/api/reports/${REPORT_ID}/reply`, {
          method: "POST",
          body: JSON.stringify({ response: "Respuesta de tercero no autorizado" }),
        }),
        { params: Promise.resolve({ id: REPORT_ID }) }
      );
      assert.equal(foreignOwner.status, 403);
    },
    (url, method, bodyText) => {
      if (url.includes("/rest/v1/reports") && method === "GET") {
        return new Response(JSON.stringify(reportRow), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/reports") && method === "PATCH") {
        lastPatchBody = JSON.parse(bodyText);
        return new Response(
          JSON.stringify({ id: REPORT_ID, status: lastPatchBody?.status, reviewed_by: lastPatchBody?.reviewed_by }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/rest/v1/properties") && method === "GET") {
        return new Response(JSON.stringify({ id: PROPERTY_ID, owner_id: OWNER_ID }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/notifications") && method === "POST") {
        const parsed = JSON.parse(bodyText);
        if (Array.isArray(parsed)) notifications.push(...parsed);
        else notifications.push(parsed);
        return new Response(JSON.stringify(parsed), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/activity_log") && method === "POST") {
        return new Response(JSON.stringify({ ok: true }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      return null;
    }
  )();
});

// ---------------------------------------------------------------------------
// 3. Gestión de invitaciones de propietarios (DELETE + expiración configurable)
// ---------------------------------------------------------------------------
test("Fase 7.3 (Invitaciones): expiracion configurable, bloqueo de expiradas/usadas y DELETE autorizado", async () => {
  const now = Date.parse("2026-12-03T16:00:00Z");
  assert.equal(getDefaultOwnerInvitationDays("14"), 14);
  assert.equal(getDefaultOwnerInvitationDays("999"), 7);
  assert.equal(getDefaultOwnerInvitationDays("invalid"), 7);

  const computed = computeInvitationExpiresAt(undefined, now, "10");
  assert.equal(computed.ok, true);
  if (computed.ok) {
    assert.equal(computed.days, 10);
    assert.ok(Date.parse(computed.expiresAt) > now);
  }
  assert.equal(computeInvitationExpiresAt(0, now).ok, false);
  assert.equal(computeInvitationExpiresAt(120, now).ok, false);

  assert.equal(isInvitationExpired("2026-12-03T15:59:59Z", now), true);
  assert.equal(canAcceptOwnerInvitation({ used_at: null, expires_at: "2026-12-03T15:59:59Z" }, now), false);
  assert.equal(canAcceptOwnerInvitation({ used_at: "2026-12-02T10:00:00Z", expires_at: "2026-12-20T00:00:00Z" }, now), false);
  assert.equal(canAcceptOwnerInvitation({ used_at: null, expires_at: "2026-12-10T16:00:00Z" }, now), true);

  let existingInv: { email: string; used_at: string | null; expires_at: string | null } | null = null;
  const prevDefaultDays = process.env.OWNER_INVITATION_DEFAULT_DAYS;
  process.env.OWNER_INVITATION_DEFAULT_DAYS = "14";

  try {
    await withMockEnv(
      async (setActor) => {
        // 1. Propietario no puede crear ni eliminar invitaciones (403)
        setActor({ id: OWNER_ID, email: "owner@test.co", role: "owner" });
        const ownerDel = await invitationsDelete(
          new NextRequest("http://localhost:3000/api/admin/invitations?email=nuevo@test.co", {
            method: "DELETE",
          })
        );
        assert.equal(ownerDel.status, 403);

        // 2. Admin consulta defaultExpiryDays desde configuracion central
        setActor({ id: ADMIN_ID, email: "admin@test.co", role: "admin" });
        const getRes = await invitationsGet();
        assert.equal(getRes.status, 200);
        const getBody = (await getRes.json()) as { defaultExpiryDays: number };
        assert.equal(getBody.defaultExpiryDays, 14);

        // 3. Admin crea invitacion usando duracion configurable por defecto (14 dias)
        existingInv = null;
        const postRes = await invitationsPost(
          new NextRequest("http://localhost:3000/api/admin/invitations", {
            method: "POST",
            body: JSON.stringify({ email: "nuevo@test.co" }),
          })
        );
        assert.equal(postRes.status, 201);
        const postBody = (await postRes.json()) as { expiresInDays: number; expires_at: string };
        assert.equal(postBody.expiresInDays, 14);
        assert.ok(Date.parse(postBody.expires_at) > Date.now());

        // 4. Eliminar invitacion utilizada -> 409 (protege consistencia con propietarios registrados)
        existingInv = {
          email: "usado@test.co",
          used_at: "2026-12-01T12:00:00Z",
          expires_at: "2026-12-15T12:00:00Z",
        };
        const delUsedRes = await invitationsDelete(
          new NextRequest("http://localhost:3000/api/admin/invitations?email=usado@test.co", {
            method: "DELETE",
          })
        );
        assert.equal(delUsedRes.status, 409);

        // 5. Eliminar invitacion pendiente/expirada -> 200
        existingInv = {
          email: "pendiente@test.co",
          used_at: null,
          expires_at: "2026-12-01T00:00:00Z",
        };
        const delPendingRes = await invitationsDelete(
          new NextRequest("http://localhost:3000/api/admin/invitations?email=pendiente@test.co", {
            method: "DELETE",
          })
        );
        assert.equal(delPendingRes.status, 200);

        // 6. Eliminar invitacion inexistente -> 404
        existingInv = null;
        const delNotFound = await invitationsDelete(
          new NextRequest("http://localhost:3000/api/admin/invitations?email=nadie@test.co", {
            method: "DELETE",
          })
        );
        assert.equal(delNotFound.status, 404);
      },
      (url, method) => {
        if (url.includes("/rest/v1/owner_invitations") && method === "GET") {
          if (url.includes("email=eq.")) {
            return new Response(JSON.stringify(existingInv), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/rest/v1/owner_invitations") && method === "POST") {
          return new Response(JSON.stringify({ ok: true }), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/rest/v1/owner_invitations") && method === "DELETE") {
          return new Response(JSON.stringify(existingInv ? { email: existingInv.email } : null), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/rest/v1/activity_log") && method === "POST") {
          return new Response(JSON.stringify({ ok: true }), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          });
        }
        return null;
      }
    )();
  } finally {
    process.env.OWNER_INVITATION_DEFAULT_DAYS = prevDefaultDays;
  }
});

// ---------------------------------------------------------------------------
// 4. Protección contra inyección de fórmulas CSV (safe-csv + /api/admin/audit)
// ---------------------------------------------------------------------------
test("Fase 7.4 (CSV seguro): neutraliza formulas maliciosas con o sin espacios/control y conserva valores normales", async () => {
  // Casos maliciosos
  assert.equal(sanitizeCsvFormula("=SUM(A1:A10)"), "'=SUM(A1:A10)");
  assert.equal(sanitizeCsvFormula("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
  assert.equal(sanitizeCsvFormula("-2+3+cmd|' /C calc'!A0"), "'-2+3+cmd|' /C calc'!A0");
  assert.equal(sanitizeCsvFormula("@SUM(1+1)"), "'@SUM(1+1)");
  assert.equal(sanitizeCsvFormula("  =HYPERLINK(\"http://evil.test\")"), "'  =HYPERLINK(\"http://evil.test\")");
  assert.equal(sanitizeCsvFormula("\t=1+1"), "'\t=1+1");
  assert.equal(sanitizeCsvFormula("\r\n+1+1"), "'\r\n+1+1");

  // Comillas internas escapadas correctamente
  assert.equal(csvCell('=HYPERLINK("http://evil.test","click")'), "\"'=HYPERLINK(\"\"http://evil.test\"\",\"\"click\"\")\"");

  // Valores normales intactos
  assert.equal(sanitizeCsvFormula("admin.user_suspended"), "admin.user_suspended");
  assert.equal(sanitizeCsvFormula("Maria Jose Perez"), "Maria Jose Perez");
  assert.equal(sanitizeCsvFormula("usuario@arriendaya.co"), "usuario@arriendaya.co");
  assert.equal(sanitizeCsvFormula("2026-12-03T16:00:00Z"), "2026-12-03T16:00:00Z");
  assert.equal(csvCell("Texto normal, con coma"), '"Texto normal, con coma"');

  // Prueba HTTP real en GET /api/admin/audit?format=csv
  await withMockEnv(
    async (setActor) => {
      setActor({ id: ADMIN_ID, email: "admin@test.co", role: "admin" });
      const res = await adminAuditGet(
        new NextRequest("http://localhost:3000/api/admin/audit?format=csv")
      );
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type") || "", /text\/csv/i);
      const csv = await res.text();
      assert.ok(csv.includes('"\'=CMD|\'calc\'!A0"'));
      assert.ok(csv.includes('"\'+2+3"'));
      assert.ok(csv.includes('"admin.report_updated"'));
    },
    (url, method) => {
      if (url.includes("/rest/v1/activity_log") && method === "GET") {
        return new Response(
          JSON.stringify([
            {
              id: "log-1",
              created_at: "2026-12-03T16:00:00Z",
              user_id: ADMIN_ID,
              action: "admin.report_updated",
              result: "success",
              target_type: "report",
              target_id: "=CMD|'calc'!A0",
              entity: "+2+3",
              details: {},
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return null;
    }
  )();
});
