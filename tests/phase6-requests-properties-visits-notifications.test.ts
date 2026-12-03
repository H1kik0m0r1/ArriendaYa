import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { isValidVideoUrl, toSafeVideoEmbedUrl } from "@/lib/utils";
import { createUnreadRealtimeTracker } from "@/modules/notifications/unread-sync";
import {
  buildPropertyUpdateRecord,
  findChangedContractLockedFields,
  updatePropertyPayloadSchema,
} from "@/modules/properties/payload";
import { extractPropertyImageStoragePath } from "@/modules/properties/storage";
import { POST as requestTransitionPost } from "@/app/api/requests/[id]/transition/route";
import { POST as documentReviewPost } from "@/app/api/documents/[id]/review/route";
import {
  PUT as propertyPut,
  PATCH as propertyPatch,
} from "@/app/api/properties/[id]/route";
import { DELETE as propertyImageDelete } from "@/app/api/properties/[id]/images/[imageId]/route";
import { PATCH as visitPatch } from "@/app/api/visits/[id]/route";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_OWNER_ID = "55555555-5555-4555-8555-555555555555";
const TENANT_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "99999999-9999-4999-8999-999999999999";
const PROPERTY_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const REQUEST_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DOC_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const IMAGE_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const VISIT_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";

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

type MockActor = { id: string; email: string; role: "owner" | "tenant" | "admin" };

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

    let actor: MockActor = { id: OWNER_ID, email: "owner@test.co", role: "owner" };
    const setActor = (next: MockActor) => {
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
// 1. Flujo second_return y revisión de documentos
// ---------------------------------------------------------------------------
test("Fase 6.1 (second_return y documentos): valida roles, estados, idempotencia y notificaciones sin duplicados", async () => {
  const notifications: Array<Record<string, unknown>> = [];
  let reqStatus = "docs_submitted";
  let reqReturnMessage: string | null = null;
  let docStatus = "pendiente";

  await withMockEnv(
    async (setActor) => {
      // 1. Inquilino no puede devolver ni revisar documentos (403)
      setActor({ id: TENANT_ID, email: "tenant@test.co", role: "tenant" });
      const tenantReturn = await requestTransitionPost(
        new NextRequest(`http://localhost:3000/api/requests/${REQUEST_ID}/transition`, {
          method: "POST",
          body: JSON.stringify({ action: "second_return", returnMessage: "Falta certificado" }),
        }),
        { params: Promise.resolve({ id: REQUEST_ID }) }
      );
      assert.equal(tenantReturn.status, 403);

      const tenantDocReview = await documentReviewPost(
        new NextRequest(`http://localhost:3000/api/documents/${DOC_ID}/review`, {
          method: "POST",
          body: JSON.stringify({ status: "aprobado" }),
        }),
        { params: Promise.resolve({ id: DOC_ID }) }
      );
      assert.equal(tenantDocReview.status, 403);

      // 2. Propietario no puede ejecutar second_return si la solicitud esta en pending (400)
      setActor({ id: OWNER_ID, email: "owner@test.co", role: "owner" });
      reqStatus = "pending";
      const badStateReturn = await requestTransitionPost(
        new NextRequest(`http://localhost:3000/api/requests/${REQUEST_ID}/transition`, {
          method: "POST",
          body: JSON.stringify({ action: "second_return", returnMessage: "Falta soporte" }),
        }),
        { params: Promise.resolve({ id: REQUEST_ID }) }
      );
      assert.equal(badStateReturn.status, 400);

      // 3. Revisar documento cuando solicitud esta en pending -> 409
      const badStateDoc = await documentReviewPost(
        new NextRequest(`http://localhost:3000/api/documents/${DOC_ID}/review`, {
          method: "POST",
          body: JSON.stringify({ status: "rechazado" }),
        }),
        { params: Promise.resolve({ id: DOC_ID }) }
      );
      assert.equal(badStateDoc.status, 409);

      // 4. Propietario devuelve desde docs_submitted -> 200 (no duplica notif del trigger 0004)
      reqStatus = "docs_submitted";
      const firstReturn = await requestTransitionPost(
        new NextRequest(`http://localhost:3000/api/requests/${REQUEST_ID}/transition`, {
          method: "POST",
          body: JSON.stringify({ action: "second_return", returnMessage: "Adjunta extractos legibles" }),
        }),
        { params: Promise.resolve({ id: REQUEST_ID }) }
      );
      assert.equal(firstReturn.status, 200);
      assert.equal(notifications.length, 0);

      // 5. Propietario actualiza instrucciones desde returned -> 200 y notifica al inquilino
      reqStatus = "returned";
      reqReturnMessage = "Adjunta extractos legibles";
      const updatedReturn = await requestTransitionPost(
        new NextRequest(`http://localhost:3000/api/requests/${REQUEST_ID}/transition`, {
          method: "POST",
          body: JSON.stringify({ action: "second_return", returnMessage: "Adjunta extractos y cedula" }),
        }),
        { params: Promise.resolve({ id: REQUEST_ID }) }
      );
      assert.equal(updatedReturn.status, 200);
      assert.equal(notifications.length, 1);
      assert.equal(notifications[0].type, "request_returned");
      assert.equal(notifications[0].user_id, TENANT_ID);

      // 6. Repetir exactamente el mismo returnMessage es idempotente (sin duplicar notificacion)
      reqReturnMessage = "Adjunta extractos y cedula";
      const sameReturn = await requestTransitionPost(
        new NextRequest(`http://localhost:3000/api/requests/${REQUEST_ID}/transition`, {
          method: "POST",
          body: JSON.stringify({ action: "second_return", returnMessage: "Adjunta extractos y cedula" }),
        }),
        { params: Promise.resolve({ id: REQUEST_ID }) }
      );
      assert.equal(sameReturn.status, 200);
      assert.equal(notifications.length, 1);

      // 7. Propietario rechaza documento -> 200 + notifica document_reviewed; repetir mismo estado no duplica
      const rejectDoc = await documentReviewPost(
        new NextRequest(`http://localhost:3000/api/documents/${DOC_ID}/review`, {
          method: "POST",
          body: JSON.stringify({ status: "rechazado" }),
        }),
        { params: Promise.resolve({ id: DOC_ID }) }
      );
      assert.equal(rejectDoc.status, 200);
      assert.equal(notifications.length, 2);
      assert.equal(notifications[1].type, "document_reviewed");

      docStatus = "rechazado";
      const repeatDoc = await documentReviewPost(
        new NextRequest(`http://localhost:3000/api/documents/${DOC_ID}/review`, {
          method: "POST",
          body: JSON.stringify({ status: "rechazado" }),
        }),
        { params: Promise.resolve({ id: DOC_ID }) }
      );
      assert.equal(repeatDoc.status, 200);
      assert.equal(notifications.length, 2);

      // 8. Admin autorizado tambien puede aprobar el documento
      setActor({ id: ADMIN_ID, email: "admin@test.co", role: "admin" });
      const adminApprove = await documentReviewPost(
        new NextRequest(`http://localhost:3000/api/documents/${DOC_ID}/review`, {
          method: "POST",
          body: JSON.stringify({ status: "aprobado" }),
        }),
        { params: Promise.resolve({ id: DOC_ID }) }
      );
      assert.equal(adminApprove.status, 200);
      assert.equal(notifications.length, 3);
    },
    (url, method, bodyText) => {
      if (url.includes("/rest/v1/rental_requests") && method === "GET") {
        return new Response(
          JSON.stringify({
            id: REQUEST_ID,
            tenant_id: TENANT_ID,
            status: reqStatus,
            return_message: reqReturnMessage,
            property: {
              id: PROPERTY_ID,
              name: "Apto Norte",
              owner_id: OWNER_ID,
              rental_type: "vivienda",
              max_rental_days: null,
              status: "published",
              moderation_status: "active",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/rest/v1/rental_requests") && method === "PATCH") {
        return new Response(JSON.stringify({ id: REQUEST_ID, status: "returned" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/request_documents") && method === "GET") {
        return new Response(
          JSON.stringify({
            id: DOC_ID,
            request_id: REQUEST_ID,
            doc_type: "Cedula",
            status: docStatus,
            request: {
              id: REQUEST_ID,
              tenant_id: TENANT_ID,
              status: reqStatus,
              property: { id: PROPERTY_ID, owner_id: OWNER_ID, name: "Apto Norte" },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/rest/v1/request_documents") && method === "PATCH") {
        const body = JSON.parse(bodyText);
        return new Response(JSON.stringify({ id: DOC_ID, status: body.status }), {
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

// ---------------------------------------------------------------------------
// 2. Bloqueo de edición de inmuebles con contrato activo
// ---------------------------------------------------------------------------
test("Fase 6.2 (Inmueble con contrato activo): bloquea cambios contractuales y de estado en servidor, permite cambios informativos", async () => {
  const existingProp = {
    id: PROPERTY_ID,
    owner_id: OWNER_ID,
    status: "rented",
    moderation_status: "active",
    name: "Apartamento Chapinero",
    type: "apartamento",
    max_people: 3,
    area_sqm: 70,
    location: "Bogota",
    address: "Cra 7 # 50",
    rental_type: "vivienda",
    price: 2000000,
    price_period: "mes",
    max_rental_days: null,
    includes_administration: true,
    administration_fee: null,
    deposit_months: 1,
    requires_cosigner: false,
    furnished: "sin amoblar",
    pets_allowed: true,
    has_parking: true,
    parking: 1,
    parking_type: "cubierto",
    stratum: 4,
    description: "Original",
    contact_phone: "3001112233",
    video_url: null,
  };

  assert.deepEqual(
    findChangedContractLockedFields(existingProp, { ...existingProp, description: "Nueva descripcion" }),
    []
  );
  assert.deepEqual(
    findChangedContractLockedFields(existingProp, { ...existingProp, price: 2500000 }),
    ["price"]
  );

  await withMockEnv(
    async () => {
      // 1. PUT cambiando precio con contrato vigente -> 409
      const blockedPut = await propertyPut(
        new NextRequest(`http://localhost:3000/api/properties/${PROPERTY_ID}`, {
          method: "PUT",
          body: JSON.stringify({
            ...existingProp,
            price: 2500000,
          }),
        }),
        { params: Promise.resolve({ id: PROPERTY_ID }) }
      );
      assert.equal(blockedPut.status, 409);

      // 2. PUT cambiando solo descripcion y video seguro con contrato vigente -> 200
      const allowedPut = await propertyPut(
        new NextRequest(`http://localhost:3000/api/properties/${PROPERTY_ID}`, {
          method: "PUT",
          body: JSON.stringify({
            ...existingProp,
            description: "Descripcion actualizada",
            video_url: "https://youtu.be/dQw4w9WgXcQ",
          }),
        }),
        { params: Promise.resolve({ id: PROPERTY_ID }) }
      );
      assert.equal(allowedPut.status, 200);

      // 3. PATCH cambiando status con contrato vigente -> 409
      const blockedPatch = await propertyPatch(
        new NextRequest(`http://localhost:3000/api/properties/${PROPERTY_ID}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "published" }),
        }),
        { params: Promise.resolve({ id: PROPERTY_ID }) }
      );
      assert.equal(blockedPatch.status, 409);
    },
    (url, method) => {
      if (url.includes("/rest/v1/properties") && method === "GET") {
        return new Response(JSON.stringify(existingProp), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/contracts") && method === "GET") {
        return new Response(JSON.stringify([{ id: "contract-active-1", status: "active" }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/properties") && method === "PATCH") {
        return new Response(JSON.stringify({ id: PROPERTY_ID }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return null;
    }
  )();
});

// ---------------------------------------------------------------------------
// 3. Seguridad de videos: toSafeVideoEmbedUrl()
// ---------------------------------------------------------------------------
test("Fase 6.4 (Videos seguros): toSafeVideoEmbedUrl normaliza YouTube/Vimeo y bloquea URLs manipuladas en frontend y backend", () => {
  // Validos
  assert.equal(
    toSafeVideoEmbedUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
  );
  assert.equal(
    toSafeVideoEmbedUrl("https://youtu.be/dQw4w9WgXcQ"),
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
  );
  assert.equal(
    toSafeVideoEmbedUrl("https://www.youtube.com/shorts/dQw4w9WgXcQ"),
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
  );
  assert.equal(
    toSafeVideoEmbedUrl("https://vimeo.com/123456789"),
    "https://player.vimeo.com/video/123456789"
  );
  assert.equal(
    toSafeVideoEmbedUrl("https://player.vimeo.com/video/987654321"),
    "https://player.vimeo.com/video/987654321"
  );

  // Invalidos / manipulados
  const unsafeUrls = [
    "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "javascript:alert(1)//youtube.com",
    "data:text/html,<script>alert(1)</script>",
    "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
    "https://evil.com/https://youtube.com/watch?v=dQw4w9WgXcQ",
    "https://user:pass@www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/watch?v=invalid",
    "https://vimeo.com/notanumber",
    "https://dailymotion.com/video/x8abcde",
  ];
  for (const bad of unsafeUrls) {
    assert.equal(toSafeVideoEmbedUrl(bad), null, `Debe rechazar: ${bad}`);
    assert.equal(isValidVideoUrl(bad), false, `isValidVideoUrl debe rechazar: ${bad}`);
  }

  // Validacion backend en updatePropertyPayloadSchema y normalizacion
  const baseProp = {
    name: "Apto Video",
    type: "apartamento",
    max_people: 2,
    area_sqm: 50,
    location: "Cali",
    rental_type: "vivienda" as const,
    price: 1400000,
  };
  assert.equal(
    updatePropertyPayloadSchema.safeParse({
      ...baseProp,
      video_url: "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
    }).success,
    false
  );
  const okParsed = updatePropertyPayloadSchema.parse({
    ...baseProp,
    video_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  });
  assert.equal(
    buildPropertyUpdateRecord(okParsed).video_url,
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
  );
});

// ---------------------------------------------------------------------------
// 4. Limpieza segura de Storage al eliminar fotografías
// ---------------------------------------------------------------------------
test("Fase 6.5 (Storage fotos): extrae rutas seguras, respeta minimo de 4 fotos, preserva compartidas y limpia exclusivas", async () => {
  const managedUrl = `https://mock.supabase.co/storage/v1/object/public/property-images/${PROPERTY_ID}/photo-1.jpg`;
  assert.equal(extractPropertyImageStoragePath(managedUrl), `${PROPERTY_ID}/photo-1.jpg`);
  assert.equal(extractPropertyImageStoragePath("https://images.unsplash.com/photo-123.jpg"), null);
  assert.equal(
    extractPropertyImageStoragePath("https://mock.supabase.co/storage/v1/object/public/property-images/../secret.jpg"),
    null
  );

  let propStatus = "published";
  let propPhotoCount = 4;
  let otherRefs = 0;
  let storageShouldFail = false;
  const removedPaths: string[] = [];

  await withMockEnv(
    async (setActor) => {
      // 1. Propietario ajeno -> 403
      setActor({ id: OTHER_OWNER_ID, email: "other@test.co", role: "owner" });
      const foreignRes = await propertyImageDelete(
        new NextRequest(`http://localhost:3000/api/properties/${PROPERTY_ID}/images/${IMAGE_ID}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: PROPERTY_ID, imageId: IMAGE_ID }) }
      );
      assert.equal(foreignRes.status, 403);

      // 2. Propiedad publicada con solo 4 fotos -> 409 (no borra BD ni Storage)
      setActor({ id: OWNER_ID, email: "owner@test.co", role: "owner" });
      propStatus = "published";
      propPhotoCount = 4;
      const minPhotosRes = await propertyImageDelete(
        new NextRequest(`http://localhost:3000/api/properties/${PROPERTY_ID}/images/${IMAGE_ID}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: PROPERTY_ID, imageId: IMAGE_ID }) }
      );
      assert.equal(minPhotosRes.status, 409);
      assert.equal(removedPaths.length, 0);

      // 3. Foto compartida con otro inmueble -> borra BD, NO borra Storage
      propPhotoCount = 5;
      otherRefs = 1;
      const sharedRes = await propertyImageDelete(
        new NextRequest(`http://localhost:3000/api/properties/${PROPERTY_ID}/images/${IMAGE_ID}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: PROPERTY_ID, imageId: IMAGE_ID }) }
      );
      assert.equal(sharedRes.status, 200);
      const sharedJson = (await sharedRes.json()) as { storageDeleted: boolean; sharedReference?: boolean };
      assert.equal(sharedJson.storageDeleted, false);
      assert.equal(sharedJson.sharedReference, true);
      assert.equal(removedPaths.length, 0);

      // 4. Foto exclusiva -> borra BD y elimina exactamente ese objeto de Storage
      otherRefs = 0;
      const exclusiveRes = await propertyImageDelete(
        new NextRequest(`http://localhost:3000/api/properties/${PROPERTY_ID}/images/${IMAGE_ID}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: PROPERTY_ID, imageId: IMAGE_ID }) }
      );
      assert.equal(exclusiveRes.status, 200);
      const exclusiveJson = (await exclusiveRes.json()) as { storageDeleted: boolean; path?: string };
      assert.equal(exclusiveJson.storageDeleted, true);
      assert.deepEqual(removedPaths, [`${PROPERTY_ID}/photo-1.jpg`]);

      // 5. Fallo parcial de Storage -> devuelve advertencia explicita sin silenciar
      storageShouldFail = true;
      const partialRes = await propertyImageDelete(
        new NextRequest(`http://localhost:3000/api/properties/${PROPERTY_ID}/images/${IMAGE_ID}`, {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: PROPERTY_ID, imageId: IMAGE_ID }) }
      );
      assert.equal(partialRes.status, 200);
      const partialJson = (await partialRes.json()) as { storageDeleted: boolean; warning?: string };
      assert.equal(partialJson.storageDeleted, false);
      assert.ok(partialJson.warning && partialJson.warning.length > 0);
    },
    (url, method, bodyText) => {
      if (url.includes("/rest/v1/properties") && method === "GET") {
        return new Response(
          JSON.stringify({ id: PROPERTY_ID, owner_id: OWNER_ID, status: propStatus }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/rest/v1/property_images") && method === "HEAD") {
        const count = url.includes("neq.") ? otherRefs : propPhotoCount;
        return new Response(null, {
          status: 200,
          headers: { "content-range": `0-0/${count}` },
        });
      }
      if (url.includes("/rest/v1/property_images") && method === "GET") {
        return new Response(
          JSON.stringify({ id: IMAGE_ID, property_id: PROPERTY_ID, url: managedUrl }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/rest/v1/property_images") && method === "DELETE") {
        return new Response(JSON.stringify({ id: IMAGE_ID }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/storage/v1/object/property-images") && method === "DELETE") {
        if (storageShouldFail) {
          return new Response(JSON.stringify({ error: "Storage unavailable", message: "Storage unavailable" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
        const parsed = JSON.parse(bodyText) as { prefixes?: string[] };
        if (Array.isArray(parsed.prefixes)) removedPaths.push(...parsed.prefixes);
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return null;
    }
  )();
});

// ---------------------------------------------------------------------------
// 5. Actualización de visitas: PATCH /api/visits/[id]
// ---------------------------------------------------------------------------
test("Fase 6.6 (PATCH /api/visits/[id]): restringe por rol/propiedad, valida transiciones y notifica sin duplicados", async () => {
  const notifications: Array<Record<string, unknown>> = [];
  let visitStatus = "solicitada";

  await withMockEnv(
    async (setActor) => {
      // 1. Inquilino NO puede aprobar su propia visita (403)
      setActor({ id: TENANT_ID, email: "tenant@test.co", role: "tenant" });
      const tenantApprove = await visitPatch(
        new NextRequest(`http://localhost:3000/api/visits/${VISIT_ID}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "aprobada" }),
        }),
        { params: Promise.resolve({ id: VISIT_ID }) }
      );
      assert.equal(tenantApprove.status, 403);

      // 2. Propietario ajeno NO puede modificar visita ajena (403)
      setActor({ id: OTHER_OWNER_ID, email: "other@test.co", role: "owner" });
      const foreignOwner = await visitPatch(
        new NextRequest(`http://localhost:3000/api/visits/${VISIT_ID}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "aprobada" }),
        }),
        { params: Promise.resolve({ id: VISIT_ID }) }
      );
      assert.equal(foreignOwner.status, 403);

      // 3. Propietario dueno aprueba -> 200 + notifica al inquilino
      setActor({ id: OWNER_ID, email: "owner@test.co", role: "owner" });
      const ownerApprove = await visitPatch(
        new NextRequest(`http://localhost:3000/api/visits/${VISIT_ID}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "aprobada" }),
        }),
        { params: Promise.resolve({ id: VISIT_ID }) }
      );
      assert.equal(ownerApprove.status, 200);
      assert.equal(notifications.length, 1);
      assert.equal(notifications[0].user_id, TENANT_ID);

      // 4. Repetir aprobada es idempotente -> sin notificacion duplicada
      visitStatus = "aprobada";
      const repeatApprove = await visitPatch(
        new NextRequest(`http://localhost:3000/api/visits/${VISIT_ID}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "aprobada" }),
        }),
        { params: Promise.resolve({ id: VISIT_ID }) }
      );
      assert.equal(repeatApprove.status, 200);
      assert.equal(notifications.length, 1);

      // 5. Inquilino cancela su propia visita -> 200 + notifica al propietario
      setActor({ id: TENANT_ID, email: "tenant@test.co", role: "tenant" });
      const tenantCancel = await visitPatch(
        new NextRequest(`http://localhost:3000/api/visits/${VISIT_ID}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "cancelada" }),
        }),
        { params: Promise.resolve({ id: VISIT_ID }) }
      );
      assert.equal(tenantCancel.status, 200);
      assert.equal(notifications.length, 2);
      assert.equal(notifications[1].user_id, OWNER_ID);

      // 6. Estado final (cancelada) bloquea cualquier cambio posterior (409)
      visitStatus = "cancelada";
      setActor({ id: OWNER_ID, email: "owner@test.co", role: "owner" });
      const finalChange = await visitPatch(
        new NextRequest(`http://localhost:3000/api/visits/${VISIT_ID}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "completada" }),
        }),
        { params: Promise.resolve({ id: VISIT_ID }) }
      );
      assert.equal(finalChange.status, 409);
    },
    (url, method, bodyText) => {
      if (url.includes("/rest/v1/visits") && method === "GET") {
        return new Response(
          JSON.stringify({
            id: VISIT_ID,
            property_id: PROPERTY_ID,
            tenant_id: TENANT_ID,
            name: "Laura Perez",
            phone: "3001234567",
            date: "2027-01-15",
            status: visitStatus,
            property: { id: PROPERTY_ID, owner_id: OWNER_ID, name: "Apto Norte" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/rest/v1/visits") && method === "PATCH") {
        const body = JSON.parse(bodyText);
        return new Response(
          JSON.stringify({
            id: VISIT_ID,
            property_id: PROPERTY_ID,
            tenant_id: TENANT_ID,
            status: body.status,
            date: body.date || "2027-01-15",
          }),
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

// ---------------------------------------------------------------------------
// 6. Favoritos y contador de notificaciones en tiempo real
// ---------------------------------------------------------------------------
test("Fase 6.3 y 6.7 (Favoritos y Notificaciones): sincronizacion sin estado obsoleto y contador deduplicado", () => {
  // Verificacion de contrato de sincronizacion en PropertyCard y tenant/saved
  const cardSource = fs.readFileSync(
    path.join(process.cwd(), "src", "components", "property", "PropertyCard.tsx"),
    "utf8"
  );
  assert.doesNotMatch(cardSource, /useState\(saved\)/, "PropertyCard no debe congelar la prop saved en useState");
  assert.match(cardSource, /optimisticSaved \?\? saved/);
  assert.match(cardSource, /queryKey:\s*\["tenantSaved"\]/);

  const repoSource = fs.readFileSync(
    path.join(process.cwd(), "src", "modules", "properties", "repository.ts"),
    "utf8"
  );
  assert.match(repoSource, /\.eq\("user_id",\s*user\.id\)/);
  assert.match(repoSource, /saved_list_items/);

  // Contador Realtime deduplicado
  const tracker = createUnreadRealtimeTracker(0);
  assert.equal(tracker.reconcile(2), 2);

  // INSERT nuevo incrementa 1; reentrega del mismo ID no duplica
  assert.equal(tracker.applyEvent({ eventType: "INSERT", newRow: { id: "n-1", read: false } }), 3);
  assert.equal(tracker.applyEvent({ eventType: "INSERT", newRow: { id: "n-1", read: false } }), 3);

  // UPDATE a leida decrementa 1; reentrega del mismo UPDATE no decrementa dos veces
  assert.equal(
    tracker.applyEvent({ eventType: "UPDATE", newRow: { id: "n-1", read: true }, oldRow: { id: "n-1", read: false } }),
    2
  );
  assert.equal(
    tracker.applyEvent({ eventType: "UPDATE", newRow: { id: "n-1", read: true }, oldRow: { id: "n-1", read: false } }),
    2
  );

  // Evento local de marcar todas como leidas deja el contador en 0 sin negativos
  assert.equal(tracker.applyLocalDetail({ count: 0 }), 0);
  assert.equal(tracker.applyLocalDetail({ delta: -3 }), 0);

  // Header limpia canal Realtime al desmontar o cambiar de usuario
  const headerSource = fs.readFileSync(
    path.join(process.cwd(), "src", "components", "layout", "Header.tsx"),
    "utf8"
  );
  assert.match(headerSource, /removeChannel\(realtimeChannel\)/);
  assert.match(headerSource, /subscribeUnreadNotificationsChanged/);
});
