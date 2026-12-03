const PUBLIC_PROPERTY_IMAGES_MARKER = "/storage/v1/object/public/property-images/";
const SIGNED_PROPERTY_IMAGES_MARKER = "/storage/v1/object/sign/property-images/";
const SAFE_IMAGE_PATH_RE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+\.(?:jpg|jpeg|png|webp)$/i;

/**
 * Extrae de forma segura la ruta interna del objeto dentro del bucket `property-images`
 * a partir de una URL de Supabase Storage. Devuelve `null` para URLs externas o manipuladas.
 */
export function extractPropertyImageStoragePath(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let pathname = "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    pathname = parsed.pathname;
  } catch {
    return null;
  }

  let rawPath = "";
  const pubIdx = pathname.indexOf(PUBLIC_PROPERTY_IMAGES_MARKER);
  if (pubIdx !== -1) {
    rawPath = pathname.slice(pubIdx + PUBLIC_PROPERTY_IMAGES_MARKER.length);
  } else {
    const signIdx = pathname.indexOf(SIGNED_PROPERTY_IMAGES_MARKER);
    if (signIdx !== -1) {
      rawPath = pathname.slice(signIdx + SIGNED_PROPERTY_IMAGES_MARKER.length);
    } else {
      return null;
    }
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }

  if (
    !decoded ||
    decoded.startsWith("/") ||
    decoded.includes("..") ||
    decoded.includes("\\") ||
    decoded.includes("\0") ||
    !SAFE_IMAGE_PATH_RE.test(decoded)
  ) {
    return null;
  }

  return decoded;
}
