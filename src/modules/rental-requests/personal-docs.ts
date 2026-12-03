import { isDemoMode } from "@/lib/config/env";
import { validateFile } from "@/lib/utils";
import { apiJsonFetch, errResult, okResult, type ServiceResult } from "@/modules/shared/service-result";
import type { PersonalDocumentItem } from "./types";

const PERSONAL_DOCS_KEY = "arriendaya_personal_docs";
const ALLOWED_PERSONAL_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
];
const MAX_PROD_MB = 10;
const MAX_DEMO_MB = 1;

function loadDemoPersonalDocuments(): PersonalDocumentItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(PERSONAL_DOCS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as PersonalDocumentItem[]) : [];
  } catch {
    return [];
  }
}

function saveDemoPersonalDocuments(items: PersonalDocumentItem[]): ServiceResult<PersonalDocumentItem[]> {
  if (typeof window === "undefined") {
    return errResult("Almacenamiento local no disponible en este entorno");
  }
  try {
    localStorage.setItem(PERSONAL_DOCS_KEY, JSON.stringify(items));
    return okResult(items);
  } catch {
    return errResult(
      "El almacenamiento local del navegador está lleno. Elimina documentos antiguos o usa un archivo más pequeño en modo demo."
    );
  }
}

export async function loadPersonalDocuments(): Promise<ServiceResult<PersonalDocumentItem[]>> {
  if (isDemoMode()) {
    return okResult(loadDemoPersonalDocuments());
  }

  const res = await apiJsonFetch<{ documents?: PersonalDocumentItem[] }>("/api/personal-documents");
  if (!res.ok) return res;
  return okResult(res.data.documents || []);
}

export async function deletePersonalDocument(
  id: string
): Promise<ServiceResult<PersonalDocumentItem[]>> {
  if (isDemoMode()) {
    const next = loadDemoPersonalDocuments().filter((d) => d.id !== id);
    return saveDemoPersonalDocuments(next);
  }

  const res = await apiJsonFetch<{ ok?: boolean }>(
    `/api/personal-documents/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
  if (!res.ok) return res;

  return loadPersonalDocuments();
}

export async function addPersonalDocument(
  type: string,
  file: File
): Promise<ServiceResult<PersonalDocumentItem[]>> {
  const maxMb = isDemoMode() ? MAX_DEMO_MB : MAX_PROD_MB;
  const validation = validateFile(file, maxMb, ALLOWED_PERSONAL_MIME_TYPES);
  if (!validation.valid) {
    return errResult(validation.error || "Archivo inválido");
  }

  if (isDemoMode()) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const current = loadDemoPersonalDocuments();
        const next: PersonalDocumentItem[] = [
          {
            id: Date.now().toString(),
            type: type.trim(),
            name: file.name,
            mime_type: file.type,
            size_bytes: file.size,
            data: String(reader.result || ""),
            uploaded_at: new Date().toISOString(),
          },
          ...current,
        ];
        resolve(saveDemoPersonalDocuments(next));
      };
      reader.onerror = () => resolve(errResult("No se pudo leer el archivo"));
      reader.readAsDataURL(file);
    });
  }

  const formData = new FormData();
  formData.append("type", type.trim());
  formData.append("file", file);

  try {
    const res = await fetch("/api/personal-documents", {
      method: "POST",
      body: formData,
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: string;
      document?: PersonalDocumentItem;
    };
    if (!res.ok) {
      return errResult(json.error || "No se pudo guardar el documento en Storage privado");
    }
    return loadPersonalDocuments();
  } catch {
    return errResult("Error de red al subir el documento");
  }
}
