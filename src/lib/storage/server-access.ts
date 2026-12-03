import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppSupabaseClient } from "@/lib/supabase/client";
import {
  isSafeStoragePath,
  isValidUuid,
  UUID_PNG_FILENAME_REGEX,
  type PrivateBucket,
} from "@/lib/storage/private-files";

export type StorageDbClient = SupabaseClient | AppSupabaseClient;

export type StorageAuthOutcome =
  | { ok: true }
  | { ok: false; status: 400 | 403; error: string };

interface AuthorizeStorageParams {
  bucket: PrivateBucket;
  path: string;
  userId: string;
  isAdmin: boolean;
  dbReader: StorageDbClient;
  userClient: StorageDbClient;
}

/**
 * Verifica que la ruta solicitada dentro de un bucket privado tenga estructura válida
 * y que el usuario autenticado tenga autorización real sobre el recurso asociado.
 */
export async function authorizePrivateStoragePath({
  bucket,
  path,
  userId,
  isAdmin,
  dbReader,
  userClient,
}: AuthorizeStorageParams): Promise<StorageAuthOutcome> {
  if (!isSafeStoragePath(path)) {
    return { ok: false, status: 400, error: "Ruta de archivo inválida o manipulada" };
  }

  const segments = path.split("/");

  if (bucket === "request-documents") {
    return authorizeRequestDocumentPath(segments, path, userId, isAdmin, dbReader);
  }

  if (bucket === "signatures") {
    return authorizeSignaturePath(segments, path, userId, isAdmin, dbReader);
  }

  if (bucket === "payment-receipts") {
    return authorizePaymentReceiptPath(segments, userId, isAdmin, dbReader);
  }

  if (bucket === "identity-documents") {
    if (segments.length !== 2 || !isValidUuid(segments[0])) {
      return { ok: false, status: 400, error: "Estructura de ruta inválida para verificación" };
    }
    return isAdmin || segments[0] === userId
      ? { ok: true }
      : { ok: false, status: 403, error: "No autorizado para acceder a este archivo privado" };
  }

  if (bucket === "personal-documents") {
    if (segments.length !== 2 || !isValidUuid(segments[0]) || segments[0] !== userId) {
      return {
        ok: false,
        status: 403,
        error: "No autorizado para acceder a este documento personal",
      };
    }
    const { data: docRow } = await userClient
      .from("user_personal_documents")
      .select("id, user_id, file_path")
      .eq("user_id", userId)
      .eq("file_path", path)
      .maybeSingle();

    return docRow && docRow.user_id === userId && docRow.file_path === path
      ? { ok: true }
      : { ok: false, status: 403, error: "No autorizado para acceder a este archivo privado" };
  }

  return { ok: false, status: 403, error: "No autorizado para acceder a este archivo privado" };
}

async function authorizeRequestDocumentPath(
  segments: string[],
  path: string,
  userId: string,
  isAdmin: boolean,
  dbReader: StorageDbClient
): Promise<StorageAuthOutcome> {
  if (
    segments.length === 4 &&
    isValidUuid(segments[0]) &&
    isValidUuid(segments[1]) &&
    segments[2] === "signature" &&
    UUID_PNG_FILENAME_REGEX.test(segments[3])
  ) {
    const { data: reqRow } = await dbReader
      .from("rental_requests")
      .select("id, tenant_id, applicant_signature_url, property:properties(owner_id)")
      .eq("id", segments[0])
      .maybeSingle();
    const ownerId = (reqRow?.property as { owner_id?: string } | null)?.owner_id;
    const allowed = Boolean(
      reqRow &&
        reqRow.tenant_id === segments[1] &&
        reqRow.applicant_signature_url === path &&
        (isAdmin || reqRow.tenant_id === userId || ownerId === userId)
    );
    return allowed
      ? { ok: true }
      : { ok: false, status: 403, error: "No autorizado para acceder a este archivo privado" };
  }

  if (segments.length === 3 && isValidUuid(segments[0]) && isValidUuid(segments[1])) {
    // Soportar ruta canonica {request_id}/{tenant_id}/{file} y heredada {tenant_id}/{request_id}/{file}
    const { data: canonicalRow } = await dbReader
      .from("rental_requests")
      .select("id, tenant_id, property:properties(owner_id)")
      .eq("id", segments[0])
      .maybeSingle();

    const reqRow =
      canonicalRow ||
      (
        await dbReader
          .from("rental_requests")
          .select("id, tenant_id, property:properties(owner_id)")
          .eq("id", segments[1])
          .maybeSingle()
      ).data;

    if (reqRow) {
      const tenantSegment = reqRow.id === segments[0] ? segments[1] : segments[0];
      const ownerId = (reqRow.property as { owner_id?: string } | null)?.owner_id;
      const allowed = Boolean(
        reqRow.tenant_id === tenantSegment &&
          (isAdmin || reqRow.tenant_id === userId || ownerId === userId)
      );
      if (allowed) return { ok: true };
    }
    return { ok: false, status: 403, error: "No autorizado para acceder a este archivo privado" };
  }

  if (segments.length === 2 && isValidUuid(segments[0])) {
    const { data: reqRow } = await dbReader
      .from("rental_requests")
      .select("id, tenant_id, property:properties(owner_id)")
      .eq("id", segments[0])
      .maybeSingle();
    const ownerId = (reqRow?.property as { owner_id?: string } | null)?.owner_id;
    const allowed = Boolean(
      reqRow && (isAdmin || reqRow.tenant_id === userId || ownerId === userId)
    );
    return allowed
      ? { ok: true }
      : { ok: false, status: 403, error: "No autorizado para acceder a este archivo privado" };
  }

  return { ok: false, status: 400, error: "Estructura de ruta inválida para documentos" };
}

async function authorizeSignaturePath(
  segments: string[],
  path: string,
  userId: string,
  isAdmin: boolean,
  dbReader: StorageDbClient
): Promise<StorageAuthOutcome> {
  const isHistorical = segments.length === 3 && segments[0] === "signatures";
  const isCurrent = segments.length === 2;
  if (!isHistorical && !isCurrent) {
    return { ok: false, status: 400, error: "Estructura de ruta inválida para firmas" };
  }

  const contractId = isHistorical ? segments[1] : segments[0];
  if (!isValidUuid(contractId)) {
    return { ok: false, status: 400, error: "Identificador de contrato inválido" };
  }

  const { data: contract } = await dbReader
    .from("contracts")
    .select("id, owner_id, tenant_id, owner_signature_url, tenant_signature_url")
    .eq("id", contractId)
    .maybeSingle();

  const matchesRegisteredSig = Boolean(
    contract &&
      (contract.owner_signature_url === path || contract.tenant_signature_url === path)
  );
  const allowed = Boolean(
    contract &&
      matchesRegisteredSig &&
      (isAdmin || contract.owner_id === userId || contract.tenant_id === userId)
  );

  return allowed
    ? { ok: true }
    : { ok: false, status: 403, error: "No autorizado para acceder a este archivo privado" };
}

async function authorizePaymentReceiptPath(
  segments: string[],
  userId: string,
  isAdmin: boolean,
  dbReader: StorageDbClient
): Promise<StorageAuthOutcome> {
  if (segments.length !== 3 || !isValidUuid(segments[0]) || !isValidUuid(segments[1])) {
    return { ok: false, status: 400, error: "Estructura de ruta inválida para comprobantes" };
  }

  const [tenantSegment, contractId] = segments;
  const { data: contract } = await dbReader
    .from("contracts")
    .select("id, owner_id, tenant_id")
    .eq("id", contractId)
    .maybeSingle();

  const allowed = Boolean(
    contract &&
      contract.tenant_id === tenantSegment &&
      (isAdmin || contract.owner_id === userId || contract.tenant_id === userId)
  );

  return allowed
    ? { ok: true }
    : { ok: false, status: 403, error: "No autorizado para acceder a este archivo privado" };
}

/**
 * Comprueba que un archivo exista realmente dentro de una carpeta de Storage privado.
 */
export async function storageObjectExists(
  storageClient: StorageDbClient,
  bucket: PrivateBucket,
  folderPrefix: string,
  fileName: string
): Promise<boolean> {
  const { data: listed, error } = await storageClient.storage
    .from(bucket)
    .list(folderPrefix, { search: fileName });

  return !error && Boolean(listed?.some((f: { name: string }) => f.name === fileName));
}
