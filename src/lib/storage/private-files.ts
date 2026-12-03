import { isDemoMode } from "@/lib/config/env";
import { createClient } from "@/lib/supabase/client";

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const UUID_DOCUMENT_FILENAME_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|jpeg|png|webp)$/i;

export const UUID_PNG_FILENAME_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/i;

const SAFE_STORAGE_SEGMENT_REGEX = /^[a-zA-Z0-9._-]+$/;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

export function isSafeStoragePath(path: string, minSegments = 2): boolean {
  if (
    !path ||
    path.startsWith("/") ||
    path.includes("..") ||
    path.includes("\\") ||
    path.includes("%") ||
    path.includes("\0") ||
    path.includes("//")
  ) {
    return false;
  }
  const parts = path.split("/");
  return (
    parts.length >= minSegments &&
    parts.every((seg) => seg.length > 0 && SAFE_STORAGE_SEGMENT_REGEX.test(seg))
  );
}

export type PrivateBucket =
  | "request-documents"
  | "signatures"
  | "payment-receipts"
  | "identity-documents"
  | "personal-documents";

export const PRIVATE_BUCKET_RULES: Record<
  PrivateBucket,
  { maxSizeBytes: number; allowedMimeTypes: string[] }
> = {
  "request-documents": {
    maxSizeBytes: 10 * 1024 * 1024,
    allowedMimeTypes: ["application/pdf", "image/jpeg", "image/png", "image/webp"],
  },
  signatures: {
    maxSizeBytes: 2 * 1024 * 1024,
    allowedMimeTypes: ["image/png"],
  },
  "payment-receipts": {
    maxSizeBytes: 10 * 1024 * 1024,
    allowedMimeTypes: ["application/pdf", "image/jpeg", "image/png", "image/webp"],
  },
  "identity-documents": {
    maxSizeBytes: 10 * 1024 * 1024,
    allowedMimeTypes: ["application/pdf", "image/jpeg", "image/png", "image/webp"],
  },
  "personal-documents": {
    maxSizeBytes: 10 * 1024 * 1024,
    allowedMimeTypes: ["application/pdf", "image/jpeg", "image/png", "image/webp"],
  },
};

export function mimeToSafeExtension(mime: string): string {
  switch (mime) {
    case "application/pdf":
      return "pdf";
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    default:
      return "bin";
  }
}

export function hasValidMagicBytes(bytes: Uint8Array, mime: string): boolean {
  if (bytes.length < 4) return false;
  if (mime === "application/pdf") {
    return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
  }
  if (mime === "image/png") {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (mime === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === "image/webp") {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

const MAX_SIGNATURE_BASE64_LENGTH =
  Math.ceil((PRIVATE_BUCKET_RULES.signatures.maxSizeBytes * 4) / 3) + 64;

/**
 * Decodifica y valida una firma PNG en formato Data URL (`data:image/png;base64,...`),
 * verificando tamaño máximo (2 MB) y magic bytes PNG antes de tocar Storage.
 */
export function decodeSignaturePngDataUrl(
  dataUrl: string
): { ok: true; bytes: Uint8Array } | { ok: false; error: string } {
  const base64Data = dataUrl.replace(/^data:image\/png;base64,/, "");
  if (base64Data.length === 0 || base64Data.length > MAX_SIGNATURE_BASE64_LENGTH) {
    return { ok: false, error: "Tamaño de firma inválido" };
  }

  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(Buffer.from(base64Data, "base64"));
  } catch {
    return { ok: false, error: "Firma PNG inválida" };
  }

  if (bytes.length === 0 || bytes.length > PRIVATE_BUCKET_RULES.signatures.maxSizeBytes) {
    return { ok: false, error: "Tamaño de firma inválido" };
  }
  if (!hasValidMagicBytes(bytes, "image/png")) {
    return { ok: false, error: "La firma debe ser una imagen PNG válida" };
  }

  return { ok: true, bytes };
}

/**
 * Normaliza un valor guardado en BD (ruta de storage o URL firmada historica)
 * para obtener una URL firmada efimera desde el servidor previa verificacion de permisos.
 */
export async function resolvePrivateFileUrl(bucket: PrivateBucket, storedValue: string): Promise<string | null> {
  if (!storedValue) return null;
  if (storedValue.startsWith("data:")) return storedValue;

  if (isDemoMode()) {
    const supabase = createClient();
    const { data } = await supabase.storage.from(bucket).createSignedUrl(storedValue, 120);
    return data?.signedUrl || null;
  }

  let objectPath = storedValue;
  if (storedValue.startsWith("http")) {
    const marker = `/storage/v1/object/sign/${bucket}/`;
    const idx = storedValue.indexOf(marker);
    if (idx !== -1) {
      objectPath = decodeURIComponent(storedValue.slice(idx + marker.length).split("?")[0]);
    } else {
      return storedValue;
    }
  }

  const res = await fetch("/api/storage/signed-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bucket, path: objectPath }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { signedUrl?: string };
  return json.signedUrl || null;
}
