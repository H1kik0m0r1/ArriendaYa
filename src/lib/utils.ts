import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const MIME_FRIENDLY_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  "image/jpeg": "JPG",
  "image/png": "PNG",
  "image/webp": "WEBP",
};

export function formatAllowedFileTypes(allowedTypes: string[]): string {
  const labels = Array.from(
    new Set(allowedTypes.map((mime) => MIME_FRIENDLY_LABELS[mime] || mime))
  );
  if (labels.length <= 1) return labels[0] || "permitidos";
  return `${labels.slice(0, -1).join(", ")} o ${labels[labels.length - 1]}`;
}

export function validateFile(file: File, maxSizeMB: number, allowedTypes: string[]): { valid: boolean; error?: string } {
  if (file.size <= 0) {
    return { valid: false, error: "El archivo está vacío. Selecciona un archivo válido e inténtalo nuevamente." };
  }
  if (file.size > maxSizeMB * 1024 * 1024) {
    return {
      valid: false,
      error: `El archivo supera el tamaño máximo de ${maxSizeMB} MB. Comprímelo o elige uno más liviano.`,
    };
  }
  if (!allowedTypes.includes(file.type)) {
    return {
      valid: false,
      error: `Este formato no está permitido. Sube un archivo en formato ${formatAllowedFileTypes(allowedTypes)}.`,
    };
  }
  return { valid: true };
}

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);
const YOUTUBE_SHORT_HOSTS = new Set(["youtu.be", "www.youtu.be"]);
const VIMEO_HOSTS = new Set(["vimeo.com", "www.vimeo.com"]);
const VIMEO_PLAYER_HOSTS = new Set(["player.vimeo.com"]);

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID_RE = /^\d{1,15}$/;

/**
 * Convierte una URL de video admitida (YouTube o Vimeo) en una URL segura de embed HTTPS.
 * Rechaza protocolos inseguros, credenciales embebidas, dominios no autorizados y rutas manipuladas.
 */
export function toSafeVideoEmbedUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== "443") return null;

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split("/").filter(Boolean);

  if (YOUTUBE_SHORT_HOSTS.has(host)) {
    if (segments.length === 1 && YOUTUBE_ID_RE.test(segments[0])) {
      return `https://www.youtube-nocookie.com/embed/${segments[0]}`;
    }
    return null;
  }

  if (YOUTUBE_HOSTS.has(host)) {
    if (segments.length === 1 && segments[0] === "watch") {
      const videoId = parsed.searchParams.get("v") || "";
      if (YOUTUBE_ID_RE.test(videoId)) {
        return `https://www.youtube-nocookie.com/embed/${videoId}`;
      }
      return null;
    }
    if (
      segments.length === 2 &&
      (segments[0] === "embed" || segments[0] === "shorts") &&
      YOUTUBE_ID_RE.test(segments[1])
    ) {
      return `https://www.youtube-nocookie.com/embed/${segments[1]}`;
    }
    return null;
  }

  if (VIMEO_PLAYER_HOSTS.has(host)) {
    if (segments.length === 2 && segments[0] === "video" && VIMEO_ID_RE.test(segments[1])) {
      return `https://player.vimeo.com/video/${segments[1]}`;
    }
    return null;
  }

  if (VIMEO_HOSTS.has(host)) {
    if (segments.length === 1 && VIMEO_ID_RE.test(segments[0])) {
      return `https://player.vimeo.com/video/${segments[0]}`;
    }
    if (segments.length === 2 && segments[0] === "video" && VIMEO_ID_RE.test(segments[1])) {
      return `https://player.vimeo.com/video/${segments[1]}`;
    }
    if (
      segments.length === 3 &&
      segments[0] === "channels" &&
      /^[A-Za-z0-9_-]{1,80}$/.test(segments[1]) &&
      VIMEO_ID_RE.test(segments[2])
    ) {
      return `https://player.vimeo.com/video/${segments[2]}`;
    }
    return null;
  }

  return null;
}

export function isValidVideoUrl(url: string): boolean {
  if (!url || !url.trim()) return true;
  return toSafeVideoEmbedUrl(url) !== null;
}
