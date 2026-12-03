import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as contractLifecyclePost } from "@/app/api/contracts/[id]/lifecycle/route";
import { POST as contractTermsPost } from "@/app/api/contracts/[id]/terms/route";
import { POST as contractSignPost } from "@/app/api/contracts/[id]/sign/route";
import { POST as paymentReceiptPost } from "@/app/api/payments/[id]/receipt/route";
import { POST as paymentConfirmPost } from "@/app/api/payments/[id]/confirm/route";
import { POST as expensesPost } from "@/app/api/expenses/route";
import { DELETE as expenseDelete } from "@/app/api/expenses/[id]/route";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const TENANT_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "99999999-9999-4999-8999-999999999999";
const CONTRACT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PROPERTY_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PAYMENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EXPENSE_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const RECEIPT_FILE = "33333333-3333-4333-8333-333333333333.pdf";

const VALID_PNG_DATA_URL =
  "data:image/png;base64," +
  Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]).toString("base64");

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

function withMockEnv(
  run: (setActor: (actor: { id: string; email: string; role: "owner" | "tenant" | "admin" }) => void) => Promise<void>,
  handler: (
    url: string,
    method: string,
    bodyText: string,
    actor: { id: string; email: string; role: "owner" | "tenant" | "admin" },
    init?: RequestInit
  ) => Response | null
) {
  return async () => {
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevFetch = globalThis.fetch;

    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "mock-anon";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role";

    let actor: { id: string; email: string; role: "owner" | "tenant" | "admin" } = {
      id: OWNER_ID,
      email: "owner@test.co",
      role: "owner",
    };

    const setActor = (next: { id: string; email: string; role: "owner" | "tenant" | "admin" }) => {
      actor = next;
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
        return new Response(
          JSON.stringify({
            id: actor.id,
            email: actor.email,
            full_name: actor.role,
            role: actor.role,
            suspended_at: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      const custom = handler(url, method, bodyText, actor, init);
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

test(
  "Fase 5 (Contratos lifecycle): bloquea admin (403), suspende a paused si inmueble moderado o <4 fotos y renueva contrato expiring",
  withMockEnv(
    async (setActor) => {
      // 1. Admin recibe 403
      setActor({ id: ADMIN_ID, email: "admin@test.co", role: "admin" });
      const adminRes = await contractLifecyclePost(
        new NextRequest(`http://localhost:3000/api/contracts/${CONTRACT_ID}/lifecycle`, {
          method: "POST",
          body: JSON.stringify({ action: "suspend" }),
        }),
        { params: Promise.resolve({ id: CONTRACT_ID }) }
      );
      assert.equal(adminRes.status, 403);

      // 2. Propietario suspende contrato de propiedad moderada -> property status = paused
      setActor({ id: OWNER_ID, email: "owner@test.co", role: "owner" });
      state.moderationStatus = "suspended";
      state.photoCount = 5;
      state.contractStatus = "active";
      state.resetPatches();
      const modRes = await contractLifecyclePost(
        new NextRequest(`http://localhost:3000/api/contracts/${CONTRACT_ID}/lifecycle`, {
          method: "POST",
          body: JSON.stringify({ action: "suspend" }),
        }),
        { params: Promise.resolve({ id: CONTRACT_ID }) }
      );
      assert.equal(modRes.status, 200);
      assert.equal(state.lastPropertyPatch?.status, "paused");

      // 3. Propietario suspende contrato de propiedad con <4 fotos -> property status = paused
      state.moderationStatus = "active";
      state.photoCount = 2;
      state.resetPatches();
      const fewPhotosRes = await contractLifecyclePost(
        new NextRequest(`http://localhost:3000/api/contracts/${CONTRACT_ID}/lifecycle`, {
          method: "POST",
          body: JSON.stringify({ action: "suspend" }),
        }),
        { params: Promise.resolve({ id: CONTRACT_ID }) }
      );
      assert.equal(fewPhotosRes.status, 200);
      assert.equal(state.lastPropertyPatch?.status, "paused");

      // 4. Propietario suspende contrato de propiedad sana con >=4 fotos -> property status = published
      state.moderationStatus = "active";
      state.photoCount = 4;
      state.resetPatches();
      const cleanRes = await contractLifecyclePost(
        new NextRequest(`http://localhost:3000/api/contracts/${CONTRACT_ID}/lifecycle`, {
          method: "POST",
          body: JSON.stringify({ action: "suspend" }),
        }),
        { params: Promise.resolve({ id: CONTRACT_ID }) }
      );
      assert.equal(cleanRes.status, 200);
      assert.equal(state.lastPropertyPatch?.status, "published");

      // 5. Propietario renueva contrato expiring -> active + 12 meses exactos en Bogota
      state.contractStatus = "expiring";
      state.resetPatches();
      const renewRes = await contractLifecyclePost(
        new NextRequest(`http://localhost:3000/api/contracts/${CONTRACT_ID}/lifecycle`, {
          method: "POST",
          body: JSON.stringify({ action: "renew" }),
        }),
        { params: Promise.resolve({ id: CONTRACT_ID }) }
      );
      assert.equal(renewRes.status, 200);
      assert.equal(state.lastContractPatch?.status, "active");
      assert.equal(state.lastContractPatch?.end_date, "2027-12-15");
    },
    (url, method, bodyText) => {
      if (url.includes("/rest/v1/contracts") && method === "GET") {
        return new Response(
          JSON.stringify({
            id: CONTRACT_ID,
            owner_id: OWNER_ID,
            tenant_id: TENANT_ID,
            property_id: PROPERTY_ID,
            status: state.contractStatus,
            end_date: "2026-12-15",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/rest/v1/contracts") && method === "PATCH") {
        state.lastContractPatch = JSON.parse(bodyText);
        return new Response(JSON.stringify({ id: CONTRACT_ID }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/properties") && method === "GET") {
        return new Response(
          JSON.stringify({ id: PROPERTY_ID, moderation_status: state.moderationStatus }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/rest/v1/property_images") && (method === "HEAD" || method === "GET")) {
        return new Response(method === "HEAD" ? null : "[]", {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "content-range": `0-0/${state.photoCount}`,
          },
        });
      }
      if (url.includes("/rest/v1/properties") && method === "PATCH") {
        state.lastPropertyPatch = JSON.parse(bodyText);
        return new Response(JSON.stringify({ id: PROPERTY_ID }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return null;
    }
  )
);

const state = {
  moderationStatus: "active",
  photoCount: 4,
  contractStatus: "active",
  lastPropertyPatch: null as Record<string, unknown> | null,
  lastContractPatch: null as Record<string, unknown> | null,
  resetPatches() {
    this.lastPropertyPatch = null;
    this.lastContractPatch = null;
  },
};

test("Fase 5 (Contratos terms y sign): bloquea admin en terms, exige fechas antes de primera firma y notifica a la contraparte", async () => {
  const notifications: Array<Record<string, unknown>> = [];
  let mockContract = {
    id: CONTRACT_ID,
    owner_id: OWNER_ID,
    tenant_id: TENANT_ID,
    status: "pending_signatures",
    start_date: null as string | null,
    end_date: null as string | null,
    owner_signature_url: null as string | null,
    tenant_signature_url: null as string | null,
    signed_at: null as string | null,
  };

  await withMockEnv(
    async (setActor) => {
      // 1. Admin bloqueado en terms
      setActor({ id: ADMIN_ID, email: "admin@test.co", role: "admin" });
      const adminTerms = await contractTermsPost(
        new NextRequest(`http://localhost:3000/api/contracts/${CONTRACT_ID}/terms`, {
          method: "POST",
          body: JSON.stringify({
            terms: "Clausulas actualizadas del contrato de arriendo",
            startDate: "2026-12-01",
            endDate: "2027-12-01",
          }),
        }),
        { params: Promise.resolve({ id: CONTRACT_ID }) }
      );
      assert.equal(adminTerms.status, 403);

      // 2. Primera firma sin fechas definidas -> 409
      setActor({ id: OWNER_ID, email: "owner@test.co", role: "owner" });
      const noDatesSign = await contractSignPost(
        new NextRequest(`http://localhost:3000/api/contracts/${CONTRACT_ID}/sign`, {
          method: "POST",
          body: JSON.stringify({ signatureDataUrl: VALID_PNG_DATA_URL }),
        }),
        { params: Promise.resolve({ id: CONTRACT_ID }) }
      );
      assert.equal(noDatesSign.status, 409);

      // 3. Propietario guarda terminos -> 200 y notifica al inquilino
      const saveTerms = await contractTermsPost(
        new NextRequest(`http://localhost:3000/api/contracts/${CONTRACT_ID}/terms`, {
          method: "POST",
          body: JSON.stringify({
            terms: "Clausulas actualizadas del contrato de arriendo",
            startDate: "2026-12-01",
            endDate: "2027-12-01",
          }),
        }),
        { params: Promise.resolve({ id: CONTRACT_ID }) }
      );
      assert.equal(saveTerms.status, 200);
      assert.ok(notifications.some((n) => n.type === "contract_terms_updated" && n.user_id === TENANT_ID));

      // 4. Primera firma con fechas -> 200 y notifica a la contraparte
      mockContract = {
        ...mockContract,
        start_date: "2026-12-01",
        end_date: "2027-12-01",
      };
      const firstSign = await contractSignPost(
        new NextRequest(`http://localhost:3000/api/contracts/${CONTRACT_ID}/sign`, {
          method: "POST",
          body: JSON.stringify({ signatureDataUrl: VALID_PNG_DATA_URL }),
        }),
        { params: Promise.resolve({ id: CONTRACT_ID }) }
      );
      assert.equal(firstSign.status, 200);
      const signBody = (await firstSign.json()) as { finalized: boolean };
      assert.equal(signBody.finalized, false);
      assert.ok(notifications.some((n) => n.type === "contract_signature_pending" && n.user_id === TENANT_ID));
    },
    (url, method, bodyText) => {
      if (url.includes("/rest/v1/contracts") && method === "GET") {
        return new Response(JSON.stringify(mockContract), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/contracts") && method === "PATCH") {
        return new Response(
          JSON.stringify({
            id: CONTRACT_ID,
            status: "pending_signatures",
            signed_at: null,
            owner_signature_url: `${CONTRACT_ID}/owner.png`,
            tenant_signature_url: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/storage/v1/object/signatures/")) {
        return new Response(JSON.stringify({ Key: "signatures/mock.png" }), {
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
      return null;
    }
  )();
});

test("Fase 5 (Pagos receipt y confirm H-07): inquilino adjunta comprobante a cobro pendiente, bloquea inexistente/repetido y admin bloqueado en confirm", async () => {
  const notifications: Array<Record<string, unknown>> = [];
  let storageHasFile = true;
  let paymentRow = {
    id: PAYMENT_ID,
    contract_id: CONTRACT_ID,
    tenant_id: TENANT_ID,
    amount: 1600000,
    concept: "Canon enero",
    status: "pendiente",
    receipt_url: null as string | null,
    contract: { id: CONTRACT_ID, owner_id: OWNER_ID },
  };
  const validPath = `${TENANT_ID}/${CONTRACT_ID}/${RECEIPT_FILE}`;

  await withMockEnv(
    async (setActor) => {
      // 1. Propietario no puede adjuntar comprobante (403)
      setActor({ id: OWNER_ID, email: "owner@test.co", role: "owner" });
      const ownerReceiptRes = await paymentReceiptPost(
        new NextRequest(`http://localhost:3000/api/payments/${PAYMENT_ID}/receipt`, {
          method: "POST",
          body: JSON.stringify({ receiptPath: validPath }),
        }),
        { params: Promise.resolve({ id: PAYMENT_ID }) }
      );
      assert.equal(ownerReceiptRes.status, 403);

      // 2. Admin bloqueado en confirm (cierre H-07)
      setActor({ id: ADMIN_ID, email: "admin@test.co", role: "admin" });
      const adminConfirmRes = await paymentConfirmPost(
        new NextRequest(`http://localhost:3000/api/payments/${PAYMENT_ID}/confirm`, {
          method: "POST",
          body: JSON.stringify({ status: "confirmado" }),
        }),
        { params: Promise.resolve({ id: PAYMENT_ID }) }
      );
      assert.equal(adminConfirmRes.status, 403);

      // 3. Inquilino con archivo inexistente en Storage -> 400
      setActor({ id: TENANT_ID, email: "tenant@test.co", role: "tenant" });
      storageHasFile = false;
      const missingFileRes = await paymentReceiptPost(
        new NextRequest(`http://localhost:3000/api/payments/${PAYMENT_ID}/receipt`, {
          method: "POST",
          body: JSON.stringify({ receiptPath: validPath }),
        }),
        { params: Promise.resolve({ id: PAYMENT_ID }) }
      );
      assert.equal(missingFileRes.status, 400);

      // 4. Inquilino adjunta comprobante valido a pago pendiente -> 200 + notifica propietario
      storageHasFile = true;
      const okRes = await paymentReceiptPost(
        new NextRequest(`http://localhost:3000/api/payments/${PAYMENT_ID}/receipt`, {
          method: "POST",
          body: JSON.stringify({ receiptPath: validPath }),
        }),
        { params: Promise.resolve({ id: PAYMENT_ID }) }
      );
      assert.equal(okRes.status, 200);
      assert.ok(notifications.some((n) => n.type === "payment_receipt_attached" && n.user_id === OWNER_ID));

      // 5. Intento de sustituir comprobante cuando ya esta comprobante_enviado -> 409
      paymentRow = { ...paymentRow, status: "comprobante_enviado", receipt_url: validPath };
      const duplicateRes = await paymentReceiptPost(
        new NextRequest(`http://localhost:3000/api/payments/${PAYMENT_ID}/receipt`, {
          method: "POST",
          body: JSON.stringify({ receiptPath: validPath }),
        }),
        { params: Promise.resolve({ id: PAYMENT_ID }) }
      );
      assert.equal(duplicateRes.status, 409);
    },
    (url, method, bodyText) => {
      if (url.includes("/rest/v1/payments") && method === "GET") {
        return new Response(JSON.stringify(paymentRow), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/storage/v1/object/list/payment-receipts")) {
        return new Response(
          JSON.stringify(storageHasFile ? [{ name: RECEIPT_FILE }] : []),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/rest/v1/payments") && method === "PATCH") {
        return new Response(
          JSON.stringify({ ...paymentRow, status: "comprobante_enviado", receipt_url: validPath }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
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
      return null;
    }
  )();
});

test("Fase 5 (Gastos API): valida rol owner, monto positivo, propiedad propia y permite crear/eliminar", async () => {
  let propertyOwnerId = OWNER_ID;

  await withMockEnv(
    async (setActor) => {
      // 1. Inquilino bloqueado (403)
      setActor({ id: TENANT_ID, email: "tenant@test.co", role: "tenant" });
      const tenantRes = await expensesPost(
        new NextRequest("http://localhost:3000/api/expenses", {
          method: "POST",
          body: JSON.stringify({ propertyId: PROPERTY_ID, type: "Predial", amount: 250000, period: "2026-12" }),
        })
      );
      assert.equal(tenantRes.status, 403);

      // 2. Monto <= 0 rechazado (400)
      setActor({ id: OWNER_ID, email: "owner@test.co", role: "owner" });
      const badAmountRes = await expensesPost(
        new NextRequest("http://localhost:3000/api/expenses", {
          method: "POST",
          body: JSON.stringify({ propertyId: PROPERTY_ID, type: "Predial", amount: 0, period: "2026-12" }),
        })
      );
      assert.equal(badAmountRes.status, 400);

      // 3. Inmueble ajeno rechazado (403)
      propertyOwnerId = "55555555-5555-4555-8555-555555555555";
      const foreignRes = await expensesPost(
        new NextRequest("http://localhost:3000/api/expenses", {
          method: "POST",
          body: JSON.stringify({ propertyId: PROPERTY_ID, type: "Predial", amount: 250000, period: "2026-12" }),
        })
      );
      assert.equal(foreignRes.status, 403);

      // 4. Propietario crea gasto valido -> 201
      propertyOwnerId = OWNER_ID;
      const createRes = await expensesPost(
        new NextRequest("http://localhost:3000/api/expenses", {
          method: "POST",
          body: JSON.stringify({ propertyId: PROPERTY_ID, type: "Predial", amount: 250000, period: "2026-12" }),
        })
      );
      assert.equal(createRes.status, 201);

      // 5. Eliminar gasto propio -> 200; ajeno -> 403
      const delOk = await expenseDelete(
        new NextRequest(`http://localhost:3000/api/expenses/${EXPENSE_ID}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: EXPENSE_ID }) }
      );
      assert.equal(delOk.status, 200);

      propertyOwnerId = "55555555-5555-4555-8555-555555555555";
      const delForbidden = await expenseDelete(
        new NextRequest(`http://localhost:3000/api/expenses/${EXPENSE_ID}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: EXPENSE_ID }) }
      );
      assert.equal(delForbidden.status, 403);
    },
    (url, method) => {
      if (url.includes("/rest/v1/properties") && method === "GET") {
        return new Response(JSON.stringify({ id: PROPERTY_ID, owner_id: propertyOwnerId }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/expenses") && method === "POST") {
        return new Response(
          JSON.stringify({
            id: EXPENSE_ID,
            property_id: PROPERTY_ID,
            type: "Predial",
            amount: 250000,
            period: "2026-12",
            created_at: "2026-12-03T15:00:00Z",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/rest/v1/expenses") && method === "GET") {
        return new Response(
          JSON.stringify({ id: EXPENSE_ID, property: { owner_id: propertyOwnerId } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/rest/v1/expenses") && method === "DELETE") {
        return new Response(JSON.stringify({ id: EXPENSE_ID }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return null;
    }
  )();
});
