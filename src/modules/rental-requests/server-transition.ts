import "server-only";
import type { NextResponse } from "next/server";
import type { z } from "zod";
import type { AuthenticatedContext } from "@/lib/auth/server-guard";
import { apiError, apiOk, supabaseErrorResponse } from "@/lib/api/http";
import {
  isSafeStoragePath,
  UUID_DOCUMENT_FILENAME_REGEX,
} from "@/lib/storage/private-files";
import { storageObjectExists } from "@/lib/storage/server-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { insertServerNotifications } from "@/lib/notifications/server-notify";
import { BLOCKING_CONTRACT_STATUSES } from "@/modules/contracts/types";
import type { requestTransitionSchema } from "@/modules/rental-requests/schemas";

export type RequestTransitionInput = z.infer<typeof requestTransitionSchema>;

const DEFAULT_CONTRACT_TERMS =
  "Contrato de arriendo básico. El arrendatario se compromete a pagar la renta puntualmente y a cuidar el inmueble.";

export interface TransitionRequestRow {
  id: string;
  tenant_id: string;
  status: string;
  return_message?: string | null;
  property: {
    id: string;
    name?: string | null;
    owner_id: string;
    rental_type: string;
    max_rental_days: number | null;
    status?: string | null;
    moderation_status?: string | null;
  } | null;
}

const OWNER_ONLY_ACTIONS = new Set<RequestTransitionInput["action"]>([
  "first_accept",
  "first_reject",
  "second_accept",
  "second_reject",
  "second_return",
]);

function isMissingRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "PGRST202" || error.code === "42883") return true;
  const msg = error.message || "";
  return /accept_request_and_create_contract/i.test(msg) && /not found|does not exist/i.test(msg);
}

async function handleSecondAccept(
  authCtx: AuthenticatedContext,
  reqRow: TransitionRequestRow,
  prop: NonNullable<TransitionRequestRow["property"]>
): Promise<NextResponse> {
  const { user, profile, supabase } = authCtx;
  const id = reqRow.id;

  if (reqRow.status !== "docs_submitted" && reqRow.status !== "returned") {
    return apiError("Una solicitud debe tener documentos en revisión para aceptarse", 400);
  }
  if (prop.moderation_status && prop.moderation_status !== "active") {
    return apiError(
      "El inmueble tiene una medida administrativa vigente y no puede generar contratos",
      409
    );
  }
  if (prop.status === "rented" || prop.status === "archived") {
    return apiError(`El inmueble está en estado ${prop.status} y no puede generar contratos`, 409);
  }

  // Via principal atomica (Migracion 0011): acepta solicitud y crea contrato en una sola transaccion SQL
  const { data: rpcData, error: rpcErr } = await supabase.rpc("accept_request_and_create_contract", {
    p_request_id: id,
    p_default_terms: DEFAULT_CONTRACT_TERMS,
  });

  if (!rpcErr && rpcData) {
    const result = rpcData as { contract_id?: string | null };
    if (!result.contract_id) {
      return apiError(
        "La operación atómica no devolvió un identificador de contrato válido",
        500
      );
    }
    return apiOk({ ok: true, status: "accepted", contractId: result.contract_id });
  }

  if (!isMissingRpcError(rpcErr as { code?: string; message?: string } | null)) {
    return supabaseErrorResponse(
      rpcErr,
      "No se pudo aceptar la solicitud y crear el contrato"
    );
  }

  // Respaldo controlado unicamente mientras no se haya aplicado la migracion 0011 en el entorno remoto
  console.warn(
    "[requests/transition] RPC accept_request_and_create_contract no disponible; usando respaldo con rollback."
  );

  const contractClient = profile.role === "admin" ? (createAdminClient() ?? supabase) : supabase;
  const { data: blockingContracts } = await contractClient
    .from("contracts")
    .select("id")
    .eq("property_id", prop.id)
    .in("status", [...BLOCKING_CONTRACT_STATUSES])
    .limit(1);

  if (blockingContracts && blockingContracts.length > 0) {
    return apiError("El inmueble ya tiene un contrato pendiente de firmas o vigente", 409);
  }

  const { data: acceptedReq, error: acceptErr } = await supabase
    .from("rental_requests")
    .update({ status: "accepted" })
    .eq("id", id)
    .in("status", ["docs_submitted", "returned"])
    .select("id")
    .maybeSingle();

  if (acceptErr) {
    return supabaseErrorResponse(acceptErr, "No se pudo aceptar la solicitud");
  }
  if (!acceptedReq) {
    return apiError("La solicitud cambió de estado antes de aceptarse", 409);
  }

  const { data: existingContract } = await contractClient
    .from("contracts")
    .select("id")
    .eq("request_id", id)
    .maybeSingle();

  let contractId = (existingContract as { id?: string } | null)?.id ?? null;

  if (!contractId) {
    const { data: createdContract, error: contractErr } = await contractClient
      .from("contracts")
      .insert({
        request_id: id,
        property_id: prop.id,
        tenant_id: reqRow.tenant_id,
        owner_id: prop.owner_id,
        terms: DEFAULT_CONTRACT_TERMS,
        status: "pending_signatures",
      })
      .select("id")
      .single();

    if (contractErr || !createdContract) {
      const rollbackClient = createAdminClient();
      let rolledBackOk = false;
      if (!rollbackClient) {
        console.error("[requests/transition] Rollback omitido: falta SUPABASE_SERVICE_ROLE_KEY.");
      } else {
        const { data: rbData, error: rbErr } = await rollbackClient.rpc("rollback_second_accept", {
          p_request_id: id,
          p_previous_status: reqRow.status,
          p_actor_id: user.id,
        });
        if (rbErr) {
          console.error(
            "[requests/transition] Error ejecutando rollback_second_accept:",
            rbErr.message
          );
        } else {
          rolledBackOk = rbData === true;
        }
      }
      return supabaseErrorResponse(
        contractErr,
        "No se pudo crear el contrato para esta solicitud",
        400,
        { rolledBack: rolledBackOk }
      );
    }
    contractId = createdContract.id;
  }

  return apiOk({ ok: true, status: "accepted", contractId });
}

async function handleSubmitDocuments(
  authCtx: AuthenticatedContext,
  reqRow: TransitionRequestRow,
  prop: NonNullable<TransitionRequestRow["property"]>,
  input: Extract<RequestTransitionInput, { action: "submit_docs" }>
): Promise<NextResponse> {
  const { user, supabase } = authCtx;

  if (reqRow.status !== "first_accepted" && reqRow.status !== "returned") {
    return apiError("La solicitud no está habilitada para subir documentos", 400);
  }
  if (prop.rental_type === "vivienda" && input.durationUnit === "meses" && input.durationValue > 12) {
    return apiError("La duración máxima para vivienda es de 12 meses", 400);
  }
  if (
    prop.max_rental_days &&
    input.durationUnit === "dias" &&
    input.durationValue > prop.max_rental_days
  ) {
    return apiError(`No más de ${prop.max_rental_days} días`, 400);
  }

  const canonicalPrefix = `${reqRow.id}/${user.id}`;
  const legacyPrefix = `${user.id}/${reqRow.id}`;
  const storageListClient = createAdminClient() ?? supabase;
  const validatedDocs: Array<{ docType: string; filePath: string }> = [];

  for (const doc of input.documents) {
    const p = doc.filePath;
    if (!isSafeStoragePath(p, 3)) {
      return apiError("Ruta de documento inválida", 400);
    }
    const segments = p.split("/");
    const folderPrefix = segments.length === 3 ? `${segments[0]}/${segments[1]}` : "";
    if (
      segments.length !== 3 ||
      (folderPrefix !== canonicalPrefix && folderPrefix !== legacyPrefix) ||
      !UUID_DOCUMENT_FILENAME_REGEX.test(segments[2])
    ) {
      return apiError("Ruta de documento no autorizada", 403);
    }
    const exists = await storageObjectExists(
      storageListClient,
      "request-documents",
      folderPrefix,
      segments[2]
    );
    if (!exists) {
      return apiError("El documento indicado no existe en Storage", 400);
    }
    validatedDocs.push({ docType: doc.docType, filePath: p });
  }

  const { data: existingDocs } = await supabase
    .from("request_documents")
    .select("id, doc_type, status")
    .eq("request_id", reqRow.id);

  const existingList =
    (existingDocs as Array<{ id: string; doc_type: string; status: string }> | null) ?? [];

  for (const doc of validatedDocs) {
    const replaceable = existingList.find(
      (d) => d.doc_type === doc.docType && (d.status === "pendiente" || d.status === "rechazado")
    );
    if (replaceable) {
      const { error: repErr } = await supabase
        .from("request_documents")
        .update({ file_url: doc.filePath })
        .eq("id", replaceable.id);
      if (repErr) return supabaseErrorResponse(repErr, "No se pudo actualizar el documento");
    } else {
      const { error: docErr } = await supabase.from("request_documents").insert({
        request_id: reqRow.id,
        doc_type: doc.docType,
        file_url: doc.filePath,
        status: "pendiente",
      });
      if (docErr) return supabaseErrorResponse(docErr, "No se pudo registrar el documento");
    }
  }

  const { error: updErr } = await supabase
    .from("rental_requests")
    .update({
      status: "docs_submitted",
      labor_profile: input.laborProfile,
      has_cosigner: input.hasCosigner,
      cosigner_requires_property: input.cosignerRequiresProperty,
      desired_duration_value: input.durationValue,
      desired_duration_unit: input.durationUnit,
    })
    .eq("id", reqRow.id);

  if (updErr) return supabaseErrorResponse(updErr, "No se pudo enviar la documentación");
  return apiOk({ ok: true, status: "docs_submitted" });
}

export async function executeRentalRequestTransition(
  authCtx: AuthenticatedContext,
  requestId: string,
  input: RequestTransitionInput
): Promise<NextResponse> {
  const { user, profile, supabase } = authCtx;

  const { data: reqRaw } = await supabase
    .from("rental_requests")
    .select(
      "id, tenant_id, status, return_message, property:properties(id, name, owner_id, rental_type, max_rental_days, status, moderation_status)"
    )
    .eq("id", requestId)
    .maybeSingle();

  if (!reqRaw) {
    return apiError("Solicitud no encontrada", 404);
  }

  const rawProperty = Array.isArray(reqRaw.property) ? reqRaw.property[0] : reqRaw.property;
  const reqRow: TransitionRequestRow = {
    id: String(reqRaw.id),
    tenant_id: String(reqRaw.tenant_id),
    status: String(reqRaw.status),
    return_message:
      typeof (reqRaw as Record<string, unknown>).return_message === "string"
        ? ((reqRaw as Record<string, unknown>).return_message as string)
        : null,
    property:
      rawProperty && typeof rawProperty === "object"
        ? {
            id: String((rawProperty as Record<string, unknown>).id),
            name:
              typeof (rawProperty as Record<string, unknown>).name === "string"
                ? ((rawProperty as Record<string, unknown>).name as string)
                : null,
            owner_id: String((rawProperty as Record<string, unknown>).owner_id),
            rental_type: String((rawProperty as Record<string, unknown>).rental_type || ""),
            max_rental_days:
              typeof (rawProperty as Record<string, unknown>).max_rental_days === "number"
                ? ((rawProperty as Record<string, unknown>).max_rental_days as number)
                : null,
            status:
              typeof (rawProperty as Record<string, unknown>).status === "string"
                ? ((rawProperty as Record<string, unknown>).status as string)
                : null,
            moderation_status:
              typeof (rawProperty as Record<string, unknown>).moderation_status === "string"
                ? ((rawProperty as Record<string, unknown>).moderation_status as string)
                : null,
          }
        : null,
  };
  const prop = reqRow.property;
  if (!prop) {
    return apiError("Propiedad asociada no encontrada", 404);
  }

  const isOwner =
    prop.owner_id === user.id && (profile.role === "owner" || profile.role === "admin");
  const isTenant = reqRow.tenant_id === user.id;

  if (OWNER_ONLY_ACTIONS.has(input.action)) {
    if (!isOwner && profile.role !== "admin") {
      return apiError("Solo el propietario del inmueble puede realizar esta acción", 403);
    }
  } else if (!isTenant && profile.role !== "admin") {
    return apiError("Solo el inquilino solicitante puede realizar esta acción", 403);
  }

  switch (input.action) {
    case "first_accept": {
      if (reqRow.status !== "pending") {
        return apiError("Solo se puede aprobar en 1er filtro una solicitud pendiente", 400);
      }
      if (prop.moderation_status && prop.moderation_status !== "active") {
        return apiError(
          "El inmueble tiene una medida administrativa vigente y no admite aceptaciones",
          409
        );
      }
      if (prop.status === "rented" || prop.status === "archived") {
        return apiError(
          `El inmueble está en estado ${prop.status} y no admite aceptaciones`,
          409
        );
      }
      const { error } = await supabase
        .from("rental_requests")
        .update({ status: "first_accepted", first_decision_at: new Date().toISOString() })
        .eq("id", requestId);
      if (error) return supabaseErrorResponse(error, "No se pudo aprobar la solicitud");
      return apiOk({ ok: true, status: "first_accepted" });
    }

    case "first_reject": {
      if (reqRow.status !== "pending") {
        return apiError("Solo se puede rechazar en 1er filtro una solicitud pendiente", 400);
      }
      const { error } = await supabase
        .from("rental_requests")
        .update({
          status: "rejected",
          rejection_reason: input.reason,
          first_decision_at: new Date().toISOString(),
        })
        .eq("id", requestId);
      if (error) return supabaseErrorResponse(error, "No se pudo rechazar la solicitud");
      return apiOk({ ok: true, status: "rejected" });
    }

    case "second_return": {
      if (reqRow.status !== "docs_submitted" && reqRow.status !== "returned") {
        return apiError("Solo se pueden devolver solicitudes con documentos enviados", 400);
      }
      const nextMessage = input.returnMessage.trim();
      if (reqRow.status === "returned" && (reqRow.return_message ?? "").trim() === nextMessage) {
        return apiOk({ ok: true, status: "returned", unchanged: true });
      }
      const { data: updated, error } = await supabase
        .from("rental_requests")
        .update({ status: "returned", return_message: nextMessage })
        .eq("id", requestId)
        .in("status", ["docs_submitted", "returned"])
        .select("id, status")
        .maybeSingle();
      if (error) return supabaseErrorResponse(error, "No se pudo devolver la solicitud");
      if (!updated) {
        return apiError("La solicitud cambió de estado antes de devolverse", 409);
      }
      // En transicion docs_submitted -> returned, el trigger trg_request_events_notify (0004)
      // notifica automaticamente al inquilino. Solo notificamos desde API cuando la solicitud
      // ya estaba en returned y el propietario actualiza las instrucciones de correccion.
      if (reqRow.status === "returned" && reqRow.tenant_id) {
        await insertServerNotifications([
          {
            user_id: reqRow.tenant_id,
            type: "request_returned",
            title: "Instrucciones de devolución actualizadas",
            message: `Tu solicitud para "${prop.name || "el inmueble"}" tiene observaciones actualizadas: ${nextMessage}`,
            link: `/tenant/requests/${requestId}`,
          },
        ]).catch(() => {});
      }
      return apiOk({ ok: true, status: "returned" });
    }

    case "second_reject": {
      if (reqRow.status !== "docs_submitted" && reqRow.status !== "returned") {
        return apiError("Estado inválido para rechazo en 2º filtro", 400);
      }
      const { error } = await supabase
        .from("rental_requests")
        .update({ status: "rejected", rejection_reason: input.reason })
        .eq("id", requestId);
      if (error) return supabaseErrorResponse(error, "No se pudo rechazar la solicitud");
      return apiOk({ ok: true, status: "rejected" });
    }

    case "second_accept":
      return handleSecondAccept(authCtx, reqRow, prop);

    case "submit_docs":
      return handleSubmitDocuments(authCtx, reqRow, prop, input);

    case "cancel": {
      if (!["pending", "first_accepted", "docs_submitted", "returned"].includes(reqRow.status)) {
        return apiError("Esta solicitud ya no puede cancelarse", 400);
      }
      const { error } = await supabase
        .from("rental_requests")
        .update({
          status: "rejected",
          rejection_reason: input.reason || "Cancelada por el inquilino",
        })
        .eq("id", requestId);
      if (error) return supabaseErrorResponse(error, "No se pudo cancelar la solicitud");
      return apiOk({ ok: true, status: "rejected" });
    }

    default:
      return apiError("Acción no soportada", 400);
  }
}
